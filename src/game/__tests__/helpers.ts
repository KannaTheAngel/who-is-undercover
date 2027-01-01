import assert from 'node:assert/strict'
import {
  GameRuleError,
  aliveSeats,
  beginVoting,
  castVote,
  confirmWord,
  continueAfterVote,
  createGame,
  createSeededRng,
  getStarterSeat,
  type GameOptions,
  type GameRuleErrorCode,
  type GameState,
  type RevealState,
  type Rng,
  type VotingState,
} from '../index.ts'

export function seeded(seed = 1): Rng {
  return createSeededRng(seed)
}

export function createTestGame(
  overrides: Partial<GameOptions> = {},
  seed = 1,
): RevealState {
  return createGame(seeded(seed), { playerCount: 5, ...overrides })
}

/** 依次让所有玩家确认词语；最后一个确认后自动进入第一轮发言。 */
export function confirmAll(state: GameState, rng: Rng = seeded(99)): GameState {
  if (state.phase !== 'reveal') {
    throw new Error(`confirmAll 需要 reveal 阶段，当前是 ${state.phase}`)
  }
  let current: GameState = state
  for (const player of state.players) {
    current = confirmWord(current, player.seat, rng)
  }
  return current
}

/** 从 reveal 或 speech 阶段进入投票阶段，由规则允许的负责人发起。 */
export function playToVoting(state: GameState, rng: Rng = seeded(99)): VotingState {
  const confirmed = state.phase === 'reveal' ? confirmAll(state, rng) : state
  if (confirmed.phase !== 'speech') {
    throw new Error(`playToVoting 需要 reveal 或 speech 阶段，当前是 ${confirmed.phase}`)
  }
  return beginVoting(confirmed, getStarterSeat(confirmed))
}

export function castBallots(
  state: GameState,
  ballots: ReadonlyArray<readonly [number, number]>,
): GameState {
  let current = state
  for (const [voter, target] of ballots) {
    current = castVote(current, voter, target)
  }
  return current
}

/** 投票阶段里让所有存活玩家把票投给 targetSeat（targetSeat 自己投给另一个存活玩家）。 */
export function voteOut(state: GameState, targetSeat: number): GameState {
  if (state.phase !== 'voting') {
    throw new Error(`voteOut 需要 voting 阶段，当前是 ${state.phase}`)
  }
  const alive = aliveSeats(state.players)
  const fallback = alive.find((seat) => seat !== targetSeat)
  if (fallback === undefined) {
    throw new Error('没有其他存活玩家可以作为票目标')
  }
  let current: GameState = state
  for (const voter of alive) {
    current = castVote(current, voter, voter === targetSeat ? fallback : targetSeat)
  }
  return current
}

export function aliveSeatsWithRole(state: GameState, roleId: string): number[] {
  return state.players
    .filter((player) => player.alive && player.roleId === roleId)
    .map((player) => player.seat)
    .sort((a, b) => a - b)
}

export function seatsWithRole(state: GameState, roleId: string): number[] {
  return state.players
    .filter((player) => player.roleId === roleId)
    .map((player) => player.seat)
    .sort((a, b) => a - b)
}

export function expectRuleError(code: GameRuleErrorCode, action: () => unknown): void {
  assert.throws(action, (error: unknown) => {
    assert.ok(error instanceof GameRuleError, `应抛出 GameRuleError，实际是 ${String(error)}`)
    assert.equal(error.code, code, `错误码应为 ${code}，实际是 ${error.code}`)
    return true
  })
}

/** 递归冻结对象与数组，用来确认引擎不会修改传入的状态。 */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

export { continueAfterVote }
