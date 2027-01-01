import { randomBytes, randomInt as cryptoRandomInt } from 'node:crypto'
import type { PlayerView } from '../game/index.ts'

export const ROOM_CODE_LENGTH = 6
/** 去掉容易混淆的 0/O/1/I，共 32 个字符，6 位约 10.7 亿种组合。 */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const NICKNAME_MAX_LENGTH = 12
export const MAX_MESSAGE_BYTES = 16 * 1024

export type RoomStatus = 'lobby' | 'playing'

export interface LobbySettings {
  /** 目标人数，也是房间容量；大厅里房主可以在 3–12 之间调整。 */
  readonly playerCount: number
  /** 5 人及以上是否加入 1 个白板。 */
  readonly blankEnabled: boolean
}

export interface LobbyPlayerView {
  readonly seat: number
  readonly nickname: string
  readonly ready: boolean
  readonly online: boolean
  readonly isHost: boolean
  readonly isYou: boolean
}

export interface RoomView {
  readonly code: string
  readonly status: RoomStatus
  readonly hostSeat: number
  readonly settings: LobbySettings
  readonly you: {
    readonly seat: number
    readonly token: string
    readonly nickname: string
    readonly host: boolean
    readonly ready: boolean
  }
  /** 公开的座位列表；不包含任何人的令牌。 */
  readonly players: readonly LobbyPlayerView[]
  /** 对局开始后是该座位在规则内核里的私有视图；大厅阶段为 null。 */
  readonly game: PlayerView | null
}

export interface RoomMessage {
  readonly type: 'room'
  readonly room: RoomView
}

export interface ErrorMessage {
  readonly type: 'error'
  readonly code: ErrorCode
  readonly message: string
  readonly requestId?: string
}

export type ServerMessage = RoomMessage | ErrorMessage

export type ErrorCode =
  | 'BAD_MESSAGE'
  | 'UNKNOWN_COMMAND'
  | 'NOT_IN_ROOM'
  | 'ALREADY_IN_ROOM'
  | 'ROOM_NOT_FOUND'
  | 'ROOM_FULL'
  | 'GAME_IN_PROGRESS'
  | 'INVALID_ROOM_CODE'
  | 'INVALID_TOKEN'
  | 'INVALID_NICKNAME'
  | 'INVALID_PLAYER_COUNT'
  | 'INVALID_SETTINGS'
  | 'INVALID_SEAT'
  | 'NOT_HOST'
  | 'WRONG_STATUS'
  | 'ROOM_NOT_FULL'
  | 'NOT_ALL_READY'
  | 'PLAYER_OFFLINE'
  | 'PLAYER_COUNT_BELOW_JOINED'
  | 'CANNOT_KICK_SELF'
  | 'REPLACED'
  | 'KICKED'
  | 'INTERNAL_ERROR'
  // 以下错误码直接来自规则内核的 GameRuleError，经服务端原样返回给操作者。
  | 'WRONG_PHASE'
  | 'ALREADY_CONFIRMED'
  | 'NOT_VOTING_STARTER'
  | 'SEAT_ELIMINATED'
  | 'INVALID_VOTE_TARGET'
  | 'SELF_VOTE'
  | 'ALREADY_VOTED'

export class RoomError extends Error {
  readonly code: ErrorCode
  readonly requestId?: string

  constructor(code: ErrorCode, message: string, requestId?: string) {
    super(message)
    this.name = 'RoomError'
    this.code = code
    this.requestId = requestId
  }
}

export interface CommandBase {
  readonly requestId?: string
}

export type ClientCommand =
  | (CommandBase & {
      readonly type: 'createRoom'
      readonly playerCount: number
      readonly blankEnabled?: boolean
      readonly nickname?: unknown
    })
  | (CommandBase & {
      readonly type: 'joinRoom'
      readonly code: unknown
      readonly nickname?: unknown
    })
  | (CommandBase & {
      readonly type: 'rejoinRoom'
      readonly code: unknown
      readonly token: unknown
    })
  | (CommandBase & { readonly type: 'leaveRoom' })
  | (CommandBase & { readonly type: 'setReady'; readonly ready: boolean })
  | (CommandBase & {
      readonly type: 'setSettings'
      readonly playerCount?: number
      readonly blankEnabled?: boolean
    })
  | (CommandBase & { readonly type: 'kickPlayer'; readonly seat: number })
  | (CommandBase & { readonly type: 'startGame' })
  | (CommandBase & { readonly type: 'abortGame' })
  | (CommandBase & { readonly type: 'confirmWord' })
  | (CommandBase & { readonly type: 'beginVoting' })
  | (CommandBase & { readonly type: 'castVote'; readonly target: number })
  | (CommandBase & { readonly type: 'continueGame' })
  | (CommandBase & { readonly type: 'nextGame' })

export interface ParsedCommand {
  readonly command: ClientCommand
  readonly requestId?: string
}

/**
 * 解析客户端发来的 JSON 文本，只做结构检查（是否为对象、type 是否存在）。
 * 各命令字段的类型与规则校验由房间管理器完成，便于给出精确的错误码。
 */
export function parseClientCommand(raw: string | null): ParsedCommand {
  if (raw === null) {
    throw new RoomError('BAD_MESSAGE', '只接受 JSON 文本消息')
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new RoomError('BAD_MESSAGE', '消息不是有效的 JSON')
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new RoomError('BAD_MESSAGE', '消息必须是一个 JSON 对象')
  }
  const record = data as Record<string, unknown>
  const requestId =
    typeof record.requestId === 'string' && record.requestId.length > 0 && record.requestId.length <= 64
      ? record.requestId
      : undefined
  const type = record.type
  if (typeof type !== 'string' || type.length === 0) {
    throw new RoomError('BAD_MESSAGE', '消息缺少 type 字段', requestId)
  }

  const base = requestId === undefined ? {} : { requestId }
  switch (type) {
    case 'createRoom':
      return {
        requestId,
        command: {
          ...base,
          type,
          playerCount: record.playerCount as number,
          blankEnabled: record.blankEnabled as boolean | undefined,
          nickname: record.nickname,
        },
      }
    case 'joinRoom':
      return {
        requestId,
        command: { ...base, type, code: record.code, nickname: record.nickname },
      }
    case 'rejoinRoom':
      return {
        requestId,
        command: { ...base, type, code: record.code, token: record.token },
      }
    case 'leaveRoom':
      return { requestId, command: { ...base, type } }
    case 'setReady':
      return { requestId, command: { ...base, type, ready: record.ready as boolean } }
    case 'setSettings':
      return {
        requestId,
        command: {
          ...base,
          type,
          playerCount: record.playerCount as number | undefined,
          blankEnabled: record.blankEnabled as boolean | undefined,
        },
      }
    case 'kickPlayer':
      return { requestId, command: { ...base, type, seat: record.seat as number } }
    case 'startGame':
      return { requestId, command: { ...base, type } }
    case 'abortGame':
      return { requestId, command: { ...base, type } }
    case 'confirmWord':
      return { requestId, command: { ...base, type } }
    case 'beginVoting':
      return { requestId, command: { ...base, type } }
    case 'castVote':
      return {
        requestId,
        command: { ...base, type, target: record.target as number },
      }
    case 'continueGame':
      return { requestId, command: { ...base, type } }
    case 'nextGame':
      return { requestId, command: { ...base, type } }
    default:
      throw new RoomError('UNKNOWN_COMMAND', `不支持的操作：${type}`, requestId)
  }
}

export function generateRoomCode(): string {
  let code = ''
  for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
    code += ROOM_CODE_ALPHABET[cryptoRandomInt(ROOM_CODE_ALPHABET.length)]
  }
  return code
}

/** 128 位以上随机令牌，用来证明“ reconnect 时你还是原来的座位 ”。 */
export function generatePlayerToken(): string {
  return randomBytes(24).toString('base64url')
}

export function normalizeRoomCode(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw new RoomError('INVALID_ROOM_CODE', '请输入房间码')
  }
  const code = raw.trim().toUpperCase()
  if (
    code.length !== ROOM_CODE_LENGTH ||
    [...code].some((char) => !ROOM_CODE_ALPHABET.includes(char))
  ) {
    throw new RoomError(
      'INVALID_ROOM_CODE',
      `房间码是 ${ROOM_CODE_LENGTH} 位字母数字（不含 0、O、1、I）`,
    )
  }
  return code
}

/**
 * 规范化昵称：去掉控制字符、合并空白、限制 12 个字符；留空时使用默认昵称。
 */
export function normalizeNickname(raw: unknown, fallback: string): string {
  if (raw === undefined || raw === null) return fallback
  if (typeof raw !== 'string') {
    throw new RoomError('INVALID_NICKNAME', '昵称格式不正确')
  }
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (cleaned.length === 0) return fallback
  if (Array.from(cleaned).length > NICKNAME_MAX_LENGTH) {
    throw new RoomError('INVALID_NICKNAME', `昵称最多 ${NICKNAME_MAX_LENGTH} 个字符`)
  }
  return cleaned
}
