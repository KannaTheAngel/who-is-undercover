export type GameRuleErrorCode =
  | 'INVALID_PLAYER_COUNT'
  | 'INVALID_ROLE_COMPOSITION'
  | 'INVALID_ROLE_DEFINITION'
  | 'INVALID_WORD_PAIRS'
  | 'INVALID_SEAT'
  | 'WRONG_PHASE'
  | 'ALREADY_CONFIRMED'
  | 'NOT_VOTING_STARTER'
  | 'SEAT_ELIMINATED'
  | 'INVALID_VOTE_TARGET'
  | 'SELF_VOTE'
  | 'ALREADY_VOTED'

/** 引擎只在操作符合规则时推进状态，其余情况抛出带错误码的规则错误。 */
export class GameRuleError extends Error {
  readonly code: GameRuleErrorCode

  constructor(code: GameRuleErrorCode, message: string) {
    super(message)
    this.name = 'GameRuleError'
    this.code = code
  }
}
