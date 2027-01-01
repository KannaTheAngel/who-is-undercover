import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createGame,
  createSeededRng,
  type PlayerView,
  type ResultView,
  type RevealView,
  type SpeechView,
  type VoteResultView,
  type VotingView,
} from '../../game/index.ts'
import type { ErrorCode, RoomView } from '../protocol.ts'
import {
  connectTestClient,
  createRoomWithClient,
  startTestServer,
  type TestClient,
  type TestServer,
} from './testClient.ts'

async function withServer(
  run: (testServer: TestServer) => Promise<void>,
  overrides: Parameters<typeof startTestServer>[0] = {},
): Promise<void> {
  const testServer = await startTestServer(overrides)
  try {
    await run(testServer)
  } finally {
    await testServer.cleanup()
  }
}

async function sendAndCollect(
  sender: TestClient,
  receivers: readonly TestClient[],
  command: unknown,
  predicate: (room: RoomView) => boolean,
): Promise<RoomView[]> {
  sender.send(command)
  const views: RoomView[] = []
  for (const receiver of receivers) {
    views.push(await receiver.nextRoom(predicate))
  }
  return views
}

async function expectErrorFor(
  client: TestClient,
  command: unknown,
  code: ErrorCode,
): Promise<void> {
  client.send(command)
  const error = await client.nextError((candidate) => candidate.code === code)
  assert.equal(error.code, code, JSON.stringify(command))
}

function gameOf(view: RoomView): PlayerView {
  assert.ok(view.game, '房间应带有对局视图')
  return view.game
}

interface StartedGame {
  readonly code: string
  readonly clients: TestClient[]
  readonly tokens: string[]
  readonly views: RoomView[]
}

/** 建房、按顺序加入、全员准备并开局，返回按座位号排列的客户端与各自的开局视图。 */
async function setupPlaying(
  wsUrl: string,
  playerCount: number,
  options: { blankEnabled?: boolean } = {},
): Promise<StartedGame> {
  const { client: host, room: first } = await createRoomWithClient(wsUrl, {
    playerCount,
    blankEnabled: options.blankEnabled ?? true,
    nickname: '房主',
  })
  const clients: TestClient[] = [host]
  const tokens: string[] = [first.you.token]
  for (let seat = 2; seat <= playerCount; seat += 1) {
    const client = await connectTestClient(wsUrl)
    client.send({ type: 'joinRoom', code: first.code, nickname: `玩家${seat}号` })
    for (const existing of clients) {
      await existing.nextRoom((room) => room.players.length === seat)
    }
    const view = await client.nextRoom(
      (room) => room.players.length === seat && room.you.seat === seat,
    )
    clients.push(client)
    tokens.push(view.you.token)
  }

  for (let index = 0; index < playerCount; index += 1) {
    await sendAndCollect(
      clients[index],
      clients,
      { type: 'setReady', ready: true },
      (room) =>
        room.players[index]?.ready === true &&
        room.players.filter((player) => player.ready).length >= index + 1,
    )
  }

  const views = await sendAndCollect(
    host,
    clients,
    { type: 'startGame' },
    (room) => room.status === 'playing',
  )
  return { code: first.code, clients, tokens, views }
}

interface RoleLayout {
  readonly civilianWord: string
  readonly undercoverWord: string
  readonly civilianSeats: number[]
  readonly undercoverSeats: number[]
  readonly blankSeats: number[]
}

/**
 * 只从各座位自己的发牌视图推断阵营分布：
 * 多数词是平民词，另一个词是卧底词，空卡片是白板。3 人局没有白板。
 */
function analyzeReveal(views: readonly RoomView[]): RoleLayout {
  const wordsBySeat: Array<string[]> = []
  const blankSeats: number[] = []
  for (let index = 0; index < views.length; index += 1) {
    const game = gameOf(views[index])
    assert.equal(game.phase, 'reveal')
    const card = (game as RevealView).you.card
    if (card.kind === 'empty') {
      blankSeats.push(index + 1)
      wordsBySeat.push([])
    } else {
      assert.equal(card.words.length, 1)
      wordsBySeat.push([...card.words])
    }
  }
  const counts = new Map<string, number>()
  for (const words of wordsBySeat) {
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1)
  }
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1])
  assert.equal(sorted.length, 2, '应该恰好有两个不同的词')
  assert.ok(sorted[0][1] > sorted[1][1], '平民词人数应多于卧底词人数')
  const civilianWord = sorted[0][0]
  const undercoverWord = sorted[1][0]
  const civilianSeats: number[] = []
  const undercoverSeats: number[] = []
  wordsBySeat.forEach((words, index) => {
    if (words.includes(civilianWord)) civilianSeats.push(index + 1)
    else if (words.includes(undercoverWord)) undercoverSeats.push(index + 1)
  })
  return {
    civilianWord,
    undercoverWord,
    civilianSeats: civilianSeats.sort((a, b) => a - b),
    undercoverSeats: undercoverSeats.sort((a, b) => a - b),
    blankSeats: blankSeats.sort((a, b) => a - b),
  }
}

/** 结算前：任何座位的视图都不应出现自己没有拿到的另一个词。 */
function assertNoOtherWordBeforeResult(
  view: RoomView,
  layout: RoleLayout,
  phaseLabel: string,
): void {
  const serialized = JSON.stringify(gameOf(view))
  const seat = view.you.seat
  if (layout.civilianSeats.includes(seat)) {
    assert.equal(serialized.includes(layout.undercoverWord), false, `${phaseLabel}: ${seat} 号不应看到卧底词`)
  } else if (layout.undercoverSeats.includes(seat)) {
    assert.equal(serialized.includes(layout.civilianWord), false, `${phaseLabel}: ${seat} 号不应看到平民词`)
  } else {
    assert.equal(serialized.includes(layout.civilianWord), false, `${phaseLabel}: 白板不应看到平民词`)
    assert.equal(serialized.includes(layout.undercoverWord), false, `${phaseLabel}: 白板不应看到卧底词`)
  }
}

function votesToEliminate(alive: readonly number[], target: number): Array<[number, number]> {
  const fallback = alive.find((seat) => seat !== target)
  assert.ok(fallback !== undefined)
  return alive.map((voter) => [voter, voter === target ? fallback : target])
}

/** 同时发出多张选票并等所有客户端收到最终广播（跳过中间的“已投 x/n”快照）。 */
async function castVotesAndWait(
  clients: readonly TestClient[],
  votes: ReadonlyArray<readonly [number, number]>,
  predicate: (room: RoomView) => boolean,
): Promise<RoomView[]> {
  for (const [voter, target] of votes) {
    clients[voter - 1].send({ type: 'castVote', target })
  }
  const views: RoomView[] = []
  for (const client of clients) views.push(await client.nextRoom(predicate))
  return views
}

/** 所有客户端都确认词语，并等到各自收到进入发言阶段的快照。 */
async function confirmAll(clients: readonly TestClient[]): Promise<RoomView[]> {
  for (const client of clients) {
    client.send({ type: 'confirmWord' })
  }
  const views: RoomView[] = []
  for (const client of clients) {
    views.push(await client.nextRoom((room) => room.game?.phase === 'speech'))
  }
  return views
}

test('3 人局完整流程：确认 → 发言 → 投票出卧底 → 结算 → 下一局换词', async () => {
  await withServer(async ({ wsUrl }) => {
    const { clients, views } = await setupPlaying(wsUrl, 3)
    const [c1, c2, c3] = clients
    try {
      // 开局发牌：每人只看到自己的词，3 人局没有白板
      const layout = analyzeReveal(views)
      assert.equal(layout.blankSeats.length, 0)
      assert.equal(layout.undercoverSeats.length, 1)
      assert.equal(layout.civilianSeats.length, 2)
      const undercoverSeat = layout.undercoverSeats[0]
      const firstWordSet = [layout.civilianWord, layout.undercoverWord].sort()
      for (let index = 0; index < views.length; index += 1) {
        const game = gameOf(views[index]) as RevealView
        assert.equal(game.you.confirmed, false)
        assert.equal(game.confirmedCount, 0)
        assertNoOtherWordBeforeResult(views[index], layout, 'reveal')
        assert.equal(views[index].you.seat, index + 1)
      }

      // 确认词语：逐个广播确认进度
      let round = await sendAndCollect(
        c1,
        clients,
        { type: 'confirmWord' },
        (room) => room.game?.phase === 'reveal' && (room.game as RevealView).confirmedCount === 1,
      )
      assert.deepEqual(
        round.map((view) => (view.game as RevealView).confirmedCount),
        [1, 1, 1],
      )
      assert.equal((round[0].game as RevealView).you.confirmed, true)
      assert.equal((round[1].game as RevealView).you.confirmed, false)
      await expectErrorFor(c1, { type: 'confirmWord' }, 'ALREADY_CONFIRMED')

      round = await sendAndCollect(
        c2,
        clients,
        { type: 'confirmWord' },
        (room) => room.game?.phase === 'reveal' && (room.game as RevealView).confirmedCount === 2,
      )
      assert.equal((round[1].game as RevealView).you.confirmed, true)
      assert.equal((round[2].game as RevealView).you.confirmed, false)

      const speechViews = (
        await sendAndCollect(c3, clients, { type: 'confirmWord' }, (room) => room.game?.phase === 'speech')
      ).map((view) => gameOf(view) as SpeechView)
      const speechAnnouncement = speechViews[0].speech
      assert.ok([1, 2, 3].includes(speechAnnouncement.startSeat))
      assert.ok(['clockwise', 'counterclockwise'].includes(speechAnnouncement.direction))
      for (let index = 0; index < speechViews.length; index += 1) {
        const game = speechViews[index]
        assert.equal(game.phase, 'speech')
        assert.equal(game.round, 1)
        // 只公布起点与方向，不泄露完整顺序或投票负责人字段
        assert.deepEqual(game.speech, speechAnnouncement)
        assert.deepEqual(Object.keys(game.speech).sort(), ['direction', 'startSeat'])
        assert.equal('order' in game.speech, false)
        assert.equal('starterSeat' in game, false)
        assert.equal('canBeginVoting' in game, false)
        assertNoOtherWordBeforeResult({ ...views[index], game }, layout, 'speech')
      }

      // 发言阶段：只有房主可以开始投票（即使房主已经出局也仍然可以操作）
      await expectErrorFor(c2, { type: 'beginVoting' }, 'NOT_HOST')
      await expectErrorFor(c3, { type: 'beginVoting' }, 'NOT_HOST')
      await expectErrorFor(c1, { type: 'confirmWord' }, 'WRONG_PHASE')

      const votingViews = (
        await sendAndCollect(c1, clients, { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')
      ).map((view) => gameOf(view) as VotingView)
      for (let index = 0; index < votingViews.length; index += 1) {
        const game = votingViews[index]
        assert.equal(game.round, 1)
        assert.deepEqual(game.candidates, [1, 2, 3].filter((seat) => seat !== index + 1))
        assert.equal(game.hasVoted, false)
        assert.equal(game.ballotsCast, 0)
        assert.equal(game.voterCount, 3)
        const serialized = JSON.stringify(game)
        assert.equal(serialized.includes('"ballots"'), false)
        assert.equal(serialized.includes('"target"'), false)
      }

      // 让所有人投给卧底（卧底自己投给别人），先单独投一票检查“已投 x/n”不泄露内容
      const votes = new Map<number, number>()
      for (const seat of [1, 2, 3]) {
        votes.set(seat, seat === undercoverSeat ? (undercoverSeat === 1 ? 2 : 1) : undercoverSeat)
      }
      const firstVoter = [1, 2, 3].find((seat) => seat !== undercoverSeat)!
      const afterOne = (
        await sendAndCollect(
          clients[firstVoter - 1],
          clients,
          { type: 'castVote', target: votes.get(firstVoter) },
          (room) => room.game?.phase === 'voting' && (room.game as VotingView).ballotsCast === 1,
        )
      ).map((view) => gameOf(view) as VotingView)
      for (let index = 0; index < afterOne.length; index += 1) {
        assert.equal(afterOne[index].ballotsCast, 1)
        assert.equal(afterOne[index].hasVoted, index + 1 === firstVoter)
        const serialized = JSON.stringify(afterOne[index])
        assert.equal(serialized.includes('"ballots"'), false)
        assert.equal(serialized.includes('"target"'), false)
      }
      await expectErrorFor(clients[firstVoter - 1], { type: 'castVote', target: 1 }, 'ALREADY_VOTED')
      const notVotedSeat = [1, 2, 3].find((seat) => seat !== firstVoter)!
      await expectErrorFor(clients[notVotedSeat - 1], { type: 'castVote', target: notVotedSeat }, 'SELF_VOTE')
      await expectErrorFor(clients[notVotedSeat - 1], { type: 'castVote', target: 99 }, 'INVALID_VOTE_TARGET')

      const remainingVotes = [1, 2, 3]
        .filter((seat) => seat !== firstVoter)
        .map((seat) => [seat, votes.get(seat)!] as const)
      const voteResultViews = await castVotesAndWait(clients, remainingVotes, (room) => {
        if (room.game?.phase !== 'voteResult') return false
        return (room.game as VoteResultView).result.ballots.length === 3
      })

      for (let index = 0; index < voteResultViews.length; index += 1) {
        const view = voteResultViews[index]
        const game = gameOf(view) as VoteResultView
        assert.equal(game.phase, 'voteResult')
        assert.equal(game.round, 1)
        assert.equal(game.result.outSeat, undercoverSeat)
        assert.equal(game.result.outRoleId, 'undercover')
        assert.equal(game.result.outRoleName, '卧底')
        assert.equal(game.result.tie, false)
        assert.deepEqual(game.result.topSeats, [undercoverSeat])
        assert.equal(game.result.voterCount, 3)
        assert.equal(game.result.ballots.length, 3)
        assert.equal(game.result.ballots.find((ballot) => ballot.voter === undercoverSeat)?.target, votes.get(undercoverSeat))
        assert.equal('starterSeat' in game, false)
        assert.equal('canContinue' in game, false)
        assert.ok(game.outcome)
        assert.equal(game.outcome.camp, 'good')
        assert.equal(game.outcome.reason, 'all-undercovers-out')
        assert.deepEqual(game.outcome.winners, layout.civilianSeats)
        assert.deepEqual(game.outcome.sideAwards, [])
        // 投票结果阶段仍不泄露两个词
        const resultJson = JSON.stringify(game.result)
        assert.equal(resultJson.includes(layout.civilianWord), false)
        assert.equal(resultJson.includes(layout.undercoverWord), false)
        assertNoOtherWordBeforeResult(view, layout, 'voteResult')
      }

      // 继续 / 查看结算：只有房主可以点（即使房主就是被投出的卧底也可以继续）
      await expectErrorFor(c2, { type: 'continueGame' }, 'NOT_HOST')
      await expectErrorFor(c3, { type: 'continueGame' }, 'NOT_HOST')
      const resultViews = (
        await sendAndCollect(
          c1,
          clients,
          { type: 'continueGame' },
          (room) => room.game?.phase === 'result',
        )
      ).map((view) => gameOf(view) as ResultView)

      for (let index = 0; index < resultViews.length; index += 1) {
        const game = resultViews[index]
        const seat = index + 1
        assert.equal(game.phase, 'result')
        assert.equal(game.round, 1)
        assert.equal(game.civilianWord, layout.civilianWord)
        assert.equal(game.undercoverWord, layout.undercoverWord)
        assert.equal(game.history.length, 1)
        assert.equal(game.history[0].outSeat, undercoverSeat)
        assert.equal(game.revealedPlayers.length, 3)
        assert.ok(game.outcome)
        assert.equal(game.outcome.camp, 'good')
        for (const revealed of game.revealedPlayers) {
          const expectedRole = layout.undercoverSeats.includes(revealed.seat)
            ? 'undercover'
            : 'civilian'
          assert.equal(revealed.roleId, expectedRole)
          assert.equal(revealed.won, layout.civilianSeats.includes(revealed.seat))
        }
        if (layout.civilianSeats.includes(seat)) {
          assert.equal(game.yourResult.won, true)
          assert.equal(game.yourResult.factionWon, true)
          assert.deepEqual(game.yourResult.sideAwards, [])
        } else {
          assert.equal(game.yourResult.won, false)
          assert.equal(game.yourResult.factionWon, false)
        }
        // 结算阶段才同时出现两个词
        const serialized = JSON.stringify(game)
        assert.ok(serialized.includes(layout.civilianWord))
        assert.ok(serialized.includes(layout.undercoverWord))
      }

      // 下一局：非房主不能开；房主开局后所有人重新回到发牌阶段并换了词对
      await expectErrorFor(c2, { type: 'nextGame' }, 'NOT_HOST')
      await expectErrorFor(c1, { type: 'continueGame' }, 'WRONG_PHASE')
      const secondGameViews = await sendAndCollect(
        c1,
        clients,
        { type: 'nextGame' },
        (room) => room.status === 'playing' && room.game?.phase === 'reveal',
      )
      const secondLayout = analyzeReveal(secondGameViews)
      assert.notDeepEqual(
        [secondLayout.civilianWord, secondLayout.undercoverWord].sort(),
        firstWordSet,
        '下一局应换一组词',
      )
      for (const view of secondGameViews) {
        const game = gameOf(view) as RevealView
        assert.equal(game.round, 0)
        assert.equal(game.you.confirmed, false)
        assert.equal(game.confirmedCount, 0)
      }
      // 发牌阶段不能直接开始下一局
      await expectErrorFor(c1, { type: 'nextGame' }, 'WRONG_PHASE')
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('3 人局平票：无人出局、不产生胜负；房主继续后进入第 2 轮发言', async () => {
  await withServer(async ({ wsUrl }) => {
    const { clients, views } = await setupPlaying(wsUrl, 3)
    const [c1, c2] = clients
    try {
      const layout = analyzeReveal(views)
      assert.equal(layout.undercoverSeats.length, 1)

      await confirmAll(clients)
      await sendAndCollect(c1, clients, { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')
      // 1→2、2→3、3→1：每人一票，三人平票
      const voteResultViews = await castVotesAndWait(
        clients,
        [
          [1, 2],
          [2, 3],
          [3, 1],
        ],
        (room) => room.game?.phase === 'voteResult',
      )
      for (let index = 0; index < voteResultViews.length; index += 1) {
        const game = gameOf(voteResultViews[index]) as VoteResultView
        assert.equal(game.result.tie, true)
        assert.deepEqual(game.result.topSeats, [1, 2, 3])
        assert.equal(game.result.outSeat, null)
        assert.equal(game.result.outRoleId, null)
        assert.equal(game.result.outRoleName, null)
        assert.ok(game.result.tally.every((entry) => entry.votes === 1))
        assert.equal(game.outcome, null)
        assert.ok(game.seats.every((seat) => seat.alive))
        assertNoOtherWordBeforeResult(voteResultViews[index], layout, 'tie-voteResult')
        assert.equal('starterSeat' in game, false)
        assert.equal('canContinue' in game, false)
      }

      await expectErrorFor(c2, { type: 'continueGame' }, 'NOT_HOST')
      const speechRoundTwo = (
        await sendAndCollect(c1, clients, { type: 'continueGame' }, (room) => room.game?.phase === 'speech')
      ).map((view) => gameOf(view) as SpeechView)
      const roundTwoSpeech = speechRoundTwo[0].speech
      assert.deepEqual(Object.keys(roundTwoSpeech).sort(), ['direction', 'startSeat'])
      for (const game of speechRoundTwo) {
        assert.equal(game.round, 2)
        assert.deepEqual(game.speech, roundTwoSpeech)
        assert.equal('order' in game.speech, false)
      }

      // 第 2 轮：正常投出一个人
      await sendAndCollect(c1, clients, { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')
      const roundTwoResult = await castVotesAndWait(
        clients,
        [
          [1, 2],
          [2, 1],
          [3, 1],
        ],
        (room) => room.game?.phase === 'voteResult' && (room.game as VoteResultView).result.round === 2,
      )
      for (const view of roundTwoResult) {
        const game = gameOf(view) as VoteResultView
        assert.equal(game.round, 2)
        assert.equal(game.result.round, 2)
        assert.equal(game.result.tie, false)
        assert.equal(game.result.outSeat, 1)
        assert.equal(game.seats[0].alive, false)
      }
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('5 人局卧底胜：逐轮投出平民 → 白板存活并列胜利 → 结算 → 房主结束对局回大厅', async () => {
  await withServer(async ({ wsUrl }) => {
    const { clients, views: openingViews } = await setupPlaying(wsUrl, 5, { blankEnabled: true })
    try {
      const layout = analyzeReveal(openingViews)
      assert.equal(layout.blankSeats.length, 1)
      assert.equal(layout.undercoverSeats.length, 1)
      assert.equal(layout.civilianSeats.length, 3)
      const undercoverSeat = layout.undercoverSeats[0]
      const blankSeat = layout.blankSeats[0]
      const civilians = layout.civilianSeats

      for (const view of openingViews) {
        assertNoOtherWordBeforeResult(view, layout, 'reveal')
      }

      await confirmAll(clients)
      let alive = [1, 2, 3, 4, 5]
      let round = 1
      let lastResultViews: RoomView[] = []

      for (let index = 0; index < civilians.length; index += 1) {
        const target = civilians[index]

        // 每轮发言结束后都由房主点击开始投票（房主即使已经出局也仍然可以操作）
        await sendAndCollect(
          clients[0],
          clients,
          { type: 'beginVoting' },
          (room) => room.game?.phase === 'voting' && (room.game as VotingView).round === round,
        )

        const votes = votesToEliminate(alive, target)
        if (index === 0) {
          // 第一轮先投一票，确认广播只显示进度、不泄露选票
          const [firstVoter, firstTarget] = votes[0]
          const afterOne = (
            await sendAndCollect(
              clients[firstVoter - 1],
              clients,
              { type: 'castVote', target: firstTarget },
              (room) => room.game?.phase === 'voting' && (room.game as VotingView).ballotsCast === 1,
            )
          ).map((view) => gameOf(view) as VotingView)
          for (let seatIndex = 0; seatIndex < afterOne.length; seatIndex += 1) {
            assert.equal(afterOne[seatIndex].ballotsCast, 1)
            assert.equal(afterOne[seatIndex].hasVoted, seatIndex + 1 === firstVoter)
            assert.equal(JSON.stringify(afterOne[seatIndex]).includes('"ballots"'), false)
          }
          const notVotedSeat = alive.find((seat) => seat !== firstVoter)!
          await expectErrorFor(
            clients[notVotedSeat - 1],
            { type: 'castVote', target: 6 },
            'INVALID_VOTE_TARGET',
          )
          const rest = votes.slice(1)
          lastResultViews = await castVotesAndWait(clients, rest, (room) => {
            if (room.game?.phase !== 'voteResult') return false
            const game = room.game as VoteResultView
            return game.round === round && game.result.ballots.length === alive.length
          })
        } else {
          lastResultViews = await castVotesAndWait(clients, votes, (room) => {
            if (room.game?.phase !== 'voteResult') return false
            const game = room.game as VoteResultView
            return game.round === round && game.result.ballots.length === alive.length
          })
        }

        alive = alive.filter((seat) => seat !== target)

        for (let seatIndex = 0; seatIndex < lastResultViews.length; seatIndex += 1) {
          const view = lastResultViews[seatIndex]
          const game = gameOf(view) as VoteResultView
          assert.equal(game.round, round)
          assert.equal(game.result.outSeat, target)
          assert.equal(game.result.outRoleId, 'civilian')
          assert.equal(game.result.outRoleName, '平民')
          assert.equal(game.result.tie, false)
          assert.equal('starterSeat' in game, false)
          assert.equal('canContinue' in game, false)
          assert.deepEqual(
            game.seats.filter((seat) => seat.alive).map((seat) => seat.seat),
            alive,
          )
          assertNoOtherWordBeforeResult(view, layout, `round-${round}-voteResult`)
          if (index < civilians.length - 1) {
            assert.equal(game.outcome, null)
          } else {
            assert.ok(game.outcome)
            assert.equal(game.outcome.camp, 'undercover')
            assert.equal(game.outcome.reason, 'undercovers-reached-parity')
            assert.deepEqual(
              game.outcome.sideAwards.map((award) => ({
                id: award.id,
                label: award.label,
                winners: award.winners,
              })),
              [{ id: 'blank-survival', label: '白板存活到终局', winners: [blankSeat] }],
            )
            assert.deepEqual(
              [...game.outcome.winners].sort((a, b) => a - b),
              [undercoverSeat, blankSeat].sort((a, b) => a - b),
            )
          }
        }

        if (index < civilians.length - 1) {
          // 只有房主可以继续，其他人收到 NOT_HOST
          await expectErrorFor(clients[1], { type: 'continueGame' }, 'NOT_HOST')
          const nextSpeech = (
            await sendAndCollect(
              clients[0],
              clients,
              { type: 'continueGame' },
              (room) => room.game?.phase === 'speech' && (room.game as SpeechView).round === round + 1,
            )
          ).map((view) => gameOf(view) as SpeechView)
          const nextAnnouncement = nextSpeech[0].speech
          assert.deepEqual(Object.keys(nextAnnouncement).sort(), ['direction', 'startSeat'])
          assert.ok(alive.includes(nextAnnouncement.startSeat), '发言起点必须是存活玩家')
          for (const game of nextSpeech) {
            assert.equal(game.round, round + 1)
            assert.deepEqual(game.speech, nextAnnouncement)
            assert.equal('order' in game.speech, false)
            assert.equal('starterSeat' in game, false)
            assert.equal('canBeginVoting' in game, false)
          }
          round += 1
        }
      }

      // 最终继续：非房主仍然不能操作；房主（即使本轮被投出）点击后进入结算
      await expectErrorFor(clients[1], { type: 'continueGame' }, 'NOT_HOST')
      const resultViews = (
        await sendAndCollect(
          clients[0],
          clients,
          { type: 'continueGame' },
          (room) => room.game?.phase === 'result',
        )
      ).map((view) => gameOf(view) as ResultView)

      for (let seatIndex = 0; seatIndex < resultViews.length; seatIndex += 1) {
        const game = resultViews[seatIndex]
        const seat = seatIndex + 1
        assert.equal(game.phase, 'result')
        assert.equal(game.round, 3)
        assert.equal(game.history.length, 3)
        assert.deepEqual(game.history.map((record) => record.round), [1, 2, 3])
        assert.deepEqual(game.history.map((record) => record.outSeat), civilians)
        assert.ok(game.history.every((record) => record.outRoleName === '平民'))
        assert.equal(game.civilianWord, layout.civilianWord)
        assert.equal(game.undercoverWord, layout.undercoverWord)
        assert.ok(game.outcome)
        assert.equal(game.outcome.camp, 'undercover')
        assert.deepEqual(game.outcome.sideAwards[0].winners, [blankSeat])

        const me = game.revealedPlayers.find((player) => player.seat === seat)!
        if (seat === undercoverSeat) {
          assert.equal(me.roleId, 'undercover')
          assert.equal(game.yourResult.won, true)
          assert.equal(game.yourResult.factionWon, true)
          assert.deepEqual(game.yourResult.sideAwards, [])
        } else if (seat === blankSeat) {
          assert.equal(me.roleId, 'blank')
          assert.deepEqual(me.words, [])
          assert.equal(game.yourResult.won, true)
          assert.equal(game.yourResult.factionWon, false)
          assert.equal(game.yourResult.sideAwards.length, 1)
          assert.equal(game.yourResult.sideAwards[0].id, 'blank-survival')
        } else {
          assert.equal(me.roleId, 'civilian')
          assert.equal(game.yourResult.won, false)
          assert.equal(game.yourResult.factionWon, false)
          assert.deepEqual(game.yourResult.sideAwards, [])
        }
        const serialized = JSON.stringify(game)
        assert.ok(serialized.includes(layout.civilianWord))
        assert.ok(serialized.includes(layout.undercoverWord))
      }

      // 结算阶段：开始投票、确认、继续都不是合法操作；非房主操作仍优先提示 NOT_HOST
      await expectErrorFor(clients[0], { type: 'beginVoting' }, 'WRONG_PHASE')
      await expectErrorFor(clients[1], { type: 'confirmWord' }, 'WRONG_PHASE')
      await expectErrorFor(clients[0], { type: 'continueGame' }, 'WRONG_PHASE')
      await expectErrorFor(clients[1], { type: 'continueGame' }, 'NOT_HOST')

      // 房主在结算页可以结束对局回到大厅（重置准备状态）
      const lobbyViews = await sendAndCollect(
        clients[0],
        clients,
        { type: 'abortGame' },
        (room) => room.status === 'lobby',
      )
      for (const view of lobbyViews) {
        assert.equal(view.game, null)
        assert.equal(view.status, 'lobby')
        assert.ok(view.players.every((player) => !player.ready))
      }
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('对局动作校验：阶段不对、自投、非法目标、非房主操作流程、离线时不能开下一局', async () => {
  await withServer(async ({ wsUrl }) => {
    // 开局前（大厅）所有对局动作都被拒绝
    const { client: lobbyHost, room: lobbyRoom } = await createRoomWithClient(wsUrl, {
      playerCount: 3,
      nickname: '房主',
    })
    for (const command of [
      { type: 'confirmWord' },
      { type: 'beginVoting' },
      { type: 'castVote', target: 2 },
      { type: 'continueGame' },
      { type: 'nextGame' },
    ]) {
      await expectErrorFor(lobbyHost, command, 'WRONG_STATUS')
    }
    lobbyHost.close()
    assert.ok(lobbyRoom.code.length === 6)

    const { clients, views } = await setupPlaying(wsUrl, 3)
    const [c1, c2, c3] = clients
    try {
      const layout = analyzeReveal(views)
      const undercoverSeat = layout.undercoverSeats[0]

      // 发牌阶段
      await expectErrorFor(c1, { type: 'beginVoting' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'castVote', target: 2 }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'continueGame' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'nextGame' }, 'WRONG_PHASE')
      await expectErrorFor(c2, { type: 'nextGame' }, 'NOT_HOST')

      await sendAndCollect(c1, clients, { type: 'confirmWord' }, (room) => room.game?.phase === 'reveal')
      await expectErrorFor(c1, { type: 'confirmWord' }, 'ALREADY_CONFIRMED')
      await sendAndCollect(
        c2,
        clients,
        { type: 'confirmWord' },
        (room) => room.game?.phase === 'reveal' && (room.game as RevealView).confirmedCount === 2,
      )
      await sendAndCollect(c3, clients, { type: 'confirmWord' }, (room) => room.game?.phase === 'speech')

      // 发言阶段
      await expectErrorFor(c1, { type: 'confirmWord' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'castVote', target: 2 }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'continueGame' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'nextGame' }, 'WRONG_PHASE')
      await expectErrorFor(c2, { type: 'beginVoting' }, 'NOT_HOST')
      await expectErrorFor(c3, { type: 'beginVoting' }, 'NOT_HOST')

      await sendAndCollect(c1, clients, { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')

      // 投票阶段
      await expectErrorFor(c1, { type: 'confirmWord' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'beginVoting' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'continueGame' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'nextGame' }, 'WRONG_PHASE')

      c1.send({ type: 'castVote', target: 1, requestId: 'self-vote' })
      const selfVote = await c1.nextError((error) => error.code === 'SELF_VOTE')
      assert.equal(selfVote.requestId, 'self-vote')
      await expectErrorFor(c1, { type: 'castVote', target: 1 }, 'SELF_VOTE')
      await expectErrorFor(c1, { type: 'castVote', target: 0 }, 'INVALID_VOTE_TARGET')
      await expectErrorFor(c1, { type: 'castVote', target: 99 }, 'INVALID_VOTE_TARGET')
      await expectErrorFor(c1, { type: 'castVote', target: '2' }, 'INVALID_VOTE_TARGET')

      // 非法操作后状态不变：1 号仍能正常投票
      const target = undercoverSeat === 1 ? 2 : undercoverSeat
      const afterOne = await sendAndCollect(
        c1,
        clients,
        { type: 'castVote', target },
        (room) => room.game?.phase === 'voting' && (room.game as VotingView).ballotsCast === 1,
      )
      assert.equal((afterOne[0].game as VotingView).hasVoted, true)
      await expectErrorFor(c1, { type: 'castVote', target: 2 }, 'ALREADY_VOTED')
      await expectErrorFor(c1, { type: 'nextGame' }, 'WRONG_PHASE')

      // 投完票：所有人投给卧底（卧底自己投别人），进入 voteResult
      for (const seat of [2, 3]) {
        const voteTarget =
          seat === undercoverSeat ? (undercoverSeat === 1 ? 2 : 1) : undercoverSeat
        clients[seat - 1].send({ type: 'castVote', target: voteTarget })
      }
      const voteResultViews: RoomView[] = []
      for (const client of clients) {
        voteResultViews.push(await client.nextRoom((room) => room.game?.phase === 'voteResult'))
      }
      assert.ok(voteResultViews.every((view) => view.game?.phase === 'voteResult'))

      await expectErrorFor(c1, { type: 'confirmWord' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'beginVoting' }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'castVote', target: 2 }, 'WRONG_PHASE')
      await expectErrorFor(c1, { type: 'nextGame' }, 'WRONG_PHASE')
      await expectErrorFor(c2, { type: 'continueGame' }, 'NOT_HOST')

      // 房主继续 → 结算（房主即使已经被投出也可以继续）
      await sendAndCollect(
        c1,
        clients,
        { type: 'continueGame' },
        (room) => room.game?.phase === 'result',
      )
      await expectErrorFor(c1, { type: 'continueGame' }, 'WRONG_PHASE')

      // 结算后：非房主不能开下一局；有人离线时房主也不能开下一局
      await expectErrorFor(c2, { type: 'nextGame' }, 'NOT_HOST')
      c3.close()
      await c1.nextRoom((room) => room.players[2].online === false)
      await c2.nextRoom((room) => room.players[2].online === false)
      await expectErrorFor(c1, { type: 'nextGame' }, 'PLAYER_OFFLINE')

      // 有人离线时房主仍可以结束对局回到大厅（在线玩家收到大厅快照）
      const lobbyViews = await sendAndCollect(
        c1,
        [c1, c2],
        { type: 'abortGame' },
        (room) => room.status === 'lobby',
      )
      assert.ok(lobbyViews.every((view) => view.game === null))
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('对局中断线重连：回到原来的阶段、相同的发言起点与方向、自己的视图', async () => {
  await withServer(async ({ wsUrl }) => {
    const { clients, tokens } = await setupPlaying(wsUrl, 3)
    const [c1, c2, c3] = clients
    try {
      const revealViews = [c1, c2, c3].map((client) => client.rooms[client.rooms.length - 1])
      const layout = analyzeReveal(revealViews)
      assert.equal(layout.undercoverSeats.length, 1)

      // 全部确认进入发言
      for (const client of clients) {
        client.send({ type: 'confirmWord' })
      }
      const speechViews: RoomView[] = []
      for (const client of clients) {
        speechViews.push(await client.nextRoom((room) => room.game?.phase === 'speech'))
      }
      const speechBefore = (speechViews[0].game as SpeechView).speech

      // 2 号断线：其他人看到离线，但牌局与阶段不变
      c2.close()
      const offlineForHost = await c1.nextRoom((room) => room.players[1].online === false)
      await c3.nextRoom((room) => room.players[1].online === false)
      assert.equal(offlineForHost.game?.phase, 'speech')
      await expectErrorFor(c1, { type: 'confirmWord' }, 'WRONG_PHASE')

      // 2 号用令牌重连：拿回相同阶段、相同发言顺序，且仍然只看到自己的词
      const again = await connectTestClient(wsUrl)
      again.send({ type: 'rejoinRoom', code: offlineForHost.code, token: tokens[1] })
      await c1.nextRoom((room) => room.players[1].online === true)
      await c3.nextRoom((room) => room.players[1].online === true)
      const againView = await again.nextRoom((room) => room.players[1].online === true)
      assert.equal(againView.you.seat, 2)
      assert.equal(againView.game?.phase, 'speech')
      const speechGame = againView.game as SpeechView
      assert.equal(speechGame.round, 1)
      assert.deepEqual(speechGame.speech, speechBefore)
      assert.deepEqual(Object.keys(speechGame.speech).sort(), ['direction', 'startSeat'])
      assert.equal('order' in speechGame.speech, false)
      assert.equal('canBeginVoting' in speechGame, false)
      assertNoOtherWordBeforeResult(againView, layout, 'reconnected-speech')

      // 仍然可以正常继续游戏：1 号开始投票，2 号投出自己的一票
      await sendAndCollect(c1, [c1, again, c3], { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')
      const afterVote = await sendAndCollect(
        again,
        [c1, again, c3],
        { type: 'castVote', target: 3 },
        (room) => room.game?.phase === 'voting' && (room.game as VotingView).ballotsCast === 1,
      )
      assert.equal((afterVote[1].game as VotingView).hasVoted, true)
      again.close()
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('房主被投出后仍然可以开始投票和继续；普通玩家不能操作', async () => {
  // 5 人局里找一个让 1 号（房主）是平民的种子，这样第一轮把房主投出后游戏仍会继续。
  let seed = 1
  for (; seed <= 500; seed += 1) {
    const game = createGame(createSeededRng(seed), { playerCount: 5 })
    if (game.players.find((player) => player.seat === 1)?.roleId === 'civilian') break
  }
  assert.ok(seed <= 500)

  await withServer(
    async ({ wsUrl }) => {
      const { clients, views } = await setupPlaying(wsUrl, 5)
      const [c1, c2] = clients
      try {
        const layout = analyzeReveal(views)
        assert.ok(layout.civilianSeats.includes(1), '1 号房主应是平民')
        await confirmAll(clients)

        // 第一轮发言结束由房主开始投票
        await sendAndCollect(c1, clients, { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')

        // 所有人把房主投出（房主自己投 2 号）
        const roundOne = await castVotesAndWait(
          clients,
          [
            [1, 2],
            [2, 1],
            [3, 1],
            [4, 1],
            [5, 1],
          ],
          (room) => room.game?.phase === 'voteResult' && (room.game as VoteResultView).result.ballots.length === 5,
        )
        for (const view of roundOne) {
          const game = gameOf(view) as VoteResultView
          assert.equal(game.round, 1)
          assert.equal(game.result.outSeat, 1)
          assert.equal(game.result.outRoleId, 'civilian')
          assert.equal(game.outcome, null, '只出局一名平民，5 人局继续')
          assert.equal(game.seats[0].alive, false)
        }

        // 房主已经出局：仍然可以继续；普通玩家不能
        await expectErrorFor(c2, { type: 'continueGame' }, 'NOT_HOST')
        const speechRoundTwo = (
          await sendAndCollect(c1, clients, { type: 'continueGame' }, (room) => room.game?.phase === 'speech')
        ).map((view) => gameOf(view) as SpeechView)
        assert.ok(speechRoundTwo.every((game) => game.round === 2))
        assert.equal(speechRoundTwo[0].you.alive, false)

        await expectErrorFor(c2, { type: 'beginVoting' }, 'NOT_HOST')
        const votingRoundTwo = (
          await sendAndCollect(c1, clients, { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')
        ).map((view) => gameOf(view) as VotingView)
        for (let index = 0; index < votingRoundTwo.length; index += 1) {
          assert.equal(votingRoundTwo[index].round, 2)
          assert.equal(votingRoundTwo[index].ballotsCast, 0)
          if (index === 0) {
            assert.equal(votingRoundTwo[index].you.alive, false)
            assert.deepEqual(votingRoundTwo[index].candidates, [])
          } else {
            assert.equal(votingRoundTwo[index].candidates.includes(1), false, '不能投给已出局的房主')
          }
        }
      } finally {
        for (const client of clients) client.close()
      }
    },
    { rngFactory: () => createSeededRng(seed) },
  )
})

test('房主离线顺延：新一任房主控制开始投票和继续，原房主重连后失去房主权限', async () => {
  await withServer(async ({ wsUrl }) => {
    const { clients, tokens } = await setupPlaying(wsUrl, 3)
    const [c1, c2, c3] = clients
    try {
      await confirmAll(clients)

      // 房主 1 号离线：房主顺延给编号最小的在线玩家 2 号
      c1.close()
      const newHostView = await c2.nextRoom(
        (room) => room.hostSeat === 2 && room.players[0].online === false,
      )
      await c3.nextRoom((room) => room.hostSeat === 2 && room.players[0].online === false)
      assert.equal(newHostView.you.host, true)
      assert.equal(newHostView.game?.phase, 'speech')

      // 新房主 2 号可以开始投票
      await sendAndCollect(c2, [c2, c3], { type: 'beginVoting' }, (room) => room.game?.phase === 'voting')

      // 原房主重连：回到 1 号座位，但不再是房主
      const oldHost = await connectTestClient(wsUrl)
      oldHost.send({ type: 'rejoinRoom', code: newHostView.code, token: tokens[0] })
      await c2.nextRoom((room) => room.players[0].online === true)
      await c3.nextRoom((room) => room.players[0].online === true)
      const oldHostView = await oldHost.nextRoom((room) => room.players[0].online === true)
      assert.equal(oldHostView.you.host, false)
      assert.equal(oldHostView.hostSeat, 2)
      assert.equal(oldHostView.players[1].isHost, true)

      // 三人各得一票，平票进入 voteResult
      const voteResultViews = await castVotesAndWait(
        [oldHost, c2, c3],
        [
          [1, 2],
          [2, 3],
          [3, 1],
        ],
        (room) => room.game?.phase === 'voteResult',
      )
      for (const view of voteResultViews) {
        const game = gameOf(view) as VoteResultView
        assert.equal(game.result.tie, true)
        assert.equal(game.outcome, null)
      }

      // 原房主不能继续；新一任房主 2 号可以继续
      await expectErrorFor(oldHost, { type: 'continueGame' }, 'NOT_HOST')
      const nextSpeech = await sendAndCollect(
        c2,
        [oldHost, c2, c3],
        { type: 'continueGame' },
        (room) => room.game?.phase === 'speech',
      )
      for (const view of nextSpeech) {
        const game = gameOf(view) as SpeechView
        assert.equal(game.round, 2)
        assert.equal((view.game as SpeechView).you.seat, view.you.seat)
      }
      await expectErrorFor(oldHost, { type: 'beginVoting' }, 'NOT_HOST')

      oldHost.close()
    } finally {
      for (const client of clients) client.close()
    }
  })
})
