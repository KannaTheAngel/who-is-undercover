import { GameRuleError } from './errors.ts'
import type { SideAwardRule } from './outcome.ts'
import { shuffle, type Rng } from './random.ts'
import {
  assertPlayerCount,
  getBaseRoleCounts,
  type RoleDefinition,
  type RoleId,
  type RoleRegistry,
  type WordAccess,
} from './roles.ts'
import type { PlayerState } from './state.ts'
import type { WordPair } from './wordPairs.ts'

/** 角色配置项：某个角色有几个。自定义角色组合用它来指定，例如 [{ roleId: 'civilian', count: 3 }, ...]。 */
export interface RoleCount {
  readonly roleId: RoleId
  readonly count: number
}

export interface GameOptions {
  readonly playerCount: number
  /** 5 人及以上是否加入 1 个白板，默认开启；传入自定义 roleComposition 时忽略此项。 */
  readonly blankEnabled?: boolean
  /** 追加或覆盖角色定义；默认角色始终可用。 */
  readonly roles?: Readonly<Record<RoleId, RoleDefinition>>
  /** 显式指定角色组成（用于扩展角色），总数必须等于 playerCount。 */
  readonly roleComposition?: readonly RoleCount[]
  /** 自定义词库，默认使用 WORD_PAIRS。 */
  readonly wordPairs?: readonly WordPair[]
  /** 本局不想再抽到的词对 ID（例如上一局用过的），排除后没有可选时会退回完整词库。 */
  readonly excludeWordPairIds?: readonly string[]
  /** 替换默认的附加胜利规则（默认只有“白板存活到终局”）。 */
  readonly sideAwardRules?: readonly SideAwardRule[]
}

/**
 * 计算并校验本局的角色组成。
 * - 没有传 roleComposition 时按人数表生成：卧底 = floor(人数 / 3)，5 人及以上默认 1 个白板；
 * - 传了 roleComposition 时按自定义组合校验；
 * - 两种情况都要求角色存在、总数等于玩家人数，且开局时尚未满足任何阵营胜负条件。
 */
export function resolveRoleComposition(
  playerCount: number,
  options: Pick<GameOptions, 'blankEnabled' | 'roleComposition'>,
  roles: RoleRegistry,
): RoleCount[] {
  assertPlayerCount(playerCount)

  let composition: RoleCount[]
  if (options.roleComposition !== undefined) {
    composition = options.roleComposition.map((entry) => ({
      roleId: entry.roleId,
      count: entry.count,
    }))
  } else {
    const counts = getBaseRoleCounts(playerCount, { blankEnabled: options.blankEnabled })
    composition = [
      { roleId: 'civilian', count: counts.civilian },
      { roleId: 'undercover', count: counts.undercover },
      { roleId: 'blank', count: counts.blank },
    ].filter((entry) => entry.count > 0)
  }

  const seen = new Set<RoleId>()
  let total = 0
  let undercoverCount = 0
  for (const entry of composition) {
    if (seen.has(entry.roleId)) {
      throw new GameRuleError('INVALID_ROLE_COMPOSITION', `角色 ${entry.roleId} 重复出现`)
    }
    seen.add(entry.roleId)
    if (!Number.isInteger(entry.count) || entry.count <= 0) {
      throw new GameRuleError(
        'INVALID_ROLE_COMPOSITION',
        `角色 ${entry.roleId} 的数量必须是正整数，实际是 ${entry.count}`,
      )
    }
    const role = roles[entry.roleId]
    if (!role) {
      throw new GameRuleError('INVALID_ROLE_COMPOSITION', `未知角色：${entry.roleId}`)
    }
    total += entry.count
    if (role.camp === 'undercover') {
      undercoverCount += entry.count
    }
  }

  if (total !== playerCount) {
    throw new GameRuleError(
      'INVALID_ROLE_COMPOSITION',
      `角色总数 ${total} 与玩家人数 ${playerCount} 不一致`,
    )
  }
  if (undercoverCount === 0) {
    throw new GameRuleError('INVALID_ROLE_COMPOSITION', '至少需要一名卧底阵营角色')
  }
  if (undercoverCount >= playerCount - undercoverCount) {
    throw new GameRuleError(
      'INVALID_ROLE_COMPOSITION',
      '开局时卧底人数必须少于其他玩家',
    )
  }
  return composition
}

/** 按角色的词语可见性生成该玩家自己的词语列表；“both” 的两词顺序随机，避免暗示哪一个是卧底词。 */
export function getWordsForRole(
  wordAccess: WordAccess,
  civilianWord: string,
  undercoverWord: string,
  rng: Rng,
): string[] {
  switch (wordAccess) {
    case 'civilian':
      return [civilianWord]
    case 'undercover':
      return [undercoverWord]
    case 'both':
      return shuffle([civilianWord, undercoverWord], rng)
    case 'none':
      return []
  }
}

/** 把角色名额洗牌后按座位号依次发给玩家，玩家只是持牌座位。 */
export function dealPlayers(
  playerCount: number,
  composition: readonly RoleCount[],
  roles: RoleRegistry,
  civilianWord: string,
  undercoverWord: string,
  rng: Rng,
): PlayerState[] {
  const slots: RoleId[] = []
  for (const entry of composition) {
    for (let index = 0; index < entry.count; index += 1) {
      slots.push(entry.roleId)
    }
  }
  if (slots.length !== playerCount) {
    throw new Error(`角色名额 ${slots.length} 个，与玩家人数 ${playerCount} 不一致`)
  }

  const shuffled = shuffle(slots, rng)
  return shuffled.map((roleId, index) => {
    const role = roles[roleId]
    if (!role) {
      throw new Error(`未知角色：${roleId}`)
    }
    return {
      seat: index + 1,
      roleId,
      alive: true,
      confirmed: false,
      words: getWordsForRole(role.wordAccess, civilianWord, undercoverWord, rng),
    }
  })
}
