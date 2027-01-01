import { createReadStream, statSync } from 'node:fs'
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { WebSocketServer, type WebSocket } from 'ws'
import { MAX_MESSAGE_BYTES } from './protocol.ts'
import { RoomManager, type RoomManagerOptions } from './rooms.ts'

const MIME_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

export interface GameServerOptions extends RoomManagerOptions {
  /** 生产环境的静态文件目录，默认是当前工作目录下的 dist/。 */
  readonly distDir?: string
  /** WebSocket 心跳间隔（毫秒），默认 30 秒；设为 0 关闭心跳。 */
  readonly heartbeatIntervalMs?: number
  /** 清理离线房间的定时器间隔（毫秒），默认 60 秒；设为 0 只保留手动 sweepIdleRooms()。 */
  readonly sweepIntervalMs?: number
}

export interface GameServerAddress {
  readonly port: number
  readonly host: string
}

export interface GameServer {
  readonly httpServer: Server
  readonly wss: WebSocketServer
  readonly rooms: RoomManager
  listen(port?: number, host?: string): Promise<GameServerAddress>
  close(): Promise<void>
  address(): GameServerAddress | null
}

function sendText(
  response: ServerResponse,
  status: number,
  body: string,
  contentType = 'text/plain; charset=utf-8',
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  response.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  })
  response.end(body)
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  sendText(response, status, JSON.stringify(value), 'application/json; charset=utf-8')
}

/** 尝试把一个存在的文件发送出去；文件不存在时返回 false，由调用方决定回退或 404。 */
function tryServeFile(
  request: IncomingMessage,
  response: ServerResponse,
  filePath: string,
  urlPath: string,
): boolean {
  let stats
  try {
    stats = statSync(filePath)
  } catch {
    return false
  }
  if (stats.isDirectory()) {
    return tryServeFile(request, response, join(filePath, 'index.html'), urlPath)
  }
  if (!stats.isFile()) return false

  const contentType = MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
  const cacheControl = urlPath.startsWith('/assets/')
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stats.size,
    'Cache-Control': cacheControl,
    'X-Content-Type-Options': 'nosniff',
  })
  if (request.method === 'HEAD') {
    response.end()
    return true
  }
  const stream = createReadStream(filePath)
  stream.on('error', () => {
    if (!response.headersSent) response.writeHead(500)
    response.end()
  })
  stream.pipe(response)
  return true
}

/**
 * 静态资源 + 健康检查 + WebSocket 升级，全部在同一个 HTTP 服务里：
 * - GET /api/health → JSON；
 * - GET /ws → WebSocket；
 * - 其余 GET/HEAD → dist/ 下的文件，找不到的页面路径回退到 index.html。
 */
function handleHttpRequest(
  request: IncomingMessage,
  response: ServerResponse,
  distDir: string,
  rooms: RoomManager,
): void {
  let url: URL
  try {
    url = new URL(request.url ?? '/', 'http://localhost')
  } catch {
    sendText(response, 400, 'Bad Request')
    return
  }

  if (url.pathname === '/api/health') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      sendText(response, 405, 'Method Not Allowed', undefined, { Allow: 'GET, HEAD' })
      return
    }
    const body = JSON.stringify({
      ok: true,
      rooms: rooms.roomCount,
      players: rooms.playerCount,
    })
    response.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    response.end(request.method === 'HEAD' ? undefined : body)
    return
  }

  if (url.pathname.startsWith('/api/')) {
    sendJson(response, 404, { error: 'NOT_FOUND' })
    return
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendText(response, 405, 'Method Not Allowed', undefined, { Allow: 'GET, HEAD' })
    return
  }

  let pathname: string
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    sendText(response, 400, 'Bad Request')
    return
  }
  if (pathname.includes('\u0000')) {
    sendText(response, 400, 'Bad Request')
    return
  }

  const relativePath = pathname.endsWith('/') ? `${pathname}index.html` : pathname
  const candidate = resolve(distDir, `.${relativePath}`)
  if (candidate !== distDir && !candidate.startsWith(distDir + sep)) {
    sendText(response, 404, 'Not Found')
    return
  }
  if (tryServeFile(request, response, candidate, pathname)) return

  // 没有扩展名的页面路径回退到 index.html（例如以后可能出现的 /room/XXXX 路由）。
  if (!extname(pathname)) {
    const indexPath = join(distDir, 'index.html')
    if (tryServeFile(request, response, indexPath, '/index.html')) return
    sendText(
      response,
      503,
      '前端尚未构建：请先运行 npm run build，再访问本服务；开发调试请使用 npm run dev（Vite）。',
    )
    return
  }

  sendText(response, 404, 'Not Found')
}

export function createGameServer(options: GameServerOptions = {}): GameServer {
  const distDir = resolve(options.distDir ?? join(process.cwd(), 'dist'))
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? 30_000
  const sweepIntervalMs = options.sweepIntervalMs ?? 60_000
  const rooms = new RoomManager(options)

  const httpServer = createServer((request, response) => {
    try {
      handleHttpRequest(request, response, distDir, rooms)
    } catch (error) {
      console.error('[http] 处理请求失败', error)
      if (!response.headersSent) sendText(response, 500, 'Internal Server Error')
      else response.end()
    }
  })

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  })
  const alive = new WeakSet<WebSocket>()

  wss.on('connection', (socket: WebSocket) => {
    alive.add(socket)
    socket.on('pong', () => {
      alive.add(socket)
    })
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        rooms.handleRawMessage(socket, null)
        return
      }
      const text = Array.isArray(data)
        ? Buffer.concat(data).toString('utf8')
        : Buffer.isBuffer(data)
          ? data.toString('utf8')
          : Buffer.from(data).toString('utf8')
      rooms.handleRawMessage(socket, text)
    })
    socket.on('close', () => {
      alive.delete(socket)
      rooms.handleDisconnect(socket)
    })
    socket.on('error', () => {
      rooms.handleDisconnect(socket)
    })
  })

  httpServer.on('upgrade', (request, socket, head) => {
    let pathname = '/'
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname
    } catch {
      socket.destroy()
      return
    }
    if (pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request)
    })
  })

  let heartbeatTimer: NodeJS.Timeout | null = null
  if (heartbeatIntervalMs > 0) {
    heartbeatTimer = setInterval(() => {
      for (const socket of wss.clients) {
        if (!alive.has(socket)) {
          socket.terminate()
          continue
        }
        alive.delete(socket)
        try {
          socket.ping()
        } catch {
          socket.terminate()
        }
      }
    }, heartbeatIntervalMs)
    heartbeatTimer.unref?.()
  }

  let sweepTimer: NodeJS.Timeout | null = null
  if (sweepIntervalMs > 0) {
    sweepTimer = setInterval(() => {
      rooms.sweepIdleRooms()
    }, sweepIntervalMs)
    sweepTimer.unref?.()
  }

  function address(): GameServerAddress | null {
    const raw = httpServer.address()
    if (raw === null || typeof raw === 'string') return null
    return { port: raw.port, host: raw.address }
  }

  function listen(port = 8787, host = '0.0.0.0'): Promise<GameServerAddress> {
    return new Promise((resolveListen, rejectListen) => {
      const onError = (error: Error) => {
        httpServer.off('listening', onListening)
        rejectListen(error)
      }
      const onListening = () => {
        httpServer.off('error', onError)
        const current = address()
        if (current) resolveListen(current)
        else rejectListen(new Error('无法获取监听地址'))
      }
      httpServer.once('error', onError)
      httpServer.once('listening', onListening)
      httpServer.listen(port, host)
    })
  }

  function close(): Promise<void> {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer)
      heartbeatTimer = null
    }
    if (sweepTimer) {
      clearInterval(sweepTimer)
      sweepTimer = null
    }
    for (const client of wss.clients) {
      try {
        client.terminate()
      } catch {
        // 忽略已经断开的连接。
      }
    }
    try {
      wss.close()
    } catch {
      // 忽略关闭异常。
    }
    if (!httpServer.listening) return Promise.resolve()
    return new Promise((resolveClose) => {
      httpServer.close(() => resolveClose())
      httpServer.closeAllConnections?.()
    })
  }

  return { httpServer, wss, rooms, listen, close, address }
}
