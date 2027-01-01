import type { GameOutcome, SideAwardRule } from './outcome.ts'
import type { RoleId, RoleRegistry } from './roles.ts'

/** 座位号：1 到 playerCount 的整数。 */
export type SeatId = number

export interface PlayerState {
  readonly seat: SeatId
  readonly roleId: RoleId
  readonly alive: boolean
  /** 是否已在发牌阶段确认过自己的词语。 */
  readonly confirmed: boolean
  /** 该玩家自己有权看到的词语：平民/卧底 1 个，天使类角色 2 个（顺序随机），白板 0 个。 */
  readonly words: readonly string[]
}

export interface Ballot {
  readonly voter: SeatId
  readonly target: SeatId
}

export interface SeatVoteCount {
  readonly seat: SeatId
  readonly votes: number
}

/** 一轮投票的完整公开记录。outSeat 为 null 表示平票、无人出局。 */
export interface VoteRecord {
  readonly round: number
  /** 本轮参与投票的存活玩家数。 */
  readonly voterCount: number
  readonly ballots: readonly Ballot[]
  /** 每位候选人的得票数（包含 0 票的候选人），按座位号升序。 */
  readonly tally: readonly SeatVoteCount[]
  /** 得票最高的座位；平票时不止一个。 */
  readonly topSeats: readonly SeatId[]
  readonly outSeat: SeatId | null
  readonly outRoleId: RoleId | null
  readonly tie: boolean
}

export type SpeakingDirection = 'clockwise' | 'counterclockwise'

export interface SpeechOrder {
  readonly startSeat: SeatId
  readonly direction: SpeakingDirection
  /** 按发言先后排列的存活座位；顺时针按座位号递增，逆时针递减，绕回时跳过出局玩家。 */
  readonly order: readonly SeatId[]
}

export type GamePhase = 'reveal' | 'speech' | 'voting' | 'voteResult' | 'result'

/** 所有阶段共享的牌局信息。秘密只保存在这里，由 getPlayerView 按座位裁剪。 */
export interface GameStateBase {
  readonly playerCount: number
  readonly roles: RoleRegistry
  readonly sideAwardRules: readonly SideAwardRule[]
  readonly wordPairId: string
  readonly civilianWord: string
  readonly undercoverWord: string
  readonly players: readonly PlayerState[]
  /** 当前发言/投票轮次；发牌阶段为 0。 */
  readonly round: number
  readonly history: readonly VoteRecord[]
}

/** 发牌阶段：所有玩家确认词语后进入第一轮发言。 */
export interface RevealState extends GameStateBase {
  readonly phase: 'reveal'
}

/** 发言阶段：页面展示发言顺序，等待指定玩家点击开始投票。 */
export interface SpeechState extends GameStateBase {
  readonly phase: 'speech'
  readonly speech: SpeechOrder
}

/** 投票阶段：存活玩家各自秘密提交一票，全部提交后自动结算本轮。 */
export interface VotingState extends GameStateBase {
  readonly phase: 'voting'
  readonly ballots: readonly Ballot[]
}

/** 投票结果阶段：公布得票、投票明细、出局者身份以及是否已经分出胜负。 */
export interface VoteResultState extends GameStateBase {
  readonly phase: 'voteResult'
  readonly roundResult: VoteRecord
  readonly outcome: GameOutcome | null
}

/** 结算阶段：公开全部身份、两个词语、附加胜利和逐轮投票记录。 */
export interface ResultState extends GameStateBase {
  readonly phase: 'result'
  readonly outcome: GameOutcome
}

export type GameState =
  | RevealState
  | SpeechState
  | VotingState
  | VoteResultState
  | ResultState

export function isValidSeat(value: number, playerCount: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= playerCount
}

export function playerAt(players: readonly PlayerState[], seat: SeatId): PlayerState {
  const player = players.find((candidate) => candidate.seat === seat)
  if (!player) {
    throw new Error(`找不到 ${seat} 号玩家`)
  }
  return player
}

/** 存活座位，按座位号升序。 */
export function aliveSeats(players: readonly PlayerState[]): SeatId[] {
  return players
    .filter((player) => player.alive)
    .map((player) => player.seat)
    .sort((a, b) => a - b)
}
