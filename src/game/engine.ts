import { GameRuleError } from './errors.ts'
import {
  DEFAULT_SIDE_AWARD_RULES,
  evaluateOutcome,
} from './outcome.ts'
import type { Rng } from './random.ts'
import { assertPlayerCount, buildRoleRegistry } from './roles.ts'
import {
  dealPlayers,
  resolveRoleComposition,
  type GameOptions,
} from './setup.ts'
import { buildSpeechOrder, getVotingStarter } from './speech.ts'
import {
  aliveSeats,
  isValidSeat,
  playerAt,
  type GamePhase,
  type GameState,
  type GameStateBase,
  type RevealState,
  type ResultState,
  type SeatId,
  type SpeechState,
  type VotingState,
  type VoteResultState,
} from './state.ts'
import { resolveVoteRound } from './voting.ts'
import { pickWordPair, WORD_PAIRS } from './wordPairs.ts'

const PHASE_LABELS: Record<GamePhase, string> = {
  reveal: '查看词语',
  speech: '发言',
  voting: '投票',
  voteResult: '投票结果',
  result: '结算',
}

function assertPhase<K extends GamePhase>(
  state: GameState,
  expected: K,
  action: string,
): asserts state is Extract<GameState, { phase: K }> {
  if (state.phase !== expected) {
    throw new GameRuleError(
      'WRONG_PHASE',
      `「${action}」只能在「${PHASE_LABELS[expected]}」阶段进行；当前处于「${PHASE_LABELS[state.phase]}」阶段`,
    )
  }
}

function assertSeat(state: Pick<GameStateBase, 'playerCount'>, seat: number): void {
  if (!isValidSeat(seat, state.playerCount)) {
    throw new GameRuleError('INVALID_SEAT', `没有 ${seat} 号玩家`)
  }
}

/** 只取出所有阶段共享的字段，构造下一阶段状态时不会带入上一个阶段专用的数据。 */
function baseOf(state: GameState): GameStateBase {
  return {
    playerCount: state.playerCount,
    roles: state.roles,
    sideAwardRules: state.sideAwardRules,
    wordPairId: state.wordPairId,
    civilianWord: state.civilianWord,
    undercoverWord: state.undercoverWord,
    players: state.players,
    round: state.round,
    history: state.history,
  }
}

/**
 * 开始新的一局并发牌：选词对、定角色、发词语，进入“查看词语”阶段。
 * 每个玩家只在自己的私有视图里看到自己的词语；完整真相只保存在返回的状态里。
 */
export function createGame(rng: Rng, options: GameOptions): RevealState {
  assertPlayerCount(options.playerCount)
  const roles = buildRoleRegistry(options.roles)
  const composition = resolveRoleComposition(options.playerCount, options, roles)
  const wordPairs = options.wordPairs ?? WORD_PAIRS
  const selected = pickWordPair(wordPairs, rng, options.excludeWordPairIds ?? [])
  const players = dealPlayers(
    options.playerCount,
    composition,
    roles,
    selected.civilianWord,
    selected.undercoverWord,
    rng,
  )

  return {
    phase: 'reveal',
    playerCount: options.playerCount,
    roles,
    sideAwardRules: [...(options.sideAwardRules ?? DEFAULT_SIDE_AWARD_RULES)],
    wordPairId: selected.pair.id,
    civilianWord: selected.civilianWord,
    undercoverWord: selected.undercoverWord,
    players,
    round: 0,
    history: [],
  }
}

/**
 * 一名玩家确认自己已经看过词语。
 * 所有玩家都确认后自动进入第一轮发言，并随机决定发言起点与方向。
 */
export function confirmWord(state: GameState, seat: number, rng: Rng): GameState {
  assertPhase(state, 'reveal', '确认词语')
  assertSeat(state, seat)
  const player = playerAt(state.players, seat)
  if (player.confirmed) {
    throw new GameRuleError('ALREADY_CONFIRMED', `${seat} 号玩家已经确认过词语`)
  }

  const players = state.players.map((candidate) =>
    candidate.seat === seat ? { ...candidate, confirmed: true } : candidate,
  )
  if (players.every((candidate) => candidate.confirmed)) {
    const speech: SpeechState = {
      ...baseOf(state),
      phase: 'speech',
      players,
      round: 1,
      speech: buildSpeechOrder(aliveSeats(players), rng),
    }
    return speech
  }
  return { ...state, players }
}

/**
 * 发言结束，进入投票阶段。
 * 只有“开始投票负责人”可以发起：1 号存活时是 1 号，否则是存活玩家里编号最小的人。
 */
export function beginVoting(state: GameState, seat: number): VotingState {
  assertPhase(state, 'speech', '开始投票')
  assertSeat(state, seat)
  const starter = getVotingStarter(aliveSeats(state.players))
  if (seat !== starter) {
    throw new GameRuleError(
      'NOT_VOTING_STARTER',
      `现在应由 ${starter} 号玩家开始投票，${seat} 号玩家不能发起`,
    )
  }
  return {
    ...baseOf(state),
    phase: 'voting',
    ballots: [],
  }
}

/**
 * 提交一票。不能投自己、不能投已出局玩家、不能改票。
 * 所有存活玩家都投票后自动计票：最高票唯一则出局，平票则无人出局；
 * 随后进入“投票结果”阶段，并在这一轮有人出局后判定一次胜负。
 */
export function castVote(state: GameState, voter: number, target: number): GameState {
  assertPhase(state, 'voting', '投票')
  assertSeat(state, voter)
  const voterPlayer = playerAt(state.players, voter)
  if (!voterPlayer.alive) {
    throw new GameRuleError('SEAT_ELIMINATED', `${voter} 号玩家已出局，不能投票`)
  }
  if (state.ballots.some((ballot) => ballot.voter === voter)) {
    throw new GameRuleError('ALREADY_VOTED', `${voter} 号玩家已经投过票，不能改票`)
  }
  if (!isValidSeat(target, state.playerCount)) {
    throw new GameRuleError('INVALID_VOTE_TARGET', `不能投给不存在的 ${target} 号玩家`)
  }
  const targetPlayer = playerAt(state.players, target)
  if (!targetPlayer.alive) {
    throw new GameRuleError('INVALID_VOTE_TARGET', `${target} 号玩家已出局，不能投给他`)
  }
  if (target === voter) {
    throw new GameRuleError('SELF_VOTE', `${voter} 号玩家不能投给自己`)
  }

  const ballots = [...state.ballots, { voter, target }]
  const voterSeats = aliveSeats(state.players)
  const allVoted = voterSeats.every((candidate) =>
    ballots.some((ballot) => ballot.voter === candidate),
  )

  if (!allVoted) {
    return {
      ...baseOf(state),
      phase: 'voting',
      ballots,
    }
  }

  const resolved = resolveVoteRound(state.round, state.players, ballots)
  const history = [...state.history, resolved.record]
  const outcome = evaluateOutcome(
    {
      players: resolved.players,
      roles: state.roles,
      round: state.round,
      history,
    },
    state.sideAwardRules,
  )
  const voteResult: VoteResultState = {
    ...baseOf(state),
    phase: 'voteResult',
    players: resolved.players,
    history,
    roundResult: resolved.record,
    outcome,
  }
  return voteResult
}

/**
 * 投票结果公布后继续：
 * - 已分出胜负 → 进入结算；
 * - 否则 → 轮次加一，重新随机发言起点与方向，进入下一轮发言。
 * 平票时无人出局，同样回到下一轮发言。
 *
 * 以后的“投票后击杀”“白板猜词”会在这一入口与结算之间插入新阶段，
 * 并复用投票的“进度公开、选择保密、全部提交后统一结算”模式。
 */
export function continueAfterVote(state: GameState, rng: Rng): GameState {
  assertPhase(state, 'voteResult', '继续')
  if (state.outcome !== null) {
    const result: ResultState = {
      ...baseOf(state),
      phase: 'result',
      outcome: state.outcome,
    }
    return result
  }
  const speech: SpeechState = {
    ...baseOf(state),
    phase: 'speech',
    round: state.round + 1,
    speech: buildSpeechOrder(aliveSeats(state.players), rng),
  }
  return speech
}

/** 当前轮负责点击“开始投票”的座位：1 号存活时是 1 号，否则是存活玩家里编号最小的人。 */
export function getStarterSeat(state: Pick<GameStateBase, 'players'>): SeatId {
  return getVotingStarter(aliveSeats(state.players))
}
