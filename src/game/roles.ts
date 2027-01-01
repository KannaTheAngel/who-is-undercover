import { GameRuleError } from './errors.ts'

export type BaseRoleId = 'civilian' | 'undercover' | 'blank'

/** 角色 ID 保持开放，后续扩展角色（如天使）不需要改动基础类型。 */
export type RoleId = string

/** 阵营：好人、卧底、中立。 */
export type Camp = 'good' | 'undercover' | 'neutral'

/**
 * 角色能看到的词语：
 * - civilian：平民词；
 * - undercover：卧底词；
 * - both：两个词都看到，但不标注哪一个是卧底词（例如以后的天使）；
 * - none：没有词语（例如白板）。
 */
export type WordAccess = 'civilian' | 'undercover' | 'both' | 'none'

export interface RoleDefinition {
  readonly id: RoleId
  readonly name: string
  readonly camp: Camp
  readonly wordAccess: WordAccess
  readonly description: string
}

export type RoleRegistry = Readonly<Record<RoleId, RoleDefinition>>

export const DEFAULT_ROLES: RoleRegistry = {
  civilian: {
    id: 'civilian',
    name: '平民',
    camp: 'good',
    wordAccess: 'civilian',
    description: '拿到平民词，找出混在其中的卧底。',
  },
  undercover: {
    id: 'undercover',
    name: '卧底',
    camp: 'undercover',
    wordAccess: 'undercover',
    description: '拿到与平民相关但不同的词，隐藏到最后。',
  },
  blank: {
    id: 'blank',
    name: '白板',
    camp: 'neutral',
    wordAccess: 'none',
    description: '没有词语，存活到游戏结束即胜利。',
  },
}

export const MIN_PLAYERS = 3
export const MAX_PLAYERS = 12
export const BLANK_FROM_PLAYERS = 5

export interface BaseRoleCounts {
  readonly civilian: number
  readonly undercover: number
  readonly blank: number
}

/**
 * 首版人数与角色配置：
 * - 卧底数 = floor(人数 / 3)；
 * - 5 人及以上默认 1 个白板，可在设置里关闭；3–4 人没有白板；
 * - 其余为平民。
 */
export function getBaseRoleCounts(
  playerCount: number,
  options: { readonly blankEnabled?: boolean } = {},
): BaseRoleCounts {
  assertPlayerCount(playerCount)
  const undercover = Math.floor(playerCount / 3)
  const blank =
    playerCount >= BLANK_FROM_PLAYERS && (options.blankEnabled ?? true) ? 1 : 0
  return {
    civilian: playerCount - undercover - blank,
    undercover,
    blank,
  }
}

export function assertPlayerCount(playerCount: number): void {
  if (
    !Number.isInteger(playerCount) ||
    playerCount < MIN_PLAYERS ||
    playerCount > MAX_PLAYERS
  ) {
    throw new GameRuleError(
      'INVALID_PLAYER_COUNT',
      `玩家人数必须是 ${MIN_PLAYERS}–${MAX_PLAYERS} 的整数，收到的是 ${playerCount}`,
    )
  }
}

const VALID_CAMPS: readonly Camp[] = ['good', 'undercover', 'neutral']
const VALID_WORD_ACCESS: readonly WordAccess[] = [
  'civilian',
  'undercover',
  'both',
  'none',
]

/**
 * 合并默认角色与自定义角色，并校验角色定义。
 * 新增角色只需要在角色表里登记，发牌、视图和胜负判定会按角色定义自动处理。
 */
export function buildRoleRegistry(
  customRoles: Readonly<Record<RoleId, RoleDefinition>> = {},
): RoleRegistry {
  const merged: Record<RoleId, RoleDefinition> = { ...DEFAULT_ROLES }
  for (const [key, definition] of Object.entries(customRoles)) {
    if (!key.trim()) {
      throw new GameRuleError('INVALID_ROLE_DEFINITION', '角色 ID 不能为空')
    }
    if (definition.id !== key) {
      throw new GameRuleError(
        'INVALID_ROLE_DEFINITION',
        `角色 ${key} 的 id 应与键名一致，实际是 ${definition.id}`,
      )
    }
    if (!definition.name.trim()) {
      throw new GameRuleError('INVALID_ROLE_DEFINITION', `角色 ${key} 缺少名称`)
    }
    if (!VALID_CAMPS.includes(definition.camp)) {
      throw new GameRuleError(
        'INVALID_ROLE_DEFINITION',
        `角色 ${key} 的阵营 ${String(definition.camp)} 无效`,
      )
    }
    if (!VALID_WORD_ACCESS.includes(definition.wordAccess)) {
      throw new GameRuleError(
        'INVALID_ROLE_DEFINITION',
        `角色 ${key} 的词语可见性 ${String(definition.wordAccess)} 无效`,
      )
    }
    merged[key] = definition
  }
  return merged
}
