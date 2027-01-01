import test from 'node:test'
import assert from 'node:assert/strict'
import {
  beginVoting,
  castVote,
  confirmWord,
  continueAfterVote,
  getPlayerView,
  type GameOptions,
  type GameState,
  type PlayerView,
  type ResultView,
  type RevealView,
  type RoleDefinition,
  type SpeechView,
  type VoteResultView,
  type VotingView,
  type WordPair,
} from '../index.ts'
import {
  confirmAll,
  createTestGame,
  expectRuleError,
  playToVoting,
  seeded,
  seatsWithRole,
  voteOut,
} from './helpers.ts'

const TOKENS: WordPair = { id: 'test-pair', words: ['词甲XQZ', '词乙PLM'] }

/** 用两个不会和键名、角色名冲突的词语建局，方便直接对视图 JSON 做泄露检查。 */
function tokenGame(overrides: Partial<GameOptions> = {}, seed = 1) {
  return createTestGame({ wordPairs: [TOKENS], ...overrides }, seed)
}

/** 在结算之前，查看者不应在自己的视图里看到自己没有的词。 */
function assertNoOtherWords(state: GameState, seat: number, view: PlayerView): void {
  const player = state.players.find((candidate) => candidate.seat === seat)!
  const serialized = JSON.stringify(view)
  for (const word of [state.civilianWord, state.undercoverWord]) {
    if (!player.words.includes(word)) {
      assert.equal(
        serialized.includes(word),
        false,
        `${seat} 号（${player.roleId}）的 ${state.phase} 视图不应包含别人的词 ${word}`,
      )
    }
  }
}

function assertNoRoleLeak(view: PlayerView): void {
  const serialized = JSON.stringify(view)
  for (const key of ['"roleId"', '"camp"', '"revealedPlayers"', '"yourResult"', '"civilianWord"', '"undercoverWord"']) {
    assert.equal(serialized.includes(key), false, `${view.phase} 视图不应包含 ${key}`)
  }
  for (const roleId of ['civilian', 'undercover', 'blank']) {
    assert.equal(serialized.includes(roleId), false, `${view.phase} 视图不应包含角色 ${roleId}`)
  }
}

test('发牌视图：只展示自己的卡片和公开座位信息，平民与卧底结构一致', () => {
  const state = tokenGame({}, 301)
  for (const seat of [0, 6, 1.5]) {
    expectRuleError('INVALID_SEAT', () => getPlayerView(state, seat))
  }

  for (const player of state.players) {
    const view = getPlayerView(state, player.seat) as RevealView
    assert.equal(view.phase, 'reveal')
    assert.equal(view.round, 0)
    assert.equal(view.playerCount, 5)
    assert.deepEqual(view.you, {
      seat: player.seat,
      alive: true,
      confirmed: false,
      card:
        player.words.length === 0
          ? { kind: 'empty' }
          : { kind: 'words', words: [...player.words] },
    })
    assert.equal(view.confirmedCount, 0)
    assert.deepEqual(view.seats, state.players.map((candidate) => ({
      seat: candidate.seat,
      alive: true,
      confirmed: false,
    })))
    for (const publicSeat of view.seats) {
      assert.deepEqual(Object.keys(publicSeat).sort(), ['alive', 'confirmed', 'seat'])
    }
    assertNoOtherWords(state, player.seat, view)
    assertNoRoleLeak(view)
    if (player.roleId === 'civilian') {
      assert.deepEqual(Object.keys(view.you.card).sort(), ['kind', 'words'])
      assert.equal(view.you.card.kind, 'words')
      assert.equal((view.you.card as { words: readonly string[] }).words.length, 1)
    } else if (player.roleId === 'undercover') {
      assert.deepEqual(Object.keys(view.you.card).sort(), ['kind', 'words'])
      assert.equal(view.you.card.kind, 'words')
      assert.equal((view.you.card as { words: readonly string[] }).words.length, 1)
    } else {
      assert.deepEqual(view.you.card, { kind: 'empty' })
    }
  }
})

test('发牌视图：确认人数与个人确认状态随操作更新', () => {
  const rng = seeded(302)
  const state = tokenGame({}, 303)
  const afterOne = confirmWord(state, 2, rng)
  const view1 = getPlayerView(afterOne, 1) as RevealView
  const view2 = getPlayerView(afterOne, 2) as RevealView
  assert.equal(view1.confirmedCount, 1)
  assert.equal(view2.confirmedCount, 1)
  assert.equal(view1.you.confirmed, false)
  assert.equal(view2.you.confirmed, true)
  assert.deepEqual(view2.seats[1], { seat: 2, alive: true, confirmed: true })
  assert.equal(state.players[1].confirmed, false, '原状态不能被修改')

  // 全部确认后阶段变为发言，视图随之切换
  const speechState = confirmAll(state, rng)
  const speechView = getPlayerView(speechState, 1)
  assert.equal(speechView.phase, 'speech')
})

test('发言视图：只公布发言起点与方向，不包含完整顺序或投票负责人字段', () => {
  const state = confirmAll(tokenGame({}, 311), seeded(312))
  assert.equal(state.phase, 'speech')
  if (state.phase !== 'speech') return

  const expectedSpeech = {
    startSeat: state.speech.startSeat,
    direction: state.speech.direction,
  }
  for (const player of state.players) {
    const view = getPlayerView(state, player.seat) as SpeechView
    assert.equal(view.phase, 'speech')
    assert.equal(view.round, 1)
    assert.deepEqual(view.speech, expectedSpeech)
    assert.equal('order' in view.speech, false, '发言视图不应包含完整顺序')
    assert.equal('starterSeat' in view, false)
    assert.equal('canBeginVoting' in view, false)
    assert.equal(view.you.alive, true)
    assertNoOtherWords(state, player.seat, view)
    assertNoRoleLeak(view)
  }

  // 视图是副本，修改视图不会影响牌局状态
  const view = getPlayerView(state, 1) as SpeechView
  ;(view.speech as { startSeat: number }).startSeat = 99
  assert.notEqual(state.speech.startSeat, 99)
})

test('有人出局后的发言视图：仍只给出起点与方向，并在座位列表标出出局者', () => {
  let speechRoundTwo: GameState | null = null
  for (let seed = 1; seed <= 60 && speechRoundTwo === null; seed += 1) {
    const game = tokenGame({}, 320 + seed)
    if (game.players[0].roleId === 'undercover') continue
    const voteResult = voteOut(playToVoting(game, seeded(330 + seed)), 1)
    const next = continueAfterVote(voteResult, seeded(340 + seed))
    if (next.phase === 'speech') speechRoundTwo = next
  }
  assert.ok(speechRoundTwo, '应该能找到 1 号不是卧底的随机种子')
  if (speechRoundTwo === null || speechRoundTwo.phase !== 'speech') return

  const expectedSpeech = {
    startSeat: speechRoundTwo.speech.startSeat,
    direction: speechRoundTwo.speech.direction,
  }
  const views = [1, 2, 3, 4, 5].map(
    (seat) => getPlayerView(speechRoundTwo, seat) as SpeechView,
  )
  assert.equal(views[0].you.alive, false)
  for (const view of views) {
    assert.deepEqual(view.speech, expectedSpeech)
    assert.equal('order' in view.speech, false)
    assert.equal('starterSeat' in view, false)
    assert.equal('canBeginVoting' in view, false)
    assert.equal(view.seats[0].alive, false)
    assert.equal(view.seats.filter((seat) => seat.alive).length, 4)
  }
  assertNoOtherWords(speechRoundTwo, 2, views[1])
  assertNoOtherWords(speechRoundTwo, 1, views[0])
  assertNoRoleLeak(views[1])
  assertNoRoleLeak(views[0])
})

test('出局玩家的投票视图：没有候选人，也不能把票投给出局玩家', () => {
  let roundTwoVoting: GameState | null = null
  for (let seed = 1; seed <= 60 && roundTwoVoting === null; seed += 1) {
    const game = tokenGame({}, 300 + seed)
    if (game.players[0].roleId === 'undercover') continue
    const voteResult = voteOut(playToVoting(game, seeded(360 + seed)), 1)
    const speech = continueAfterVote(voteResult, seeded(370 + seed))
    if (speech.phase === 'speech') {
      roundTwoVoting = beginVoting(speech)
    }
  }
  assert.ok(roundTwoVoting, '应该能找到 1 号不是卧底的随机种子')
  if (roundTwoVoting === null || roundTwoVoting.phase !== 'voting') return

  const outView = getPlayerView(roundTwoVoting, 1) as VotingView
  const aliveView = getPlayerView(roundTwoVoting, 2) as VotingView
  assert.equal(outView.you.alive, false)
  assert.deepEqual(outView.candidates, [])
  assert.equal(outView.hasVoted, false)
  assert.equal(outView.voterCount, 4)
  assert.equal(outView.ballotsCast, 0)
  assert.deepEqual(aliveView.candidates, [3, 4, 5])
  assert.equal(aliveView.candidates.includes(1), false)
  assert.equal(aliveView.voterCount, 4)
  assertNoOtherWords(roundTwoVoting, 1, outView)
  assertNoOtherWords(roundTwoVoting, 2, aliveView)
  assertNoRoleLeak(outView)
  assertNoRoleLeak(aliveView)
})

test('投票视图：只包含自己的候选人、自己的投票状态和已投人数', () => {
  const state = playToVoting(tokenGame({}, 351), seeded(352))
  assert.equal(state.phase, 'voting')

  for (const player of state.players) {
    const view = getPlayerView(state, player.seat) as VotingView
    assert.equal(view.phase, 'voting')
    assert.equal(view.round, 1)
    assert.deepEqual(
      view.candidates,
      [1, 2, 3, 4, 5].filter((seat) => seat !== player.seat),
    )
    assert.equal(view.hasVoted, false)
    assert.equal(view.ballotsCast, 0)
    assert.equal(view.voterCount, 5)
    const serialized = JSON.stringify(view)
    assert.equal(serialized.includes('"ballots"'), false)
    assert.equal(serialized.includes('"target"'), false)
    assertNoOtherWords(state, player.seat, view)
    assertNoRoleLeak(view)
  }

  const afterOne = castVote(state, 1, 2)
  assert.equal(afterOne.phase, 'voting')
  const view1 = getPlayerView(afterOne, 1) as VotingView
  const view2 = getPlayerView(afterOne, 2) as VotingView
  assert.equal(view1.hasVoted, true)
  assert.equal(view1.ballotsCast, 1)
  assert.equal(view2.hasVoted, false)
  assert.equal(view2.ballotsCast, 1)
  assert.equal(view2.voterCount, 5)
  assert.deepEqual(view2.candidates, [1, 3, 4, 5])
  // 未投票的人看不到 1 号投给了谁
  assert.equal(JSON.stringify(view2).includes('"target"'), false)
  assert.equal(JSON.stringify(view2).includes('"ballots"'), false)
  // 已投票的人也不会从视图里拿到其他人的票
  assert.equal(JSON.stringify(view1).includes('"ballots"'), false)

  // 全部投完后不再返回投票视图，而是公布投票结果
  let finished: GameState = afterOne
  finished = castVote(finished, 2, 1)
  finished = castVote(finished, 3, 2)
  finished = castVote(finished, 4, 2)
  finished = castVote(finished, 5, 3)
  assert.equal(getPlayerView(finished, 1).phase, 'voteResult')
})

test('投票结果视图：公开得票、每张票归属和出局身份，但仍不泄露词语', () => {
  const game = tokenGame({}, 361)
  const targetRole = game.players[2].roleId
  const targetName = game.roles[targetRole].name
  const voting = playToVoting(game, seeded(362))
  let state: GameState = castVote(voting, 1, 3)
  state = castVote(state, 2, 3)
  state = castVote(state, 3, 1)
  state = castVote(state, 4, 3)
  state = castVote(state, 5, 3)
  assert.equal(state.phase, 'voteResult')
  if (state.phase !== 'voteResult') return

  for (const player of state.players) {
    const view = getPlayerView(state, player.seat) as VoteResultView
    assert.equal(view.phase, 'voteResult')
    assert.equal(view.round, 1)
    assert.equal(view.result.round, 1)
    assert.equal(view.result.voterCount, 5)
    assert.equal(view.result.outSeat, 3)
    assert.equal(view.result.outRoleId, targetRole)
    assert.equal(view.result.outRoleName, targetName)
    assert.equal(view.result.tie, false)
    assert.deepEqual(view.result.topSeats, [3])
    assert.deepEqual(view.result.ballots, [
      { voter: 1, target: 3 },
      { voter: 2, target: 3 },
      { voter: 3, target: 1 },
      { voter: 4, target: 3 },
      { voter: 5, target: 3 },
    ])
    assert.deepEqual(view.result.tally, [
      { seat: 1, votes: 1 },
      { seat: 2, votes: 0 },
      { seat: 3, votes: 4 },
      { seat: 4, votes: 0 },
      { seat: 5, votes: 0 },
    ])
    assert.deepEqual(view.outcome, state.outcome)
    assert.equal(view.seats[2].alive, false)
    assert.equal('starterSeat' in view, false)
    assert.equal('canContinue' in view, false)

    assertNoOtherWords(state, player.seat, view)
    // 投票结果不应包含出局者的词语或其他人的身份、阵营
    const resultJson = JSON.stringify(view.result)
    for (const word of [state.civilianWord, state.undercoverWord]) {
      assert.equal(resultJson.includes(word), false)
    }
    const serialized = JSON.stringify(view)
    for (const key of ['"camp"', '"revealedPlayers"', '"civilianWord"', '"undercoverWord"', '"roleId"']) {
      assert.equal(serialized.includes(key), false, `voteResult 视图不应包含 ${key}`)
    }
  }
})

test('平票的投票结果视图：无人出局，没有出局身份', () => {
  const game = tokenGame({}, 371)
  let state: GameState = playToVoting(game, seeded(372))
  state = castVote(state, 1, 2)
  state = castVote(state, 2, 1)
  state = castVote(state, 3, 2)
  state = castVote(state, 4, 1)
  state = castVote(state, 5, 3)
  const view = getPlayerView(state, 5) as VoteResultView
  assert.equal(view.phase, 'voteResult')
  assert.equal(view.result.tie, true)
  assert.equal(view.result.outSeat, null)
  assert.equal(view.result.outRoleId, null)
  assert.equal(view.result.outRoleName, null)
  assert.equal(view.outcome, null)
  assert.equal('starterSeat' in view, false)
  assert.equal('canContinue' in view, false)
  assert.deepEqual(view.result.topSeats, [1, 2])
  assert.ok(view.seats.every((seat) => seat.alive))
  assertNoOtherWords(state, 5, view)
})

test('结算视图：好人胜且白板存活——公开全部身份与两个词，个人胜负正确', () => {
  const game = tokenGame({}, 381)
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]
  const blankSeat = seatsWithRole(game, 'blank')[0]
  const voteResult = voteOut(playToVoting(game, seeded(382)), undercoverSeat)
  const final = continueAfterVote(voteResult, seeded(383))
  assert.equal(final.phase, 'result')
  if (final.phase !== 'result') return
  const outcome = final.outcome

  for (const player of final.players) {
    const view = getPlayerView(final, player.seat) as ResultView
    assert.equal(view.phase, 'result')
    assert.equal(view.civilianWord, final.civilianWord)
    assert.equal(view.undercoverWord, final.undercoverWord)
    assert.equal(view.wordPairId, 'test-pair')
    assert.deepEqual(view.outcome, outcome)
    assert.equal(view.history.length, 1)
    assert.equal(view.history[0].outSeat, undercoverSeat)
    assert.equal(view.history[0].outRoleName, '卧底')
    assert.equal(view.revealedPlayers.length, 5)

    const revealed = view.revealedPlayers.find((entry) => entry.seat === player.seat)!
    assert.equal(revealed.roleId, player.roleId)
    assert.equal(revealed.roleName, final.roles[player.roleId].name)
    assert.equal(revealed.camp, final.roles[player.roleId].camp)
    assert.deepEqual(revealed.words, [...player.words])
    assert.equal(revealed.alive, player.alive)
    assert.equal(revealed.won, outcome.winners.includes(player.seat))

    const serialized = JSON.stringify(view)
    assert.ok(serialized.includes(final.civilianWord))
    assert.ok(serialized.includes(final.undercoverWord))

    if (player.roleId === 'civilian') {
      assert.equal(view.yourResult.won, true)
      assert.equal(view.yourResult.factionWon, true)
      assert.deepEqual(view.yourResult.sideAwards, [])
    } else if (player.roleId === 'undercover') {
      assert.equal(view.yourResult.won, false)
      assert.equal(view.yourResult.factionWon, false)
      assert.deepEqual(view.yourResult.sideAwards, [])
    } else {
      assert.equal(view.yourResult.won, true)
      assert.equal(view.yourResult.factionWon, false)
      assert.equal(view.yourResult.sideAwards.length, 1)
      assert.equal(view.yourResult.sideAwards[0].id, 'blank-survival')
      assert.deepEqual(view.yourResult.sideAwards[0].winners, [blankSeat])
    }
  }
})

test('结算视图：卧底胜且白板存活——白板并列获胜；白板出局——白板不算赢', () => {
  // 白板存活、卧底达标
  const game = tokenGame({}, 391)
  const blankSeat = seatsWithRole(game, 'blank')[0]
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]
  const civilians = seatsWithRole(game, 'civilian')
  let state: GameState = playToVoting(game, seeded(392))
  for (let index = 0; index < 3; index += 1) {
    state = voteOut(state, civilians[index])
    if (index < 2) {
      const speech = continueAfterVote(state, seeded(393 + index))
      assert.equal(speech.phase, 'speech')
      if (speech.phase !== 'speech') return
      state = beginVoting(speech)
    }
  }
  const final = continueAfterVote(state, seeded(396))
  assert.equal(final.phase, 'result')
  if (final.phase !== 'result') return
  assert.equal(final.outcome.camp, 'undercover')
  assert.deepEqual(final.outcome.winners, [undercoverSeat, blankSeat].sort((a, b) => a - b))

  const undercoverView = getPlayerView(final, undercoverSeat) as ResultView
  assert.equal(undercoverView.yourResult.won, true)
  assert.equal(undercoverView.yourResult.factionWon, true)
  assert.deepEqual(undercoverView.yourResult.sideAwards, [])

  const blankView = getPlayerView(final, blankSeat) as ResultView
  assert.equal(blankView.yourResult.won, true)
  assert.equal(blankView.yourResult.factionWon, false)
  assert.equal(blankView.yourResult.sideAwards.length, 1)

  const civilianView = getPlayerView(final, civilians[0]) as ResultView
  assert.equal(civilianView.yourResult.won, false)
  assert.equal(civilianView.yourResult.factionWon, false)
  assert.deepEqual(civilianView.yourResult.sideAwards, [])

  // 白板先出局，随后卧底战胜：白板不算赢
  const game2 = tokenGame({}, 401)
  const blankSeat2 = seatsWithRole(game2, 'blank')[0]
  const undercoverSeat2 = seatsWithRole(game2, 'undercover')[0]
  const civilians2 = seatsWithRole(game2, 'civilian')
  let state2: GameState = playToVoting(game2, seeded(402))
  const targets = [blankSeat2, civilians2[0], civilians2[1]]
  for (let index = 0; index < targets.length; index += 1) {
    state2 = voteOut(state2, targets[index])
    if (index < targets.length - 1) {
      assert.equal(state2.phase, 'voteResult')
      if (state2.phase !== 'voteResult') return
      assert.equal(state2.outcome, null)
      const speech = continueAfterVote(state2, seeded(410 + index))
      if (speech.phase !== 'speech') return
      state2 = beginVoting(speech)
    }
  }
  const result2 = continueAfterVote(state2, seeded(420))
  assert.equal(result2.phase, 'result')
  if (result2.phase !== 'result') return
  assert.equal(result2.outcome.camp, 'undercover')
  assert.deepEqual(result2.outcome.sideAwards, [])
  assert.deepEqual(result2.outcome.winners, [undercoverSeat2])
  const blankView2 = getPlayerView(result2, blankSeat2) as ResultView
  assert.equal(blankView2.yourResult.won, false)
  assert.equal(blankView2.yourResult.factionWon, false)
  assert.deepEqual(blankView2.yourResult.sideAwards, [])
})

test('视图裁剪总检查：全部阶段、全部座位都不会提前拿到别人的词或角色', () => {
  const game = tokenGame({}, 431)
  const undercoverSeat = seatsWithRole(game, 'undercover')[0]

  const checkAll = (state: GameState): void => {
    for (const player of state.players) {
      const view = getPlayerView(state, player.seat)
      if (state.phase !== 'result') {
        assertNoOtherWords(state, player.seat, view)
      }
      if (state.phase === 'reveal' || state.phase === 'speech' || state.phase === 'voting') {
        assertNoRoleLeak(view)
      }
      if (state.phase === 'voting') {
        const serialized = JSON.stringify(view)
        assert.equal(serialized.includes('"ballots"'), false)
        assert.equal(serialized.includes('"target"'), false)
      }
      for (const publicSeat of view.seats) {
        assert.deepEqual(Object.keys(publicSeat).sort(), ['alive', 'confirmed', 'seat'])
      }
    }
  }

  const reveal = game
  checkAll(reveal)
  const afterConfirm = confirmWord(reveal, 1, seeded(432))
  checkAll(afterConfirm)
  const speech = confirmAll(reveal, seeded(433))
  checkAll(speech)
  if (speech.phase !== 'speech') return
  const voting = beginVoting(speech)
  checkAll(voting)
  const partial = castVote(voting, 1, 2)
  checkAll(partial)
  const voteResult = voteOut(voting, undercoverSeat)
  checkAll(voteResult)
  const result = continueAfterVote(voteResult, seeded(434))
  checkAll(result)
  assert.equal(result.phase, 'result')
})

test('扩展角色视图：天使的卡片包含两个词，不暴露角色名或哪一个词是卧底词', () => {
  const angel: RoleDefinition = {
    id: 'angel',
    name: '天使',
    camp: 'good',
    wordAccess: 'both',
    description: '看得到两个词，但不知道哪一个是卧底词。',
  }
  for (let seed = 1; seed <= 10; seed += 1) {
    const game = tokenGame(
      {
        roles: { angel },
        roleComposition: [
          { roleId: 'civilian', count: 3 },
          { roleId: 'undercover', count: 1 },
          { roleId: 'angel', count: 1 },
        ],
      },
      500 + seed,
    )
    for (const player of game.players) {
      const view = getPlayerView(game, player.seat)
      const serialized = JSON.stringify(view)
      assert.equal(serialized.includes('angel'), false)
      assert.equal(serialized.includes('"roleId"'), false)
      assert.equal(serialized.includes('"camp"'), false)
      if (player.roleId === 'angel') {
        assert.equal(view.you.card.kind, 'words')
        if (view.you.card.kind === 'words') {
          assert.equal(view.you.card.words.length, 2)
          assert.deepEqual(
            new Set(view.you.card.words),
            new Set([game.civilianWord, game.undercoverWord]),
          )
        }
        // 两个词都属于自己可见的内容，不存在“别人的词”泄露
        assertNoOtherWords(game, player.seat, view)
      } else {
        assertNoOtherWords(game, player.seat, view)
      }
    }
  }
})
