import { randomBytes } from 'node:crypto'
import type { WebSocket } from 'ws'
import {
  GameRuleError,
  MAX_PLAYERS,
  MIN_PLAYERS,
  beginVoting,
  castVote,
  confirmWord,
  continueAfterVote,
  createGame,
  createSeededRng,
  getPlayerView,
  getStarterSeat,
  type GameState,
  type Rng,
} from '../game/index.ts'
import {
  RoomError,
  generatePlayerToken,
  generateRoomCode,
  normalizeNickname,
  normalizeRoomCode,
  parseClientCommand,
  type ClientCommand,
  type ErrorCode,
  type LobbyPlayerView,
  type RoomStatus,
  type RoomView,
  type ServerMessage,
} from './protocol.ts'

const WS_OPEN = 1
const WS_CONNECTING = 0
const DEFAULT_EMPTY_ROOM_TTL_MS = 10 * 60 * 1000
const MAX_CODE_ATTEMPTS = 100
const CLOSE_REPLACED = 4001
const CLOSE_KICKED = 4002

export interface RoomManagerOptions {
  readonly now?: () => number
  /** 所有玩家都离线后，房间保留多久再清理，默认 10 分钟。 */
  readonly emptyRoomTtlMs?: number
  readonly rngFactory?: () => Rng
  readonly codeGenerator?: () => string
  readonly tokenGenerator?: () => string
}

export interface RoomPlayer {
  seat: number
  readonly token: string
  readonly nickname: string
  ready: boolean
  online: boolean
  socket: WebSocket | null
}

export interface Room {
  readonly code: string
  status: RoomStatus
  hostSeat: number
  playerCount: number
  blankEnabled: boolean
  readonly players: RoomPlayer[]
  game: GameState | null
  /** 当前牌局使用的随机源：确认完所有词语、每轮继续时决定发言顺序。 */
  gameRng: Rng | null
  /** 本房间已经用过的词对，下一局优先避开。 */
  readonly usedWordPairIds: string[]
  /** 所有玩家都离线的起始时刻；有玩家在线时为 null。 */
  emptySince: number | null
  readonly createdAt: number
}

interface Membership {
  readonly room: Room
  readonly player: RoomPlayer
}

function defaultRngFactory(): Rng {
  return createSeededRng(randomBytes(4).readUInt32LE(0))
}

function validatePlayerCount(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < MIN_PLAYERS ||
    value > MAX_PLAYERS
  ) {
    throw new RoomError(
      'INVALID_PLAYER_COUNT',
      `玩家人数必须是 ${MIN_PLAYERS}–${MAX_PLAYERS} 的整数`,
    )
  }
  return value
}

function sendTo(socket: WebSocket | null, message: ServerMessage): void {
  if (!socket || socket.readyState !== WS_OPEN) return
  try {
    socket.send(JSON.stringify(message))
  } catch {
    // 连接正在关闭：交给 close 事件清理，这里不抛出。
  }
}

function closeSocket(socket: WebSocket | null, code: number, reason: string): void {
  if (!socket) return
  if (socket.readyState !== WS_OPEN && socket.readyState !== WS_CONNECTING) return
  try {
    socket.close(code, reason)
  } catch {
    // 忽略关闭失败。
  }
}

function buildRoomView(room: Room, viewer: RoomPlayer): RoomView {
  const players: LobbyPlayerView[] = room.players.map((player) => ({
    seat: player.seat,
    nickname: player.nickname,
    ready: player.ready,
    online: player.online,
    isHost: player.seat === room.hostSeat,
    isYou: player.seat === viewer.seat,
  }))
  return {
    code: room.code,
    status: room.status,
    hostSeat: room.hostSeat,
    settings: {
      playerCount: room.playerCount,
      blankEnabled: room.blankEnabled,
    },
    you: {
      seat: viewer.seat,
      token: viewer.token,
      nickname: viewer.nickname,
      host: viewer.seat === room.hostSeat,
      ready: viewer.ready,
    },
    players,
    game: room.game ? getPlayerView(room.game, viewer.seat) : null,
  }
}

/**
 * 内存房间管理器：负责大厅、座位、房主转移、断线重连和开局/结束占位。
 * 它不依赖 HTTP 或具体端口，只通过 WebSocket 收发 JSON 文本；测试可以直接用真实 ws 客户端驱动。
 */
export class RoomManager {
  private readonly rooms = new Map<string, Room>()
  private readonly members = new Map<WebSocket, Membership>()
  private readonly now: () => number
  private readonly emptyRoomTtlMs: number
  private readonly rngFactory: () => Rng
  private readonly createCode: () => string
  private readonly createToken: () => string

  constructor(options: RoomManagerOptions = {}) {
    this.now = options.now ?? Date.now
    this.emptyRoomTtlMs = options.emptyRoomTtlMs ?? DEFAULT_EMPTY_ROOM_TTL_MS
    this.rngFactory = options.rngFactory ?? defaultRngFactory
    this.createCode = options.codeGenerator ?? generateRoomCode
    this.createToken = options.tokenGenerator ?? generatePlayerToken
  }

  get roomCount(): number {
    return this.rooms.size
  }

  get playerCount(): number {
    let total = 0
    for (const room of this.rooms.values()) total += room.players.length
    return total
  }

  /** 供测试和健康检查读取房间摘要（不包含令牌或牌局秘密）。 */
  getRoomStatus(code: string): RoomStatus | null {
    return this.rooms.get(code)?.status ?? null
  }

  /** 处理一条客户端消息；任何规则错误都会转换成带错误码的 error 消息发回当前连接。 */
  handleRawMessage(socket: WebSocket, raw: string | null): void {
    let requestId: string | undefined
    try {
      const parsed = parseClientCommand(raw)
      requestId = parsed.requestId
      this.dispatch(socket, parsed.command)
    } catch (error) {
      if (error instanceof RoomError) {
        this.sendError(socket, error.code, error.message, error.requestId ?? requestId)
      } else {
        console.error('[room] 未预期的错误', error)
        this.sendError(socket, 'INTERNAL_ERROR', '服务器内部错误，请稍后重试', requestId)
      }
    }
  }

  /** 连接关闭时调用；同一个连接重复调用是安全的。 */
  handleDisconnect(socket: WebSocket): void {
    const membership = this.members.get(socket)
    if (!membership) return
    this.members.delete(socket)
    const { room, player } = membership
    if (this.rooms.get(room.code) !== room) return
    if (player.socket !== socket) return

    player.socket = null
    player.online = false
    if (player.seat === room.hostSeat) {
      this.transferHostToOnline(room)
    }
    this.updateEmptySince(room)
    this.broadcast(room)
  }

  /** 清理长时间所有玩家都离线的房间。 */
  sweepIdleRooms(): number {
    const now = this.now()
    let removed = 0
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && now - room.emptySince >= this.emptyRoomTtlMs) {
        this.rooms.delete(code)
        removed += 1
      }
    }
    return removed
  }

  private dispatch(socket: WebSocket, command: ClientCommand): void {
    try {
      switch (command.type) {
        case 'createRoom':
          this.createRoom(socket, command)
          return
        case 'joinRoom':
          this.joinRoom(socket, command)
          return
        case 'rejoinRoom':
          this.rejoinRoom(socket, command)
          return
        case 'leaveRoom':
          this.leaveRoom(socket)
          return
        case 'setReady':
          this.setReady(socket, command.ready)
          return
        case 'setSettings':
          this.setSettings(socket, command.playerCount, command.blankEnabled)
          return
        case 'kickPlayer':
          this.kickPlayer(socket, command.seat)
          return
        case 'startGame':
          this.startGame(socket)
          return
        case 'abortGame':
          this.abortGame(socket)
          return
        case 'confirmWord':
          this.confirmWord(socket)
          return
        case 'beginVoting':
          this.beginVoting(socket)
          return
        case 'castVote':
          this.castVote(socket, command.target)
          return
        case 'continueGame':
          this.continueGame(socket)
          return
        case 'nextGame':
          this.nextGame(socket)
          return
      }
    } catch (error) {
      if (error instanceof GameRuleError) {
        // 规则内核的错误码与文案原样返回给客户端。
        throw new RoomError(error.code as ErrorCode, error.message)
      }
      throw error
    }
  }

  private sendError(
    socket: WebSocket,
    code: ErrorCode,
    message: string,
    requestId?: string,
  ): void {
    sendTo(socket, {
      type: 'error',
      code,
      message,
      ...(requestId === undefined ? {} : { requestId }),
    })
  }

  private requireMembership(socket: WebSocket): Membership {
    const membership = this.members.get(socket)
    if (!membership || this.rooms.get(membership.room.code) !== membership.room) {
      throw new RoomError('NOT_IN_ROOM', '你还没有加入任何房间')
    }
    return membership
  }

  private requireHost(room: Room, player: RoomPlayer): void {
    if (player.seat !== room.hostSeat) {
      throw new RoomError('NOT_HOST', '只有房主可以执行这个操作')
    }
  }

  private generateUniqueCode(): string {
    for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt += 1) {
      const code = this.createCode().trim().toUpperCase()
      if (code.length > 0 && !this.rooms.has(code)) return code
    }
    throw new RoomError('INTERNAL_ERROR', '房间码生成失败，请稍后重试')
  }

  private createRoom(
    socket: WebSocket,
    command: Extract<ClientCommand, { type: 'createRoom' }>,
  ): void {
    if (this.members.has(socket)) {
      throw new RoomError('ALREADY_IN_ROOM', '你已经在房间里了，请先离开当前房间')
    }
    const playerCount = validatePlayerCount(command.playerCount)
    if (command.blankEnabled !== undefined && typeof command.blankEnabled !== 'boolean') {
      throw new RoomError('INVALID_SETTINGS', '白板开关必须是布尔值')
    }
    const blankEnabled = command.blankEnabled ?? true
    const nickname = normalizeNickname(command.nickname, '玩家1号')

    const code = this.generateUniqueCode()
    const player: RoomPlayer = {
      seat: 1,
      token: this.createToken(),
      nickname,
      ready: false,
      online: true,
      socket,
    }
    const room: Room = {
      code,
      status: 'lobby',
      hostSeat: 1,
      playerCount,
      blankEnabled,
      players: [player],
      game: null,
      gameRng: null,
      usedWordPairIds: [],
      emptySince: null,
      createdAt: this.now(),
    }
    this.rooms.set(code, room)
    this.members.set(socket, { room, player })
    this.broadcast(room)
  }

  private joinRoom(
    socket: WebSocket,
    command: Extract<ClientCommand, { type: 'joinRoom' }>,
  ): void {
    if (this.members.has(socket)) {
      throw new RoomError('ALREADY_IN_ROOM', '你已经在房间里了，请先离开当前房间')
    }
    const code = normalizeRoomCode(command.code)
    const room = this.rooms.get(code)
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', '房间不存在，可能已经被解散或过期')
    }
    if (room.status !== 'lobby') {
      throw new RoomError('GAME_IN_PROGRESS', '对局已经开始，请用原来的链接或令牌重新进入')
    }
    if (room.players.length >= room.playerCount) {
      throw new RoomError('ROOM_FULL', '房间已满')
    }

    const seat = room.players.length + 1
    const nickname = normalizeNickname(command.nickname, `玩家${seat}号`)
    const player: RoomPlayer = {
      seat,
      token: this.createToken(),
      nickname,
      ready: false,
      online: true,
      socket,
    }
    room.players.push(player)
    room.emptySince = null
    // 如果原来的房主已经离线且没有其他人接管，新房主顺延给编号最小的在线玩家（通常是刚加入的人）。
    this.transferHostToOnline(room)
    this.members.set(socket, { room, player })
    this.broadcast(room)
  }

  private rejoinRoom(
    socket: WebSocket,
    command: Extract<ClientCommand, { type: 'rejoinRoom' }>,
  ): void {
    if (this.members.has(socket)) {
      throw new RoomError('ALREADY_IN_ROOM', '你已经在房间里了，请先离开当前房间')
    }
    const code = normalizeRoomCode(command.code)
    const room = this.rooms.get(code)
    if (!room) {
      throw new RoomError('ROOM_NOT_FOUND', '房间不存在，可能已经被解散或过期')
    }
    if (typeof command.token !== 'string' || command.token.length === 0) {
      throw new RoomError('INVALID_TOKEN', '缺少重连令牌')
    }
    const player = room.players.find((candidate) => candidate.token === command.token)
    if (!player) {
      throw new RoomError('INVALID_TOKEN', '重连令牌无效，无法回到原来的座位')
    }

    const previousSocket = player.socket
    if (previousSocket && previousSocket !== socket) {
      this.members.delete(previousSocket)
      this.sendError(previousSocket, 'REPLACED', '你已经在其他页面重新进入房间')
      closeSocket(previousSocket, CLOSE_REPLACED, 'replaced')
    }

    player.socket = socket
    player.online = true
    room.emptySince = null
    this.members.set(socket, { room, player })
    this.broadcast(room)
  }

  private leaveRoom(socket: WebSocket): void {
    const { room, player } = this.requireMembership(socket)
    this.members.delete(socket)
    player.socket = null
    player.online = false

    if (room.status === 'lobby') {
      this.removeLobbyPlayer(room, player)
      return
    }

    if (player.seat === room.hostSeat) {
      this.transferHostToOnline(room)
    }
    this.updateEmptySince(room)
    this.broadcast(room)
  }

  private setReady(socket: WebSocket, ready: unknown): void {
    const { room, player } = this.requireMembership(socket)
    if (room.status !== 'lobby') {
      throw new RoomError('WRONG_STATUS', '只有在大厅里才能修改准备状态')
    }
    if (typeof ready !== 'boolean') {
      throw new RoomError('BAD_MESSAGE', 'ready 必须是布尔值')
    }
    player.ready = ready
    this.broadcast(room)
  }

  private setSettings(
    socket: WebSocket,
    playerCount: unknown,
    blankEnabled: unknown,
  ): void {
    const { room, player } = this.requireMembership(socket)
    if (room.status !== 'lobby') {
      throw new RoomError('WRONG_STATUS', '只有在大厅里才能修改房间设置')
    }
    this.requireHost(room, player)

    const hasPlayerCount = playerCount !== undefined
    const hasBlankEnabled = blankEnabled !== undefined
    if (!hasPlayerCount && !hasBlankEnabled) {
      throw new RoomError('INVALID_SETTINGS', '没有需要修改的设置')
    }

    let nextPlayerCount: number | null = null
    if (hasPlayerCount) {
      nextPlayerCount = validatePlayerCount(playerCount)
      if (nextPlayerCount < room.players.length) {
        throw new RoomError(
          'PLAYER_COUNT_BELOW_JOINED',
          `当前已有 ${room.players.length} 人在房间里，人数不能少于这个数`,
        )
      }
    }
    if (hasBlankEnabled && typeof blankEnabled !== 'boolean') {
      throw new RoomError('INVALID_SETTINGS', '白板开关必须是布尔值')
    }

    if (nextPlayerCount !== null) room.playerCount = nextPlayerCount
    if (hasBlankEnabled) room.blankEnabled = blankEnabled as boolean
    this.broadcast(room)
  }

  private kickPlayer(socket: WebSocket, seat: unknown): void {
    const { room, player } = this.requireMembership(socket)
    if (room.status !== 'lobby') {
      throw new RoomError('WRONG_STATUS', '只有在大厅里才能移出玩家')
    }
    this.requireHost(room, player)
    if (typeof seat !== 'number' || !Number.isInteger(seat)) {
      throw new RoomError('INVALID_SEAT', '座位号必须是整数')
    }
    if (seat === player.seat) {
      throw new RoomError('CANNOT_KICK_SELF', '房主不能移出自己')
    }
    const target = room.players.find((candidate) => candidate.seat === seat)
    if (!target) {
      throw new RoomError('INVALID_SEAT', `没有 ${seat} 号玩家`)
    }

    const targetSocket = target.socket
    if (targetSocket) this.members.delete(targetSocket)
    target.socket = null
    target.online = false
    if (targetSocket) {
      this.sendError(targetSocket, 'KICKED', '你已被房主移出房间')
      closeSocket(targetSocket, CLOSE_KICKED, 'kicked')
    }
    this.removeLobbyPlayer(room, target)
  }

  private startGame(socket: WebSocket): void {
    const { room, player } = this.requireMembership(socket)
    if (room.status !== 'lobby') {
      throw new RoomError('WRONG_STATUS', '游戏已经开始了')
    }
    this.requireHost(room, player)
    if (room.players.length !== room.playerCount) {
      throw new RoomError(
        'ROOM_NOT_FULL',
        `还差 ${room.playerCount - room.players.length} 名玩家才能开始`,
      )
    }
    if (room.players.some((candidate) => !candidate.online)) {
      throw new RoomError('PLAYER_OFFLINE', '有玩家离线，等所有人回来后才能开始')
    }
    if (room.players.some((candidate) => !candidate.ready)) {
      throw new RoomError('NOT_ALL_READY', '还有玩家没有准备')
    }

    const rng = this.rngFactory()
    let game: GameState
    try {
      game = createGame(rng, {
        playerCount: room.playerCount,
        blankEnabled: room.blankEnabled,
        excludeWordPairIds: room.usedWordPairIds,
      })
    } catch (error) {
      console.error('[room] 创建对局失败', error)
      throw new RoomError('INTERNAL_ERROR', '创建对局失败，请稍后重试')
    }
    room.game = game
    room.gameRng = rng
    room.status = 'playing'
    room.usedWordPairIds.push(game.wordPairId)
    this.broadcast(room)
  }

  private abortGame(socket: WebSocket): void {
    const { room, player } = this.requireMembership(socket)
    if (room.status !== 'playing') {
      throw new RoomError('WRONG_STATUS', '当前没有进行中的对局')
    }
    this.requireHost(room, player)
    room.game = null
    room.gameRng = null
    room.status = 'lobby'
    for (const candidate of room.players) candidate.ready = false
    this.broadcast(room)
  }

  /** 取当前进行中的对局与它使用的随机源；不在对局中时抛 WRONG_STATUS。 */
  private requireActiveGame(socket: WebSocket): {
    room: Room
    player: RoomPlayer
    game: GameState
    rng: Rng
  } {
    const { room, player } = this.requireMembership(socket)
    if (room.status !== 'playing' || !room.game || !room.gameRng) {
      throw new RoomError('WRONG_STATUS', '当前没有进行中的对局')
    }
    return { room, player, game: room.game, rng: room.gameRng }
  }

  /** 发牌阶段：玩家确认自己已记住词语；全部确认后引擎自动进入第一轮发言。 */
  private confirmWord(socket: WebSocket): void {
    const { room, player, game, rng } = this.requireActiveGame(socket)
    room.game = confirmWord(game, player.seat, rng)
    this.broadcast(room)
  }

  /** 发言阶段结束：由负责人（1 号存活时是 1 号，否则是存活最小编号）发起投票。 */
  private beginVoting(socket: WebSocket): void {
    const { room, player, game } = this.requireActiveGame(socket)
    room.game = beginVoting(game, player.seat)
    this.broadcast(room)
  }

  /** 投票阶段：每个存活玩家秘密提交一票；最后一张票到达后引擎自动计票并进入投票结果。 */
  private castVote(socket: WebSocket, target: unknown): void {
    const { room, player, game } = this.requireActiveGame(socket)
    room.game = castVote(game, player.seat, target as number)
    this.broadcast(room)
  }

  /** 投票结果公布后：由同一负责人点击继续，进入下一轮发言或结算。 */
  private continueGame(socket: WebSocket): void {
    const { room, player, game, rng } = this.requireActiveGame(socket)
    if (game.phase !== 'voteResult') {
      throw new RoomError('WRONG_PHASE', '只有投票结果公布后才能继续')
    }
    const starter = getStarterSeat(game)
    if (player.seat !== starter) {
      throw new RoomError('NOT_VOTING_STARTER', `现在应由 ${starter} 号玩家点击继续`)
    }
    room.game = continueAfterVote(game, rng)
    this.broadcast(room)
  }

  /** 结算后：房主在所有人都在线时开始下一局，沿用房间与设置并避开已用过的词对。 */
  private nextGame(socket: WebSocket): void {
    const { room, player, game } = this.requireActiveGame(socket)
    this.requireHost(room, player)
    if (game.phase !== 'result') {
      throw new RoomError('WRONG_PHASE', '本局结算后才能开始下一局')
    }
    if (room.players.some((candidate) => !candidate.online)) {
      throw new RoomError('PLAYER_OFFLINE', '有玩家离线，等所有人回来后才能开始下一局')
    }

    const rng = this.rngFactory()
    let next: GameState
    try {
      next = createGame(rng, {
        playerCount: room.playerCount,
        blankEnabled: room.blankEnabled,
        excludeWordPairIds: room.usedWordPairIds,
      })
    } catch (error) {
      console.error('[room] 创建下一局失败', error)
      throw new RoomError('INTERNAL_ERROR', '创建下一局失败，请稍后重试')
    }
    room.game = next
    room.gameRng = rng
    room.usedWordPairIds.push(next.wordPairId)
    this.broadcast(room)
  }

  /** 仅用于大厅：移除玩家、保持座位连续（后面的座位号依次前移），必要时顺延房主。 */
  private removeLobbyPlayer(room: Room, target: RoomPlayer): void {
    const index = room.players.indexOf(target)
    if (index === -1) return
    const removedSeat = target.seat
    room.players.splice(index, 1)
    for (const player of room.players) {
      if (player.seat > removedSeat) player.seat -= 1
    }

    if (room.players.length === 0) {
      this.rooms.delete(room.code)
      return
    }
    if (room.hostSeat === removedSeat) {
      room.hostSeat = this.pickNextHostSeat(room)
    } else if (room.hostSeat > removedSeat) {
      room.hostSeat -= 1
    }
    this.updateEmptySince(room)
    this.broadcast(room)
  }

  private pickNextHostSeat(room: Room): number {
    const online = room.players
      .filter((player) => player.online)
      .sort((a, b) => a.seat - b.seat)
    if (online.length > 0) return online[0].seat
    return room.players
      .slice()
      .sort((a, b) => a.seat - b.seat)[0].seat
  }

  /** 当前房主离线时，把房主顺延给编号最小的在线玩家；没有在线玩家时暂不改变。 */
  private transferHostToOnline(room: Room): void {
    const currentHost = room.players.find((player) => player.seat === room.hostSeat)
    if (currentHost && currentHost.online) return
    const candidate = room.players
      .filter((player) => player.online)
      .sort((a, b) => a.seat - b.seat)[0]
    if (candidate) room.hostSeat = candidate.seat
  }

  private updateEmptySince(room: Room): void {
    const anyOnline = room.players.some((player) => player.online)
    if (anyOnline) {
      room.emptySince = null
    } else if (room.emptySince === null) {
      room.emptySince = this.now()
    }
  }

  private broadcast(room: Room): void {
    if (this.rooms.get(room.code) !== room) return
    for (const player of room.players) {
      if (!player.online || !player.socket) continue
      sendTo(player.socket, { type: 'room', room: buildRoomView(room, player) })
    }
  }
}
