import { GameRuleError } from './errors.ts'
import type { GameOutcome, SideAward } from './outcome.ts'
import type { Camp, RoleId, RoleRegistry } from './roles.ts'
import {
  aliveSeats,
  isValidSeat,
  playerAt,
  type GameState,
  type SeatId,
  type SpeechOrder,
  type VoteRecord,
} from './state.ts'
import { getStarterSeat } from './engine.ts'
import { getVoteCandidates } from './voting.ts'

/** 玩家自己的卡片：平民和卧底都只有 kind + words，不含身份名；白板（无词角色）是 empty。 */
export type PlayerCard =
  | { readonly kind: 'words'; readonly words: readonly string[] }
  | { readonly kind: 'empty' }

export interface PublicSeat {
  readonly seat: SeatId
  readonly alive: boolean
  readonly confirmed: boolean
}

export interface YourView {
  readonly seat: SeatId
  readonly alive: boolean
  readonly confirmed: boolean
  readonly card: PlayerCard
}

interface PlayerViewBase {
  readonly phase: string
  readonly playerCount: number
  readonly round: number
  readonly you: YourView
  /** 所有座位的公开信息：不含角色、阵营、词语。 */
  readonly seats: readonly PublicSeat[]
}

export interface RevealView extends PlayerViewBase {
  readonly phase: 'reveal'
  /** 已确认词语的人数。 */
  readonly confirmedCount: number
}

export interface SpeechView extends PlayerViewBase {
  readonly phase: 'speech'
  readonly speech: SpeechOrder
  /** 本轮负责点击“开始投票”的座位。 */
  readonly starterSeat: SeatId
  /** 当前查看者是否就是本轮的开始投票负责人（已出局玩家为 false）。 */
  readonly canBeginVoting: boolean
}

export interface VotingView extends PlayerViewBase {
  readonly phase: 'voting'
  /** 当前查看者可以投给的座位；已出局玩家为空数组。 */
  readonly candidates: readonly SeatId[]
  readonly hasVoted: boolean
  /** 已提交的票数；只暴露数量，不暴露任何人投给了谁。 */
  readonly ballotsCast: number
  readonly voterCount: number
}

/** 公开的投票记录：在原始记录上补充出局者的角色名，不包含其词语。 */
export type PublicVoteRecord = VoteRecord & {
  readonly outRoleName: string | null
}

export interface VoteResultView extends PlayerViewBase {
  readonly phase: 'voteResult'
  readonly result: PublicVoteRecord
  /** 已经分出胜负时给出结果；游戏继续时为 null。 */
  readonly outcome: GameOutcome | null
  /** 本轮负责点击“继续 / 查看结算”的座位：存活玩家里编号最小的。 */
  readonly starterSeat: SeatId
  /** 当前查看者是否负责点击继续（已出局玩家为 false）。 */
  readonly canContinue: boolean
}

export interface RevealedPlayer {
  readonly seat: SeatId
  readonly alive: boolean
  readonly roleId: RoleId
  readonly roleName: string
  readonly camp: Camp
  readonly words: readonly string[]
  readonly won: boolean
}

export interface YourResult {
  readonly won: boolean
  readonly factionWon: boolean
  /** 当前查看者通过附加胜利规则获得的胜利（例如白板存活）。 */
  readonly sideAwards: readonly SideAward[]
}

export interface ResultView extends PlayerViewBase {
  readonly phase: 'result'
  readonly outcome: GameOutcome
  readonly civilianWord: string
  readonly undercoverWord: string
  readonly wordPairId: string
  readonly revealedPlayers: readonly RevealedPlayer[]
  readonly history: readonly PublicVoteRecord[]
  readonly yourResult: YourResult
}

/**
 * 单个玩家能看到的全部内容，按阶段裁剪：
 * - 任何阶段都不包含其他玩家的角色、阵营、词语或未公开的选票；
 * - 自己的卡片对平民和卧底结构完全一致，卧底无法从视图判断自己是不是卧底；
 * - 投票阶段只有自己的候选人名单和已投票人数；
 * - 投票结果阶段才公布本轮得票、每张票的归属和出局者身份（不含出局者词语），
 *   并告知由谁点击“继续 / 查看结算”；
 * - 结算阶段才公开全员身份、两个词语和逐轮投票记录。
 */
export type PlayerView =
  | RevealView
  | SpeechView
  | VotingView
  | VoteResultView
  | ResultView

function roleOf(roles: RoleRegistry, roleId: RoleId) {
  const role = roles[roleId]
  if (!role) {
    throw new Error(`未知角色：${roleId}`)
  }
  return role
}

function publicVoteRecord(record: VoteRecord, roles: RoleRegistry): PublicVoteRecord {
  const outRole = record.outRoleId === null ? null : roleOf(roles, record.outRoleId)
  return {
    round: record.round,
    voterCount: record.voterCount,
    ballots: record.ballots.map((ballot) => ({
      voter: ballot.voter,
      target: ballot.target,
    })),
    tally: record.tally.map((entry) => ({ seat: entry.seat, votes: entry.votes })),
    topSeats: [...record.topSeats],
    outSeat: record.outSeat,
    outRoleId: record.outRoleId,
    outRoleName: outRole ? outRole.name : null,
    tie: record.tie,
  }
}

export function getPlayerView(state: GameState, viewerSeat: number): PlayerView {
  if (!isValidSeat(viewerSeat, state.playerCount)) {
    throw new GameRuleError('INVALID_SEAT', `没有 ${viewerSeat} 号玩家`)
  }
  const viewer = playerAt(state.players, viewerSeat)
  const card: PlayerCard =
    viewer.words.length === 0
      ? { kind: 'empty' }
      : { kind: 'words', words: [...viewer.words] }

  const base = {
    playerCount: state.playerCount,
    round: state.round,
    you: {
      seat: viewer.seat,
      alive: viewer.alive,
      confirmed: viewer.confirmed,
      card,
    },
    seats: state.players.map((player) => ({
      seat: player.seat,
      alive: player.alive,
      confirmed: player.confirmed,
    })),
  }

  switch (state.phase) {
    case 'reveal': {
      const view: RevealView = {
        ...base,
        phase: 'reveal',
        confirmedCount: state.players.filter((player) => player.confirmed).length,
      }
      return view
    }

    case 'speech': {
      const starterSeat = getStarterSeat(state)
      const view: SpeechView = {
        ...base,
        phase: 'speech',
        speech: {
          startSeat: state.speech.startSeat,
          direction: state.speech.direction,
          order: [...state.speech.order],
        },
        starterSeat,
        canBeginVoting: viewer.alive && viewer.seat === starterSeat,
      }
      return view
    }

    case 'voting': {
      const view: VotingView = {
        ...base,
        phase: 'voting',
        candidates: getVoteCandidates(state.players, viewer.seat),
        hasVoted: state.ballots.some((ballot) => ballot.voter === viewer.seat),
        ballotsCast: state.ballots.length,
        voterCount: aliveSeats(state.players).length,
      }
      return view
    }

    case 'voteResult': {
      const starterSeat = getStarterSeat(state)
      const view: VoteResultView = {
        ...base,
        phase: 'voteResult',
        result: publicVoteRecord(state.roundResult, state.roles),
        outcome: state.outcome,
        starterSeat,
        canContinue: viewer.alive && viewer.seat === starterSeat,
      }
      return view
    }

    case 'result': {
      const { outcome } = state
      const viewerRole = roleOf(state.roles, viewer.roleId)
      const factionWon = viewerRole.camp === outcome.camp
      const sideAwards = outcome.sideAwards.filter((award) =>
        award.winners.includes(viewer.seat),
      )
      const view: ResultView = {
        ...base,
        phase: 'result',
        outcome,
        civilianWord: state.civilianWord,
        undercoverWord: state.undercoverWord,
        wordPairId: state.wordPairId,
        revealedPlayers: state.players
          .slice()
          .sort((a, b) => a.seat - b.seat)
          .map((player) => {
            const role = roleOf(state.roles, player.roleId)
            return {
              seat: player.seat,
              alive: player.alive,
              roleId: player.roleId,
              roleName: role.name,
              camp: role.camp,
              words: [...player.words],
              won: outcome.winners.includes(player.seat),
            }
          }),
        history: state.history.map((record) => publicVoteRecord(record, state.roles)),
        yourResult: {
          won: factionWon || sideAwards.length > 0,
          factionWon,
          sideAwards,
        },
      }
      return view
    }
  }
}
