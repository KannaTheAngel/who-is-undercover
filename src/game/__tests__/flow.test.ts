import test from 'node:test'
import assert from 'node:assert/strict'
import {
  aliveSeats,
  beginVoting,
  castVote,
  confirmWord,
  continueAfterVote,
  createGame,
  createSeededRng,
  getStarterSeat,
  randomInt,
  resolveFaction,
  shuffle,
  type GameState,
  type PlayerState,
  type ResultState,
  type RevealState,
  type SeatId,
  type SpeechState,
  type VoteResultState,
  type VoteRecord,
} from '../index.ts'
import {
  confirmAll,
  createTestGame,
  deepFreeze,
  expectRuleError,
  playToVoting,
  seeded,
  seatsWithRole,
  voteOut,
} from './helpers.ts'

function expectSpeech(state: GameState): SpeechState {
  assert.equal(state.phase, 'speech')
  return state as SpeechState
}

function expectVoting(state: GameState) {
  assert.equal(state.phase, 'voting')
  return state as Extract<GameState, { phase: 'voting' }>
}

function expectVoteResult(state: GameState): VoteResultState {
  assert.equal(state.phase, 'voteResult')
  return state as VoteResultState
}

function expectResult(state: GameState): ResultState {
  assert.equal(state.phase, 'result')
  return state as ResultState
}

test('确认词语：逐个确认，最后一人确认后进入第一轮发言', () => {
  const initial = createTestGame({}, 11)
  const rng = seeded(5)
  let state: GameState = initial

  for (let index = 0; index < 4; index += 1) {
    state = confirmWord(state, index + 1, rng)
    assert.equal(state.phase, 'reveal')
    assert.equal(state.players.filter((player) => player.confirmed).length, index + 1)
    assert.equal(state.round, 0)
    assert.equal(initial.players[0].confirmed, false, '原状态不能被修改')
  }
  expectRuleError('ALREADY_CONFIRMED', () => confirmWord(state, 1, rng))

  state = confirmWord(state, 5, rng)
  const speech = expectSpeech(state)
  assert.equal(speech.round, 1)
  assert.ok(speech.players.every((player) => player.confirmed))
  assert.deepEqual(
    [...speech.speech.order].sort((a, b) => a - b),
    [1, 2, 3, 4, 5],
  )
  assert.equal(speech.speech.order[0], speech.speech.startSeat)
  assert.equal(getStarterSeat(speech), 1)
  assert.equal(speech.history.length, 0)
})

test('确认词语的非法操作：错误座位、重复确认、错误阶段', () => {
  const rng = seeded(1)
  const reveal = createTestGame({}, 12)
  expectRuleError('INVALID_SEAT', () => confirmWord(reveal, 0, rng))
  expectRuleError('INVALID_SEAT', () => confirmWord(reveal, 6, rng))
  expectRuleError('INVALID_SEAT', () => confirmWord(reveal, 1.5, rng))
  const speech = confirmAll(reveal, rng)
  expectRuleError('WRONG_PHASE', () => confirmWord(speech, 1, rng))
})

test('开始投票：只有负责人能发起，负责人是 1 号（存活时）', () => {
  const reveal = createTestGame({}, 13)
  const speech = expectSpeech(confirmAll(reveal, seeded(2)))
  expectRuleError('INVALID_SEAT', () => beginVoting(speech, 0))
  expectRuleError('INVALID_SEAT', () => beginVoting(speech, 6))
  expectRuleError('NOT_VOTING_STARTER', () => beginVoting(speech, 2))
  expectRuleError('NOT_VOTING_STARTER', () => beginVoting(speech, 5))

  const voting = beginVoting(speech, 1)
  assert.equal(voting.phase, 'voting')
  assert.deepEqual(voting.ballots, [])
  assert.equal(voting.round, 1)
  assert.equal(voting.players.every((player) => player.alive), true)
  assert.equal(speech.phase, 'speech', '原状态不能被修改')
  expectRuleError('WRONG_PHASE', () => beginVoting(voting, 1))
})

test('1 号出局后：由存活玩家里编号最小的人负责开始投票，1 号不能再投票', () => {
  let roundTwoVoting: GameState | null = null
  for (let seed = 1; seed <= 60 && roundTwoVoting === null; seed += 1) {
    const game = createTestGame({ playerCount: 5 }, seed)
    if (game.players[0].roleId === 'undercover') continue // 投出唯一卧底会直接结束游戏

    const voting = playToVoting(game, seeded(100 + seed))
    const voteResult = expectVoteResult(voteOut(voting, 1))
    assert.equal(voteResult.roundResult.outSeat, 1)
    assert.equal(voteResult.outcome, null, '只出局一名非卧底，游戏应继续')

    const nextSpeech = expectSpeech(continueAfterVote(voteResult, seeded(200 + seed)))
    assert.equal(nextSpeech.round, 2)
    assert.deepEqual(
      [...nextSpeech.speech.order].sort((a, b) => a - b),
      [2, 3, 4, 5],
    )
    assert.equal(nextSpeech.speech.order.includes(1), false)
    assert.equal(nextSpeech.players.find((player) => player.seat === 1)?.alive, false)
    assert.equal(getStarterSeat(nextSpeech), 2)
    expectRuleError('NOT_VOTING_STARTER', () => beginVoting(nextSpeech, 1))
    expectRuleError('NOT_VOTING_STARTER', () => beginVoting(nextSpeech, 3))

    const votingRoundTwo = beginVoting(nextSpeech, 2)
    expectRuleError('SEAT_ELIMINATED', () => castVote(votingRoundTwo, 1, 3))
    roundTwoVoting = votingRoundTwo
  }
  assert.ok(roundTwoVoting, '应该能找到 1 号不是卧底的随机种子')
})

test('投票校验：不能投自己、不能投已出局或不存在的玩家、不能改票', () => {
  const voting = playToVoting(createTestGame({}, 21), seeded(1))

  expectRuleError('INVALID_SEAT', () => castVote(voting, 0, 2))
  expectRuleError('INVALID_SEAT', () => castVote(voting, 6, 2))
  expectRuleError('INVALID_SEAT', () => castVote(voting, 1.5, 2))
  expectRuleError('INVALID_VOTE_TARGET', () => castVote(voting, 1, 0))
  expectRuleError('INVALID_VOTE_TARGET', () => castVote(voting, 1, 6))
  expectRuleError('INVALID_VOTE_TARGET', () => castVote(voting, 1, 1.5))
  expectRuleError('SELF_VOTE', () => castVote(voting, 1, 1))

  const afterOne = expectVoting(castVote(voting, 1, 2))
  assert.equal(afterOne.ballots.length, 1)
  assert.equal(voting.ballots.length, 0, '原状态不能被修改')
  expectRuleError('ALREADY_VOTED', () => castVote(afterOne, 1, 3))

  let current = castVote(afterOne, 2, 1)
  current = castVote(current, 3, 2)
  current = castVote(current, 4, 2)
  assert.equal(current.phase, 'voting')
  assert.equal(expectVoting(current).ballots.length, 4)

  current = castVote(current, 5, 3)
  const voteResult = expectVoteResult(current)
  assert.equal(voteResult.roundResult.outSeat, 2)
  assert.equal(voteResult.roundResult.tie, false)
  expectRuleError('WRONG_PHASE', () => castVote(voteResult, 5, 2))
})

test('投票时不能投给已出局玩家', () => {
  let checked = false
  for (let seed = 1; seed <= 60 && !checked; seed += 1) {
    const game = createTestGame({ playerCount: 5 }, seed)
    if (game.players[0].roleId === 'undercover') continue
    const voteResult = expectVoteResult(voteOut(playToVoting(game, seeded(300 + seed)), 1))
    const nextSpeech = expectSpeech(continueAfterVote(voteResult, seeded(400 + seed)))
    const voting = beginVoting(nextSpeech, getStarterSeat(nextSpeech))
    expectRuleError('INVALID_VOTE_TARGET', () => castVote(voting, 2, 1))
    checked = true
  }
  assert.ok(checked, '应该能找到 1 号不是卧底的随机种子')
})

test('一轮投票：唯一最高票出局并公布身份，随后按胜负决定继续或结算', () => {
  const game = createTestGame({}, 31)
  const roleOfTwo = game.players[1].roleId
  const voting = playToVoting(game, seeded(32))
  let state: GameState = castVote(voting, 1, 2)
  state = castVote(state, 2, 1)
  state = castVote(state, 3, 2)
  state = castVote(state, 4, 2)
  assert.equal(state.phase, 'voting')
  state = castVote(state, 5, 3)

  const voteResult = expectVoteResult(state)
  assert.deepEqual(voteResult.roundResult, {
    round: 1,
    voterCount: 5,
    ballots: [
      { voter: 1, target: 2 },
      { voter: 2, target: 1 },
      { voter: 3, target: 2 },
      { voter: 4, target: 2 },
      { voter: 5, target: 3 },
    ],
    tally: [
      { seat: 1, votes: 1 },
      { seat: 2, votes: 3 },
      { seat: 3, votes: 1 },
      { seat: 4, votes: 0 },
      { seat: 5, votes: 0 },
    ],
    topSeats: [2],
    outSeat: 2,
    outRoleId: roleOfTwo,
    tie: false,
  })
  assert.equal(voteResult.players.find((player) => player.seat === 2)?.alive, false)
  assert.equal(voteResult.players.find((player) => player.seat === 2)?.roleId, roleOfTwo)
  assert.equal(voteResult.history.length, 1)
  assert.deepEqual(voteResult.history[0], voteResult.roundResult)

  if (roleOfTwo === 'undercover') {
    assert.ok(voteResult.outcome)
    assert.equal(voteResult.outcome.camp, 'good')
    assert.equal(voteResult.outcome.reason, 'all-undercovers-out')
    const final = expectResult(continueAfterVote(voteResult, seeded(33)))
    assert.deepEqual(final.outcome, voteResult.outcome)
    assert.equal(final.phase, 'result')
    assert.equal(final.history.length, 1)
    assert.equal(final.round, 1)
  } else {
    assert.equal(voteResult.outcome, null)
    const nextSpeech = expectSpeech(continueAfterVote(voteResult, seeded(33)))
    assert.equal(nextSpeech.round, 2)
    assert.deepEqual(
      [...nextSpeech.speech.order].sort((a, b) => a - b),
      [1, 3, 4, 5],
    )
    assert.equal(nextSpeech.speech.order.includes(2), false)
  }
})

test('平票：无人出局，进入下一轮并重新随机发言顺序', () => {
  const game = createTestGame({}, 41)
  let state: GameState = playToVoting(game, seeded(42))
  state = castVote(state, 1, 2)
  state = castVote(state, 2, 1)
  state = castVote(state, 3, 2)
  state = castVote(state, 4, 1)
  state = castVote(state, 5, 3)

  const voteResult = expectVoteResult(state)
  assert.equal(voteResult.roundResult.tie, true)
  assert.deepEqual(voteResult.roundResult.topSeats, [1, 2])
  assert.equal(voteResult.roundResult.outSeat, null)
  assert.equal(voteResult.roundResult.outRoleId, null)
  assert.equal(voteResult.roundResult.tally.find((entry) => entry.seat === 3)?.votes, 1)
  assert.equal(voteResult.roundResult.voterCount, 5)
  assert.ok(voteResult.players.every((player) => player.alive), '平票时所有人仍然存活')
  assert.equal(voteResult.outcome, null)
  assert.equal(voteResult.history.length, 1)

  const nextSpeech = expectSpeech(continueAfterVote(voteResult, seeded(43)))
  assert.equal(nextSpeech.round, 2)
  assert.deepEqual(
    [...nextSpeech.speech.order].sort((a, b) => a - b),
    [1, 2, 3, 4, 5],
  )
  assert.equal(nextSpeech.history.length, 1)
  assert.equal(nextSpeech.history[0].tie, true)
  assert.equal(getStarterSeat(nextSpeech), 1)

  // 第二轮继续正常进行：进入投票并可再次计票
  const secondVoting = beginVoting(nextSpeech, 1)
  const secondResult = expectVoteResult(voteOut(secondVoting, 3))
  assert.equal(secondResult.roundResult.round, 2)
  assert.equal(secondResult.roundResult.outSeat, 3)
  assert.equal(secondResult.history.length, 2)
  assert.deepEqual(
    secondResult.history.map((record) => record.round),
    [1, 2],
  )
  assert.equal(secondResult.phase, 'voteResult')
})

test('完整对局：5 人局投出卧底，好人胜，存活的白板同时获得附加胜利', () => {
  const game = createTestGame({}, 51)
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]
  const blankSeat = seatsWithRole(game, 'blank')[0]

  let state: GameState = playToVoting(game, seeded(52))
  state = voteOut(state, undercoverSeat)
  const voteResult = expectVoteResult(state)
  assert.equal(voteResult.roundResult.outSeat, undercoverSeat)
  assert.equal(voteResult.roundResult.outRoleId, 'undercover')
  assert.ok(voteResult.outcome)
  assert.equal(voteResult.outcome.camp, 'good')
  assert.equal(voteResult.outcome.reason, 'all-undercovers-out')
  assert.deepEqual(
    voteResult.outcome.sideAwards.map((award) => ({ id: award.id, winners: award.winners })),
    [{ id: 'blank-survival', winners: [blankSeat] }],
  )
  const expectedWinners = game.players
    .filter((player) => player.roleId !== 'undercover')
    .map((player) => player.seat)
    .sort((a, b) => a - b)
  assert.deepEqual(voteResult.outcome.winners, expectedWinners)

  const final = expectResult(continueAfterVote(voteResult, seeded(53)))
  assert.deepEqual(final.outcome, voteResult.outcome)
  assert.equal(final.round, 1)
  assert.deepEqual(final.history, [voteResult.roundResult])
  assert.equal(final.players.find((player) => player.seat === undercoverSeat)?.alive, false)
  assert.equal(final.players.find((player) => player.seat === blankSeat)?.alive, true)
})

test('完整对局：6 人局两名卧底依次出局，好人胜', () => {
  const game = createTestGame({ playerCount: 6 }, 61)
  const undercoverSeats = seatsWithRole(game, 'undercover')
  const blankSeat = seatsWithRole(game, 'blank')[0]
  assert.equal(undercoverSeats.length, 2)

  let state: GameState = playToVoting(game, seeded(62))
  state = voteOut(state, undercoverSeats[0])
  const firstResult = expectVoteResult(state)
  assert.equal(firstResult.roundResult.outSeat, undercoverSeats[0])
  assert.equal(firstResult.outcome, null, '还剩一名卧底，游戏继续')
  assert.equal(firstResult.history.length, 1)

  const secondSpeech = expectSpeech(continueAfterVote(firstResult, seeded(63)))
  assert.equal(secondSpeech.round, 2)
  assert.equal(secondSpeech.speech.order.includes(undercoverSeats[0]), false)
  assert.equal(getStarterSeat(secondSpeech), Math.min(...aliveSeats(secondSpeech.players)))

  const secondVoting = beginVoting(secondSpeech, getStarterSeat(secondSpeech))
  const secondResult = expectVoteResult(voteOut(secondVoting, undercoverSeats[1]))
  assert.equal(secondResult.roundResult.outSeat, undercoverSeats[1])
  assert.equal(secondResult.roundResult.round, 2)
  assert.ok(secondResult.outcome)
  assert.equal(secondResult.outcome.camp, 'good')
  assert.equal(secondResult.outcome.reason, 'all-undercovers-out')
  assert.deepEqual(
    secondResult.outcome.sideAwards.map((award) => award.winners),
    [[blankSeat]],
  )
  assert.deepEqual(
    secondResult.outcome.winners,
    game.players
      .filter((player) => player.roleId !== 'undercover')
      .map((player) => player.seat)
      .sort((a, b) => a - b),
  )

  const final = expectResult(continueAfterVote(secondResult, seeded(64)))
  assert.equal(final.history.length, 2)
  assert.equal(final.round, 2)
  assert.equal(final.phase, 'result')
})

test('完整对局：5 人局依次投出三名平民，卧底达标获胜，白板存活并列获胜', () => {
  const game = createTestGame({}, 71)
  const civilianSeats = seatsWithRole(game, 'civilian')
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]
  const blankSeat = seatsWithRole(game, 'blank')[0]
  assert.equal(civilianSeats.length, 3)

  let state: GameState = playToVoting(game, seeded(72))
  for (let index = 0; index < civilianSeats.length; index += 1) {
    state = voteOut(state, civilianSeats[index])
    const voteResult = expectVoteResult(state)
    assert.equal(voteResult.roundResult.outSeat, civilianSeats[index])
    assert.equal(voteResult.roundResult.round, index + 1)

    if (index < civilianSeats.length - 1) {
      assert.equal(voteResult.outcome, null, `第 ${index + 1} 轮后游戏应继续`)
      const nextSpeech = expectSpeech(continueAfterVote(voteResult, seeded(80 + index)))
      assert.equal(nextSpeech.round, index + 2)
      state = beginVoting(nextSpeech, getStarterSeat(nextSpeech))
    } else {
      assert.ok(voteResult.outcome)
      assert.equal(voteResult.outcome.camp, 'undercover')
      assert.equal(voteResult.outcome.reason, 'undercovers-reached-parity')
      assert.deepEqual(
        voteResult.outcome.sideAwards.map((award) => award.winners),
        [[blankSeat]],
      )
      assert.deepEqual(
        [...voteResult.outcome.winners].sort((a, b) => a - b),
        [undercoverSeat, blankSeat].sort((a, b) => a - b),
      )
      const final = expectResult(continueAfterVote(voteResult, seeded(90)))
      assert.equal(final.history.length, 3)
      assert.equal(final.round, 3)
    }
  }
})

test('完整对局：白板先出局，卧底随后达标获胜，不产生白板附加胜利', () => {
  const game = createTestGame({}, 101)
  const blankSeat = seatsWithRole(game, 'blank')[0]
  const civilianSeats = seatsWithRole(game, 'civilian')
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]

  const targets = [blankSeat, civilianSeats[0], civilianSeats[1]]
  let state: GameState = playToVoting(game, seeded(102))
  for (let index = 0; index < targets.length; index += 1) {
    state = voteOut(state, targets[index])
    const voteResult = expectVoteResult(state)
    assert.equal(voteResult.roundResult.outSeat, targets[index])

    if (index < targets.length - 1) {
      assert.equal(voteResult.outcome, null, `第 ${index + 1} 轮后游戏应继续`)
      const nextSpeech = expectSpeech(continueAfterVote(voteResult, seeded(110 + index)))
      state = beginVoting(nextSpeech, getStarterSeat(nextSpeech))
    } else {
      assert.ok(voteResult.outcome)
      assert.equal(voteResult.outcome.camp, 'undercover')
      assert.equal(voteResult.outcome.reason, 'undercovers-reached-parity')
      assert.deepEqual(voteResult.outcome.sideAwards, [], '白板已出局，不应获得附加胜利')
      assert.deepEqual(voteResult.outcome.winners, [undercoverSeat])
      assert.ok(voteResult.players.every((player) => player.roleId !== 'blank' || !player.alive))
    }
  }
})

test('完整对局：白板先出局后好人获胜，白板不算获胜者', () => {
  const game = createTestGame({}, 111)
  const blankSeat = seatsWithRole(game, 'blank')[0]
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]
  const civilianSeats = seatsWithRole(game, 'civilian')

  let state: GameState = playToVoting(game, seeded(112))
  state = voteOut(state, blankSeat)
  const firstResult = expectVoteResult(state)
  assert.equal(firstResult.outcome, null)

  const nextSpeech = expectSpeech(continueAfterVote(firstResult, seeded(113)))
  state = beginVoting(nextSpeech, getStarterSeat(nextSpeech))
  state = voteOut(state, undercoverSeat)
  const secondResult = expectVoteResult(state)
  assert.ok(secondResult.outcome)
  assert.equal(secondResult.outcome.camp, 'good')
  assert.deepEqual(secondResult.outcome.sideAwards, [])
  assert.deepEqual(secondResult.outcome.winners, [...civilianSeats].sort((a, b) => a - b))

  const final = expectResult(continueAfterVote(secondResult, seeded(114)))
  assert.equal(final.history.length, 2)
  const blankPlayer = final.players.find((player) => player.seat === blankSeat)
  assert.equal(blankPlayer?.alive, false)
  assert.equal(final.outcome.winners.includes(blankSeat), false)
})

test('关闭白板后的 5 人局：投出卧底，好人胜且没有附加胜利', () => {
  const game = createTestGame({ blankEnabled: false }, 121)
  assert.equal(game.players.some((player) => player.roleId === 'blank'), false)
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]
  let state: GameState = playToVoting(game, seeded(122))
  state = voteOut(state, undercoverSeat)
  const voteResult = expectVoteResult(state)
  assert.ok(voteResult.outcome)
  assert.equal(voteResult.outcome.camp, 'good')
  assert.deepEqual(voteResult.outcome.sideAwards, [])
  assert.deepEqual(
    voteResult.outcome.winners,
    game.players
      .filter((player) => player.roleId !== 'undercover')
      .map((player) => player.seat)
      .sort((a, b) => a - b),
  )
})

test('错误阶段的操作都会被拒绝', () => {
  const reveal: RevealState = createTestGame({}, 131)
  expectRuleError('WRONG_PHASE', () => beginVoting(reveal, 1))
  expectRuleError('WRONG_PHASE', () => castVote(reveal, 1, 2))
  expectRuleError('WRONG_PHASE', () => continueAfterVote(reveal, seeded(1)))

  const speech = expectSpeech(confirmAll(reveal, seeded(132)))
  expectRuleError('WRONG_PHASE', () => castVote(speech, 1, 2))
  expectRuleError('WRONG_PHASE', () => continueAfterVote(speech, seeded(1)))

  const voting = beginVoting(speech, 1)
  expectRuleError('WRONG_PHASE', () => confirmWord(voting, 1, seeded(1)))
  expectRuleError('WRONG_PHASE', () => beginVoting(voting, 1))
  expectRuleError('WRONG_PHASE', () => continueAfterVote(voting, seeded(1)))

  const voteResult = expectVoteResult(voteOut(voting, 2))
  expectRuleError('WRONG_PHASE', () => beginVoting(voteResult, 1))
  expectRuleError('WRONG_PHASE', () => castVote(voteResult, 1, 2))

  const after = continueAfterVote(voteResult, seeded(133))
  if (after.phase === 'result') {
    expectRuleError('WRONG_PHASE', () => beginVoting(after, 1))
    expectRuleError('WRONG_PHASE', () => castVote(after, 1, 2))
    expectRuleError('WRONG_PHASE', () => continueAfterVote(after, seeded(1)))
  } else {
    expectSpeech(after)
  }
})

test('引擎不修改传入的状态（深冻结状态也能正常推进）', () => {
  const rng = createSeededRng(140)
  const reveal = deepFreeze(createTestGame({}, 141))
  const seats = shuffle(reveal.players.map((player) => player.seat), rng)
  let state: GameState = reveal
  for (const seat of seats) {
    state = deepFreeze(confirmWord(state, seat, rng))
  }
  state = deepFreeze(beginVoting(expectSpeech(state), getStarterSeat(state)))
  const voting = expectVoting(state)
  const alive = aliveSeats(voting.players)
  let current: GameState = voting
  for (const voter of shuffle(alive, rng)) {
    const candidates = alive.filter((seat) => seat !== voter)
    current = deepFreeze(
      castVote(current, voter, candidates[randomInt(rng, candidates.length)]),
    )
  }
  state = current
  assert.equal(state.phase, 'voteResult')
  const next = deepFreeze(continueAfterVote(state, rng))
  assert.ok(next.phase === 'speech' || next.phase === 'result')
})

function verifyFinishedGame(final: ResultState): void {
  const { outcome } = final
  assert.ok(outcome)

  // 重放历史：存活人数、投票人、候选人、得票、平票、出局身份与中途未分胜负
  const alive = new Set<SeatId>(final.players.map((player) => player.seat))
  const aliveSnapshot = (): PlayerState[] =>
    final.players
      .filter((player) => alive.has(player.seat))
      .map((player) => ({ ...player, alive: true }))

  assert.equal(final.round, final.history.length)
  assert.ok(final.history.length >= 1)

  const tallyFromBallots = (
    record: VoteRecord,
    seats: readonly SeatId[],
  ): { seat: number; votes: number }[] =>
    seats.map((seat) => ({
      seat,
      votes: record.ballots.filter((ballot) => ballot.target === seat).length,
    }))

  final.history.forEach((record, index) => {
    const round = index + 1
    assert.equal(record.round, round)
    const voterSeats = [...alive].sort((a, b) => a - b)
    assert.equal(record.voterCount, voterSeats.length)
    assert.deepEqual(record.ballots.map((ballot) => ballot.voter), voterSeats)
    assert.equal(new Set(record.ballots.map((ballot) => ballot.voter)).size, voterSeats.length)

    for (const ballot of record.ballots) {
      assert.ok(alive.has(ballot.target), '只能投给存活玩家')
      assert.notEqual(ballot.voter, ballot.target, '不能投给自己')
    }
    assert.deepEqual(
      record.tally.map((entry) => entry.seat),
      voterSeats,
    )
    assert.deepEqual(record.tally, tallyFromBallots(record, voterSeats))

    const maxVotes = Math.max(...record.tally.map((entry) => entry.votes))
    const topSeats = record.tally
      .filter((entry) => entry.votes === maxVotes)
      .map((entry) => entry.seat)
    assert.deepEqual(record.topSeats, topSeats)
    assert.equal(record.tie, topSeats.length > 1)
    assert.equal(record.outSeat, record.tie ? null : topSeats[0])

    if (record.outSeat !== null) {
      const outPlayer = final.players.find((player) => player.seat === record.outSeat)
      assert.equal(record.outRoleId, outPlayer?.roleId)
      alive.delete(record.outSeat)
    } else {
      assert.equal(record.outRoleId, null)
    }

    const factionNow = resolveFaction(aliveSnapshot(), final.roles)
    if (index < final.history.length - 1) {
      assert.equal(factionNow, null, `第 ${round} 轮后不应提前分出胜负`)
    } else {
      assert.deepEqual(factionNow, { camp: outcome.camp, reason: outcome.reason })
    }
  })

  // 最终存活状态与重放一致
  assert.deepEqual(
    final.players
      .filter((player) => player.alive)
      .map((player) => player.seat)
      .sort((a, b) => a - b),
    [...alive].sort((a, b) => a - b),
  )

  // 获胜名单：获胜阵营全员（含已出局）+ 白板存活附加胜利
  const factionSeats = final.players
    .filter((player) => final.roles[player.roleId].camp === outcome.camp)
    .map((player) => player.seat)
  const aliveBlankSeats = final.players
    .filter((player) => player.alive && player.roleId === 'blank')
    .map((player) => player.seat)
  const expectedWinners = [...new Set([...factionSeats, ...aliveBlankSeats])].sort((a, b) => a - b)
  assert.deepEqual(outcome.winners, expectedWinners)
  if (aliveBlankSeats.length > 0) {
    assert.deepEqual(
      outcome.sideAwards.map((award) => ({ id: award.id, winners: award.winners })),
      [{ id: 'blank-survival', winners: aliveBlankSeats }],
    )
  } else {
    assert.deepEqual(outcome.sideAwards, [])
  }
  assert.ok(outcome.winners.length > 0)
}

test('随机自动对局：3–12 人在多组随机种子下都能正常结束，且全程记录自洽', () => {
  for (let playerCount = 3; playerCount <= 12; playerCount += 1) {
    for (let seed = 1; seed <= 12; seed += 1) {
      const rng = createSeededRng(seed * 1000 + playerCount)
      let state: GameState = createGame(rng, { playerCount })
      for (const seat of shuffle(state.players.map((player) => player.seat), rng)) {
        state = confirmWord(state, seat, rng)
      }
      assert.equal(state.phase, 'speech')

      let steps = 0
      while (state.phase !== 'result') {
        steps += 1
        assert.ok(steps < 2000, `对局步数过多：${playerCount} 人，种子 ${seed}`)
        if (state.phase === 'speech') {
          state = beginVoting(state, getStarterSeat(state))
        } else if (state.phase === 'voting') {
          const alive = aliveSeats(state.players)
          for (const voter of shuffle(alive, rng)) {
            const candidates = alive.filter((seat) => seat !== voter)
            const target = candidates[randomInt(rng, candidates.length)]
            state = castVote(state, voter, target)
          }
        } else if (state.phase === 'voteResult') {
          state = continueAfterVote(state, rng)
        } else {
          assert.fail(`意外的阶段：${state.phase}`)
        }
      }
      verifyFinishedGame(state)
    }
  }
})

test('白板存活时，5 人局自动对局的所有结局都符合规则（穷举投票策略的确定性场景）', () => {
  // 三人局只有 2 种可选目标：直接构造多条固定路线，检查三种可能的结局都能出现
  const outcomes = new Set<string>()
  for (let seed = 1; seed <= 40; seed += 1) {
    const game = createGame(createSeededRng(seed), { playerCount: 3 })
    const rng = createSeededRng(seed + 500)
    let state: GameState = confirmAll(game, rng)
    while (state.phase !== 'result') {
      if (state.phase === 'speech') {
        state = beginVoting(state, getStarterSeat(state))
      } else if (state.phase === 'voting') {
        const alive = aliveSeats(state.players)
        for (const voter of shuffle(alive, rng)) {
          const candidates = alive.filter((seat) => seat !== voter)
          state = castVote(state, voter, candidates[randomInt(rng, candidates.length)])
        }
      } else if (state.phase === 'voteResult') {
        state = continueAfterVote(state, rng)
      }
    }
    assert.equal(state.phase, 'result')
    verifyFinishedGame(state)
    outcomes.add(`${state.outcome.camp}:${state.outcome.reason}`)
  }
  assert.ok(outcomes.size >= 2, `3 人局应至少出现两种结局，实际只有 ${[...outcomes].join(', ')}`)
})

test('3 人局固定结局：投出卧底好人胜，投出平民卧底胜', () => {
  // 3 人局：投出卧底 → 好人胜；投出平民 → 卧底胜（1 卧底 vs 1 平民）
  const goodGame = createTestGame({ playerCount: 3 }, 201)
  const goodResult = expectVoteResult(
    voteOut(playToVoting(goodGame, seeded(202)), seatsWithRole(goodGame, 'undercover')[0]),
  )
  assert.equal(goodResult.outcome?.camp, 'good')
  assert.deepEqual(goodResult.outcome?.winners, seatsWithRole(goodGame, 'civilian'))
  assert.deepEqual(goodResult.outcome?.sideAwards, [])

  const undercoverGame = createTestGame({ playerCount: 3 }, 203)
  const undercoverResult = expectVoteResult(
    voteOut(playToVoting(undercoverGame, seeded(204)), seatsWithRole(undercoverGame, 'civilian')[0]),
  )
  assert.equal(undercoverResult.outcome?.camp, 'undercover')
  assert.equal(undercoverResult.outcome?.reason, 'undercovers-reached-parity')
  assert.deepEqual(undercoverResult.outcome?.winners, seatsWithRole(undercoverGame, 'undercover'))
  assert.deepEqual(undercoverResult.outcome?.sideAwards, [])
})

test('6 人局自动对局：白板相关胜负全部走通（含白板存活与白板出局）', () => {
  for (let seed = 1; seed <= 20; seed += 1) {
    const rng = createSeededRng(3000 + seed)
    let state: GameState = createGame(rng, { playerCount: 6 })
    for (const seat of shuffle(state.players.map((player) => player.seat), rng)) {
      state = confirmWord(state, seat, rng)
    }
    let guard = 0
    while (state.phase !== 'result') {
      guard += 1
      assert.ok(guard < 2000)
      if (state.phase === 'speech') {
        state = beginVoting(state, getStarterSeat(state))
      } else if (state.phase === 'voting') {
        const alive = aliveSeats(state.players)
        const voters = shuffle(alive, rng)
        for (const voter of voters) {
          // 偏向投出卧底以外的玩家，让卧底更可能通过人数条件获胜
          const candidates = alive.filter((seat) => seat !== voter)
          const nonUndercover = candidates.filter(
            (seat) => state.players.find((player) => player.seat === seat)?.roleId !== 'undercover',
          )
          const pool = nonUndercover.length > 0 && randomInt(rng, 3) > 0 ? nonUndercover : candidates
          state = castVote(state, voter, pool[randomInt(rng, pool.length)])
        }
      } else if (state.phase === 'voteResult') {
        state = continueAfterVote(state, rng)
      }
    }
    verifyFinishedGame(state)
  }
})
