import type { Camp, RoleRegistry } from './roles.ts'
import type { PlayerState, SeatId, VoteRecord } from './state.ts'

export interface OutcomeContext {
  readonly players: readonly PlayerState[]
  readonly roles: RoleRegistry
  readonly round: number
  readonly history: readonly VoteRecord[]
}

/**
 * 附加胜利规则：与阵营胜负分开计算，返回满足条件的座位。
 * 白板“存活到终局”就是其中一条；以后白板改成“猜中平民词才胜”，
 * 只需要替换或追加一条规则，不必改动主流程。
 */
export interface SideAwardRule {
  readonly id: string
  readonly label: string
  evaluate(context: OutcomeContext): readonly SeatId[]
}

export interface SideAward {
  readonly id: string
  readonly label: string
  readonly winners: readonly SeatId[]
}

export type FactionWinner = 'good' | 'undercover'

export type FactionWinReason =
  | 'all-undercovers-out'
  | 'undercovers-reached-parity'

export interface FactionResolution {
  readonly camp: FactionWinner
  readonly reason: FactionWinReason
}

export interface GameOutcome extends FactionResolution {
  /** 已产生的附加胜利，只包含至少有一名获胜者的规则。 */
  readonly sideAwards: readonly SideAward[]
  /** 本局所有获胜座位：获胜阵营全员 + 附加胜利获得者（去重、按座位排序）。 */
  readonly winners: readonly SeatId[]
}

function campOf(roles: RoleRegistry, roleId: string): Camp {
  const role = roles[roleId]
  if (!role) {
    throw new Error(`未知角色：${roleId}`)
  }
  return role.camp
}

/** 只统计存活玩家：卧底阵营人数，以及其余所有存活玩家（好人 + 中立）。 */
export function countSurvivingCamps(
  players: readonly PlayerState[],
  roles: RoleRegistry,
): { readonly undercover: number; readonly others: number } {
  let undercover = 0
  let others = 0
  for (const player of players) {
    if (!player.alive) continue
    if (campOf(roles, player.roleId) === 'undercover') {
      undercover += 1
    } else {
      others += 1
    }
  }
  return { undercover, others }
}

/**
 * 阵营胜负判定：
 * 1. 存活卧底为 0 → 好人阵营胜利；
 * 2. 存活卧底数 ≥ 其余存活玩家数（平民 + 白板）→ 卧底阵营胜利；
 * 3. 否则尚未分出胜负。
 */
export function resolveFaction(
  players: readonly PlayerState[],
  roles: RoleRegistry,
): FactionResolution | null {
  const { undercover, others } = countSurvivingCamps(players, roles)
  if (undercover === 0) {
    return { camp: 'good', reason: 'all-undercovers-out' }
  }
  if (undercover >= others) {
    return { camp: 'undercover', reason: 'undercovers-reached-parity' }
  }
  return null
}

/**
 * 计算完整结算：先确定阵营胜负，再运行附加胜利规则，最后合并获胜座位。
 * 尚未分出阵营胜负时返回 null。
 */
export function evaluateOutcome(
  context: OutcomeContext,
  sideAwardRules: readonly SideAwardRule[],
): GameOutcome | null {
  const faction = resolveFaction(context.players, context.roles)
  if (!faction) return null

  const validSeats = new Set(context.players.map((player) => player.seat))
  const factionWinners = context.players
    .filter((player) => campOf(context.roles, player.roleId) === faction.camp)
    .map((player) => player.seat)

  const sideAwards: SideAward[] = []
  for (const rule of sideAwardRules) {
    const winners = [
      ...new Set(
        rule
          .evaluate(context)
          .filter((seat) => validSeats.has(seat)),
      ),
    ].sort((a, b) => a - b)
    if (winners.length > 0) {
      sideAwards.push({ id: rule.id, label: rule.label, winners })
    }
  }

  const winners = [
    ...new Set([...factionWinners, ...sideAwards.flatMap((award) => award.winners)]),
  ].sort((a, b) => a - b)

  return { ...faction, sideAwards, winners }
}

/** 白板的默认附加胜利规则：存活到游戏结束。 */
export const BLANK_SURVIVAL_RULE: SideAwardRule = {
  id: 'blank-survival',
  label: '白板存活到终局',
  evaluate: ({ players }) =>
    players
      .filter((player) => player.alive && player.roleId === 'blank')
      .map((player) => player.seat),
}

export const DEFAULT_SIDE_AWARD_RULES: readonly SideAwardRule[] = [
  BLANK_SURVIVAL_RULE,
]
