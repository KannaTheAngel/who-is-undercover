import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getVoteCandidates,
  resolveVoteRound,
  type Ballot,
  type PlayerState,
  type SeatId,
} from '../index.ts'

function makePlayers(count: number, eliminated: readonly SeatId[] = []): PlayerState[] {
  return Array.from({ length: count }, (_, index) => {
    const seat = index + 1
    return {
      seat,
      roleId: seat === 1 ? 'undercover' : seat === count ? 'blank' : 'civilian',
      alive: !eliminated.includes(seat),
      confirmed: true,
      words: [],
    }
  })
}

test('候选人：存活且不是自己的玩家；已出局玩家没有候选人', () => {
  const players = makePlayers(5, [2, 4])
  assert.deepEqual(getVoteCandidates(players, 1), [3, 5])
  assert.deepEqual(getVoteCandidates(players, 3), [1, 5])
  assert.deepEqual(getVoteCandidates(players, 2), [])
  assert.deepEqual(getVoteCandidates(players, 4), [])
  assert.deepEqual(getVoteCandidates(players, 99), [])
})

test('唯一最高票：该玩家出局，记录得票、明细和出局身份，不修改原状态', () => {
  const players = makePlayers(5)
  // 2 号拿到 3 票：1→2、3→2、4→2、5→3，2 号自己投 1
  const ballots: Ballot[] = [
    { voter: 5, target: 3 },
    { voter: 3, target: 2 },
    { voter: 1, target: 2 },
    { voter: 4, target: 2 },
    { voter: 2, target: 1 },
  ]
  const { record, players: after } = resolveVoteRound(1, players, ballots)

  assert.deepEqual(record, {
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
    outRoleId: 'civilian',
    tie: false,
  })
  assert.deepEqual(
    after.map((player) => player.alive),
    [true, false, true, true, true],
  )
  // 原状态不被修改
  assert.ok(players.every((player) => player.alive))
  // 出局者词语仍然保留在完整真相里，结算前由视图裁剪掉
  assert.equal(after[1].roleId, 'civilian')
})

test('平票（两人并列最高）：无人出局，outSeat 和 outRoleId 为空，存活状态不变', () => {
  const players = makePlayers(5)
  // 1 号和 2 号各 2 票，3 号 1 票，4/5 号 0 票
  const ballots: Ballot[] = [
    { voter: 1, target: 2 },
    { voter: 2, target: 1 },
    { voter: 3, target: 2 },
    { voter: 4, target: 1 },
    { voter: 5, target: 3 },
  ]
  const { record, players: after } = resolveVoteRound(2, players, ballots)
  assert.equal(record.round, 2)
  assert.equal(record.voterCount, 5)
  assert.deepEqual(record.tally, [
    { seat: 1, votes: 2 },
    { seat: 2, votes: 2 },
    { seat: 3, votes: 1 },
    { seat: 4, votes: 0 },
    { seat: 5, votes: 0 },
  ])
  assert.deepEqual(record.topSeats, [1, 2])
  assert.equal(record.tie, true)
  assert.equal(record.outSeat, null)
  assert.equal(record.outRoleId, null)
  assert.ok(after.every((player) => player.alive))
  assert.notEqual(after, players)
})

test('全员各得一票也是平票：无人出局', () => {
  const players = makePlayers(4)
  const ballots: Ballot[] = [
    { voter: 1, target: 2 },
    { voter: 2, target: 1 },
    { voter: 3, target: 4 },
    { voter: 4, target: 3 },
  ]
  const { record, players: after } = resolveVoteRound(1, players, ballots)
  assert.deepEqual(record.topSeats, [1, 2, 3, 4])
  assert.equal(record.tie, true)
  assert.equal(record.outSeat, null)
  assert.ok(after.every((player) => player.alive))
})

test('已出局玩家不在候选人和得票统计中', () => {
  const players = makePlayers(5, [2, 4])
  const ballots: Ballot[] = [
    { voter: 1, target: 3 },
    { voter: 3, target: 1 },
    { voter: 5, target: 3 },
  ]
  const { record, players: after } = resolveVoteRound(2, players, ballots)
  assert.equal(record.voterCount, 3)
  assert.deepEqual(record.tally, [
    { seat: 1, votes: 1 },
    { seat: 3, votes: 2 },
    { seat: 5, votes: 0 },
  ])
  assert.deepEqual(record.topSeats, [3])
  assert.equal(record.outSeat, 3)
  assert.equal(record.outRoleId, 'civilian')
  assert.deepEqual(
    after.map((player) => player.alive),
    [true, false, false, false, true],
  )
})

test('例外情况：没有存活玩家或选票目标不在候选人中会直接报错', () => {
  assert.throws(() => resolveVoteRound(1, makePlayers(3, [1, 2, 3]), []))
  assert.throws(() =>
    resolveVoteRound(1, makePlayers(3), [{ voter: 1, target: 99 }]),
  )
  assert.throws(() =>
    resolveVoteRound(1, makePlayers(3, [2]), [{ voter: 1, target: 2 }]),
  )
})
