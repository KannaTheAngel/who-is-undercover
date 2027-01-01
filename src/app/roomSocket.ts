import type { ServerMessage } from '../server/protocol.ts'

export type SocketStatus = 'connecting' | 'online' | 'reconnecting' | 'closed'

export interface RoomSocketCloseInfo {
  readonly code: number
  readonly reason: string
  readonly willReconnect: boolean
}

export interface RoomSocketHandlers {
  onStatus(status: SocketStatus): void
  onOpen(info: { readonly reconnected: boolean }): void
  onMessage(message: ServerMessage): void
  onClose(info: RoomSocketCloseInfo): void
}

const CLOSE_REPLACED = 4001
const CLOSE_KICKED = 4002
const RECONNECT_BASE_MS = 500
const RECONNECT_MAX_MS = 5000

/**
 * 浏览器端 WebSocket 封装：负责连接、断线后的自动重连。
 * 服务器以 4001（被其他页面挤掉）或 4002（被房主移出）关闭时不会自动重连，
 * 由页面决定是否重新建立一条干净连接。
 */
export class RoomSocket {
  private readonly url: string
  private readonly handlers: RoomSocketHandlers
  private ws: WebSocket | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private manualClose = false
  private openedOnce = false
  private attempt = 0

  constructor(url: string, handlers: RoomSocketHandlers) {
    this.url = url
    this.handlers = handlers
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.CONNECTING || this.ws.readyState === WebSocket.OPEN)) {
      return
    }
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.manualClose = false
    this.openSocket()
  }

  send(command: unknown): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false
    try {
      this.ws.send(JSON.stringify(command))
      return true
    } catch {
      return false
    }
  }

  disconnect(): void {
    this.manualClose = true
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    const ws = this.ws
    this.ws = null
    try {
      ws?.close()
    } catch {
      // 忽略关闭异常。
    }
    this.handlers.onStatus('closed')
  }

  private openSocket(): void {
    this.handlers.onStatus(this.openedOnce ? 'reconnecting' : 'connecting')
    let ws: WebSocket
    try {
      ws = new WebSocket(this.url)
    } catch {
      this.scheduleReconnect(false)
      return
    }
    this.ws = ws

    ws.onopen = () => {
      if (this.ws !== ws) return
      this.attempt = 0
      const reconnected = this.openedOnce
      this.openedOnce = true
      this.handlers.onStatus('online')
      this.handlers.onOpen({ reconnected })
    }

    ws.onmessage = (event) => {
      if (this.ws !== ws) return
      if (typeof event.data !== 'string') return
      let message: unknown
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (
        message !== null &&
        typeof message === 'object' &&
        ((message as { type?: unknown }).type === 'room' ||
          (message as { type?: unknown }).type === 'error')
      ) {
        this.handlers.onMessage(message as ServerMessage)
      }
    }

    ws.onclose = (event) => {
      if (this.ws !== ws) return
      this.ws = null
      this.handleClose(event.code, event.reason || '')
    }

    ws.onerror = () => {
      // 浏览器随后会触发 close，由 handleClose 统一处理。
    }
  }

  private handleClose(code: number, reason: string): void {
    if (this.manualClose) {
      this.handlers.onStatus('closed')
      this.handlers.onClose({ code, reason, willReconnect: false })
      return
    }
    if (code === CLOSE_REPLACED || code === CLOSE_KICKED) {
      this.handlers.onStatus('closed')
      this.handlers.onClose({ code, reason, willReconnect: false })
      return
    }
    this.scheduleReconnect(true, code, reason)
  }

  private scheduleReconnect(
    notifyClose: boolean,
    code = 1006,
    reason = '',
  ): void {
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.attempt, RECONNECT_MAX_MS)
    this.attempt += 1
    this.handlers.onStatus('reconnecting')
    this.timer = setTimeout(() => {
      this.timer = null
      if (!this.manualClose) this.openSocket()
    }, delay)
    if (notifyClose) {
      this.handlers.onClose({ code, reason, willReconnect: true })
    }
  }
}
