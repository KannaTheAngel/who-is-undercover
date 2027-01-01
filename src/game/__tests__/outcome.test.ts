import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BLANK_SURVIVAL_RULE,
  DEFAULT_ROLES,
  DEFAULT_SIDE_AWARD_RULES,
  evaluateOutcome,
  resolveFaction,
  type OutcomeContext,
  type PlayerState,
  type SideAwardRule,
  type VoteRecord,
} from '../index.ts'

function player(seat: number, roleId: string, alive = true): PlayerState {
  return { seat, roleId, alive, confirmed: true, words: [] }
}

function context(players: readonly PlayerState[]): OutcomeContext {
  return { players, roles: DEFAULT_ROLES, round: 1, history: [] }
}

test('阵营判定：卧底全部出局 → 好人胜', () => {
  const players = [
    player(1, 'undercover', false),
    player(2, 'civilian'),
    player(3, 'civilian'),
    player(4, 'blank'),
  ]
  assert.deepEqual(resolveFaction(players, DEFAULT_ROLES), {
    camp: 'good',
    reason: 'all-undercovers-out',
  })
})

test('阵营判定：存活卧底 ≥ 其余存活玩家（含白板）→ 卧底胜', () => {
  // 1 卧底 + 1 白板存活：1 ≥ 1
  const withBlank = [
    player(1, 'undercover'),
    player(2, 'civilian', false),
    player(3, 'civilian', false),
    player(4, 'blank'),
  ]
  assert.deepEqual(resolveFaction(withBlank, DEFAULT_ROLES), {
    camp: 'undercover',
    reason: 'undercovers-reached-parity',
  })

  // 1 卧底 + 1 平民存活：1 ≥ 1
  const withCivilian = [
    player(1, 'undercover'),
    player(2, 'civilian'),
    player(3, 'civilian', false),
    player(4, 'blank', false),
  ]
  assert.deepEqual(resolveFaction(withCivilian, DEFAULT_ROLES), {
    camp: 'undercover',
    reason: 'undercovers-reached-parity',
  })
})

test('白板计入“其余存活玩家”：存活时不会让卧底提前达标', () => {
  // 6 人局：2 卧底 + 3 平民 + 1 白板
  const initial = [
    player(1, 'undercover'),
    player(2, 'undercover'),
    player(3, 'civilian'),
    player(4, 'civilian'),
    player(5, 'civilian'),
    player(6, 'blank'),
  ]
  assert.equal(resolveFaction(initial, DEFAULT_ROLES), null)

  // 只出局白板：2 卧底 vs 3 平民，还没达标
  const blankOut = initial.map((p) => (p.seat === 6 ? { ...p, alive: false } : p))
  assert.equal(resolveFaction(blankOut, DEFAULT_ROLES), null)

  // 白板出局后再出局一名平民：2 卧底 vs 2 平民，卧底胜
  const blankAndCivilianOut = blankOut.map((p) =>
    p.seat === 5 ? { ...p, alive: false } : p,
  )
  assert.deepEqual(resolveFaction(blankAndCivilianOut, DEFAULT_ROLES), {
    camp: 'undercover',
    reason: 'undercovers-reached-parity',
  })
})

test('未满足任何条件时没有阵营胜者', () => {
  const players = [
    player(1, 'undercover'),
    player(2, 'civilian'),
    player(3, 'civilian'),
    player(4, 'civilian'),
    player(5, 'blank'),
  ]
  assert.equal(resolveFaction(players, DEFAULT_ROLES), null)
  assert.equal(evaluateOutcome(context(players), DEFAULT_SIDE_AWARD_RULES), null)
})

test('好人胜且白板存活：好人阵营全员获胜，白板获得附加胜利', () => {
  const players = [
    player(1, 'undercover', false),
    player(2, 'civilian', false), // 已出局的好人仍然属于获胜阵营
    player(3, 'civilian'),
    player(4, 'blank'),
    player(5, 'civilian'),
  ]
  const outcome = evaluateOutcome(context(players), DEFAULT_SIDE_AWARD_RULES)
  assert.ok(outcome)
  assert.equal(outcome.camp, 'good')
  assert.equal(outcome.reason, 'all-undercovers-out')
  assert.deepEqual(outcome.sideAwards, [
    { id: 'blank-survival', label: '白板存活到终局', winners: [4] },
  ])
  assert.deepEqual(outcome.winners, [2, 3, 4, 5])
})

test('卧底胜且白板存活：卧底与白板同时获胜', () => {
  const players = [
    player(1, 'undercover'),
    player(2, 'civilian', false),
    player(3, 'civilian', false),
    player(4, 'blank'),
    player(5, 'civilian', false),
  ]
  const outcome = evaluateOutcome(context(players), DEFAULT_SIDE_AWARD_RULES)
  assert.ok(outcome)
  assert.equal(outcome.camp, 'undercover')
  assert.deepEqual(outcome.sideAwards.map((award) => award.winners), [[4]])
  assert.deepEqual(outcome.winners, [1, 4])
})

test('白板已出局：不产生白板附加胜利，只有获胜阵营成员获胜', () => {
  const undercoverWins = evaluateOutcome(
    context([
      player(1, 'undercover'),
      player(2, 'civilian', false),
      player(3, 'civilian', false),
      player(4, 'blank', false),
      player(5, 'civilian', false),
    ]),
    DEFAULT_SIDE_AWARD_RULES,
  )
  assert.ok(undercoverWins)
  assert.deepEqual(undercoverWins.sideAwards, [])
  assert.deepEqual(undercoverWins.winners, [1])

  const goodWins = evaluateOutcome(
    context([
      player(1, 'undercover', false),
      player(2, 'civilian'),
      player(3, 'civilian', false),
      player(4, 'blank', false),
      player(5, 'civilian'),
    ]),
    DEFAULT_SIDE_AWARD_RULES,
  )
  assert.ok(goodWins)
  assert.deepEqual(goodWins.sideAwards, [])
  assert.deepEqual(goodWins.winners, [2, 3, 5])
})

test('附加胜利规则可替换、可追加：自定义规则拿到完整结算上下文', () => {
  const history: VoteRecord[] = [
    {
      round: 1,
      voterCount: 5,
      ballots: [],
      tally: [],
      topSeats: [],
      outSeat: null,
      outRoleId: null,
      tie: true,
    },
  ]
  const players = [
    player(1, 'undercover', false),
    player(2, 'civilian'),
    player(3, 'civilian'),
    player(4, 'blank'),
    player(5, 'civilian'),
  ]
  const received: { value: OutcomeContext | null } = { value: null }
  const customRule: SideAwardRule = {
    id: 'custom-consolation',
    label: '自定义安慰奖',
    evaluate(ctx) {
      received.value = ctx
      return [2, 99, 2, 5]
    },
  }
  const emptyRule: SideAwardRule = {
    id: 'empty-rule',
    label: '无人满足',
    evaluate: () => [],
  }
  const ctx: OutcomeContext = { players, roles: DEFAULT_ROLES, round: 3, history }
  const outcome = evaluateOutcome(ctx, [emptyRule, customRule])
  assert.ok(outcome)
  assert.deepEqual(outcome.sideAwards, [
    { id: 'custom-consolation', label: '自定义安慰奖', winners: [2, 5] },
  ])
  // 自定义规则替换了默认的白板存活规则，所以白板（4 号）不再自动获胜
  assert.deepEqual(outcome.winners, [2, 3, 5])
  assert.deepEqual(received.value, ctx)
  assert.equal(received.value?.round, 3)
  assert.equal(received.value?.history, history)

  // 传入空规则时没有任何附加胜利，但白板仍属于其角色本来的阵营（中立）——不获得胜利
  const withoutSideAwards = evaluateOutcome(ctx, [])
  assert.ok(withoutSideAwards)
  assert.deepEqual(withoutSideAwards.sideAwards, [])
  assert.deepEqual(withoutSideAwards.winners, [2, 3, 5])
})

test('胜负未分时不会运行附加胜利规则', () => {
  let called = false
  const rule: SideAwardRule = {
    id: 'probe',
    label: '探针',
    evaluate() {
      called = true
      return [1]
    },
  }
  const outcome = evaluateOutcome(
    context([
      player(1, 'undercover'),
      player(2, 'civilian'),
      player(3, 'civilian'),
      player(4, 'blank'),
    ]),
    [rule],
  )
  assert.equal(outcome, null)
  assert.equal(called, false)
})

test('默认附加胜利规则与白板存活规则', () => {
  assert.deepEqual(DEFAULT_SIDE_AWARD_RULES, [BLANK_SURVIVAL_RULE])
  assert.equal(BLANK_SURVIVAL_RULE.evaluate(context([player(2, 'civilian')])).length, 0)
  assert.deepEqual(
    BLANK_SURVIVAL_RULE.evaluate(
      context([player(4, 'blank'), player(5, 'blank', false), player(6, 'blank')]),
    ),
    [4, 6],
  )
})
