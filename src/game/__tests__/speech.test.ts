import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSpeechOrder,
  createSeededRng,
  getVotingStarter,
  type Rng,
  type SeatId,
  type SpeakingDirection,
} from '../index.ts'

function expectedOrder(
  alive: readonly SeatId[],
  startSeat: SeatId,
  direction: SpeakingDirection,
): SeatId[] {
  const seats = [...alive].sort((a, b) => a - b)
  const startIndex = seats.indexOf(startSeat)
  const step = direction === 'clockwise' ? 1 : -1
  return seats.map(
    (_, offset) => seats[(((startIndex + step * offset) % seats.length) + seats.length) % seats.length],
  )
}

function sequenceRng(values: readonly number[]): Rng {
  let index = 0
  return () => {
    const value = values[index % values.length]
    index += 1
    return value
  }
}

test('开始投票负责人：1 号存活时是 1 号，否则是存活玩家里编号最小的人', () => {
  assert.equal(getVotingStarter([1, 2, 3, 4, 5]), 1)
  assert.equal(getVotingStarter([2, 3, 4, 5]), 2)
  assert.equal(getVotingStarter([4, 2, 5]), 2)
  assert.equal(getVotingStarter([3]), 3)
  assert.throws(() => getVotingStarter([]))
})

test('5 名存活玩家：发言顺序是完整排列，方向与起点正确，且起点和方向都会随机', () => {
  const alive = [1, 2, 3, 4, 5]
  const starts = new Set<number>()
  const directions = new Set<SpeakingDirection>()
  for (let seed = 1; seed <= 120; seed += 1) {
    const speech = buildSpeechOrder(alive, createSeededRng(seed))
    assert.equal(speech.order.length, 5)
    assert.deepEqual([...speech.order].sort((a, b) => a - b), alive)
    assert.equal(speech.order[0], speech.startSeat)
    assert.deepEqual(speech.order, expectedOrder(alive, speech.startSeat, speech.direction))
    starts.add(speech.startSeat)
    directions.add(speech.direction)
  }
  assert.deepEqual([...starts].sort((a, b) => a - b), alive)
  assert.deepEqual([...directions].sort(), ['clockwise', 'counterclockwise'])
})

test('有人出局时自动跳过：顺时针和逆时针都按存活座位绕回', () => {
  const alive = [1, 3, 4, 6]
  const starts = new Set<number>()
  const directions = new Set<SpeakingDirection>()
  for (let seed = 1; seed <= 120; seed += 1) {
    const speech = buildSpeechOrder(alive, createSeededRng(seed))
    assert.deepEqual([...speech.order].sort((a, b) => a - b), alive)
    assert.deepEqual(speech.order, expectedOrder(alive, speech.startSeat, speech.direction))
    assert.equal(speech.order.includes(2), false)
    assert.equal(speech.order.includes(5), false)
    starts.add(speech.startSeat)
    directions.add(speech.direction)
  }
  assert.deepEqual([...starts].sort((a, b) => a - b), alive)
  assert.deepEqual([...directions].sort(), ['clockwise', 'counterclockwise'])

  // 明确检查从 3 号开始：顺时针 3→4→6→1，逆时针 3→1→6→4
  const clockwise = buildSpeechOrder(alive, sequenceRng([0.3, 0]))
  assert.deepEqual(clockwise, {
    startSeat: 3,
    direction: 'clockwise',
    order: [3, 4, 6, 1],
  })
  const counterclockwise = buildSpeechOrder(alive, sequenceRng([0.3, 0.9]))
  assert.deepEqual(counterclockwise, {
    startSeat: 3,
    direction: 'counterclockwise',
    order: [3, 1, 6, 4],
  })
})

test('固定随机值可以精确控制起点与方向', () => {
  const alive = [2, 4, 5]
  assert.deepEqual(buildSpeechOrder(alive, sequenceRng([0, 0])), {
    startSeat: 2,
    direction: 'clockwise',
    order: [2, 4, 5],
  })
  assert.deepEqual(buildSpeechOrder(alive, sequenceRng([0, 0.99])), {
    startSeat: 2,
    direction: 'counterclockwise',
    order: [2, 5, 4],
  })
  assert.deepEqual(buildSpeechOrder(alive, sequenceRng([0.99, 0])), {
    startSeat: 5,
    direction: 'clockwise',
    order: [5, 2, 4],
  })
  assert.deepEqual(buildSpeechOrder(alive, sequenceRng([0.99, 0.99])), {
    startSeat: 5,
    direction: 'counterclockwise',
    order: [5, 4, 2],
  })
})

test('单个存活玩家也能生成顺序；非法存活列表会被拒绝', () => {
  assert.deepEqual(buildSpeechOrder([3], sequenceRng([0, 0])), {
    startSeat: 3,
    direction: 'clockwise',
    order: [3],
  })
  assert.throws(() => buildSpeechOrder([], createSeededRng(1)))
  assert.throws(() => buildSpeechOrder([1, 1, 2], createSeededRng(1)))
  assert.throws(() => buildSpeechOrder([0, 1], createSeededRng(1)))
  assert.throws(() => buildSpeechOrder([1.5, 2], createSeededRng(1)))
})

test('生成发言顺序不会修改传入的存活座位数组', () => {
  const alive = [5, 2, 4]
  buildSpeechOrder(alive, createSeededRng(1))
  assert.deepEqual(alive, [5, 2, 4])
})
