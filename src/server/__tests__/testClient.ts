import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from 'ws'
import type { ErrorMessage, RoomMessage, RoomView } from '../protocol.ts'
import { createGameServer, type GameServer, type GameServerOptions } from '../server.ts'

export interface TestServer {
  readonly server: GameServer
  readonly baseUrl: string
  readonly wsUrl: string
  readonly distDir: string
  readonly tmpDir: string
  cleanup(): Promise<void>
}

export async function startTestServer(
  overrides: Partial<GameServerOptions> = {},
): Promise<TestServer> {
  const tmpDir = mkdtempSync(join(tmpdir(), 'wiu-server-test-'))
  const distDir = join(tmpDir, 'dist')
  mkdirSync(join(distDir, 'assets'), { recursive: true })
  writeFileSync(
    join(distDir, 'index.html'),
    '<!doctype html><html><head><title>谁是卧底测试页</title></head><body><div id="app">ok</div></body></html>',
  )
  writeFileSync(join(distDir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>')
  writeFileSync(join(distDir, 'assets', 'app-abc123.js'), 'console.log("ok")\n')
  writeFileSync(join(tmpDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE_DIST')

  const server = createGameServer({
    distDir,
    heartbeatIntervalMs: 0,
    sweepIntervalMs: 0,
    ...overrides,
  })
  const address = await server.listen(0, '127.0.0.1')
  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    wsUrl: `ws://127.0.0.1:${address.port}/ws`,
    distDir,
    tmpDir,
    async cleanup() {
      await server.close()
      rmSync(tmpDir, { recursive: true, force: true })
    },
  }
}

export interface CloseInfo {
  readonly code: number
  readonly reason: string
}

export interface TestClient {
  readonly ws: WebSocket
  readonly rooms: RoomView[]
  readonly errors: ErrorMessage[]
  readonly closed: Promise<CloseInfo>
  isClosed: boolean
  send(command: unknown): void
  sendRaw(text: string): void
  nextRoom(
    predicate?: (room: RoomView) => boolean,
    timeoutMs?: number,
  ): Promise<RoomView>
  nextError(
    predicate?: (error: ErrorMessage) => boolean,
    timeoutMs?: number,
  ): Promise<ErrorMessage>
  close(): void
}

interface RoomWaiter {
  readonly predicate: (room: RoomView) => boolean
  readonly resolve: (room: RoomView) => void
  readonly reject: (error: Error) => void
  readonly timer: NodeJS.Timeout
}

interface ErrorWaiter {
  readonly predicate: (error: ErrorMessage) => boolean
  readonly resolve: (error: ErrorMessage) => void
  readonly reject: (error: Error) => void
  readonly timer: NodeJS.Timeout
}

export function connectTestClient(url: string): Promise<TestClient> {
  return new Promise((resolveConnect, rejectConnect) => {
    const ws = new WebSocket(url)
    const rooms: RoomView[] = []
    const errors: ErrorMessage[] = []
    const roomWaiters: RoomWaiter[] = []
    const errorWaiters: ErrorWaiter[] = []
    let roomCursor = 0
    let errorCursor = 0
    let isClosed = false

    let resolveClosed!: (info: CloseInfo) => void
    const closed = new Promise<CloseInfo>((resolve) => {
      resolveClosed = resolve
    })

    ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as RoomMessage | ErrorMessage
      if (message.type === 'room') {
        rooms.push(message.room)
        const index = roomWaiters.findIndex((waiter) => waiter.predicate(message.room))
        if (index >= 0) {
          const [waiter] = roomWaiters.splice(index, 1)
          clearTimeout(waiter.timer)
          roomCursor = rooms.length
          waiter.resolve(message.room)
        }
      } else {
        errors.push(message)
        const index = errorWaiters.findIndex((waiter) => waiter.predicate(message))
        if (index >= 0) {
          const [waiter] = errorWaiters.splice(index, 1)
          clearTimeout(waiter.timer)
          errorCursor = errors.length
          waiter.resolve(message)
        }
      }
    })

    ws.on('close', (code, reason) => {
      isClosed = true
      const info: CloseInfo = { code, reason: reason.toString() }
      resolveClosed(info)
      for (const waiter of roomWaiters.splice(0)) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error(`连接已关闭：${code} ${info.reason}`))
      }
      for (const waiter of errorWaiters.splice(0)) {
        clearTimeout(waiter.timer)
        waiter.reject(new Error(`连接已关闭：${code} ${info.reason}`))
      }
    })

    ws.on('error', (error) => {
      if (ws.readyState === WebSocket.CONNECTING) rejectConnect(error)
    })

    ws.on('open', () => {
      const client: TestClient = {
        ws,
        rooms,
        errors,
        closed,
        get isClosed() {
          return isClosed
        },
        send(command: unknown) {
          ws.send(JSON.stringify(command))
        },
        sendRaw(text: string) {
          ws.send(text)
        },
        nextRoom(predicate = () => true, timeoutMs = 3000) {
          const existingIndex = rooms.findIndex(
            (room, index) => index >= roomCursor && predicate(room),
          )
          if (existingIndex >= 0) {
            roomCursor = existingIndex + 1
            return Promise.resolve(rooms[existingIndex])
          }
          return new Promise<RoomView>((resolve, reject) => {
            const timer = setTimeout(() => {
              const index = roomWaiters.indexOf(waiter)
              if (index >= 0) roomWaiters.splice(index, 1)
              reject(new Error(`等待房间快照超时（已收到 ${rooms.length} 条房间消息）`))
            }, timeoutMs)
            const waiter: RoomWaiter = { predicate, resolve, reject, timer }
            roomWaiters.push(waiter)
          })
        },
        nextError(predicate = () => true, timeoutMs = 3000) {
          const existingIndex = errors.findIndex(
            (error, index) => index >= errorCursor && predicate(error),
          )
          if (existingIndex >= 0) {
            errorCursor = existingIndex + 1
            return Promise.resolve(errors[existingIndex])
          }
          return new Promise<ErrorMessage>((resolve, reject) => {
            const timer = setTimeout(() => {
              const index = errorWaiters.indexOf(waiter)
              if (index >= 0) errorWaiters.splice(index, 1)
              reject(new Error(`等待错误消息超时（已收到 ${errors.length} 条错误消息）`))
            }, timeoutMs)
            const waiter: ErrorWaiter = { predicate, resolve, reject, timer }
            errorWaiters.push(waiter)
          })
        },
        close() {
          ws.close()
        },
      }
      resolveConnect(client)
    })
  })
}

/** 常用流程：创建房间并返回创建者客户端与初始视图。 */
export async function createRoomWithClient(
  wsUrl: string,
  options: { playerCount?: number; blankEnabled?: boolean; nickname?: string } = {},
): Promise<{ client: TestClient; room: RoomView }> {
  const client = await connectTestClient(wsUrl)
  client.send({
    type: 'createRoom',
    playerCount: options.playerCount ?? 5,
    ...(options.blankEnabled === undefined ? {} : { blankEnabled: options.blankEnabled }),
    ...(options.nickname === undefined ? {} : { nickname: options.nickname }),
  })
  const room = await client.nextRoom()
  return { client, room }
}
