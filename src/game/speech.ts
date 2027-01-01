import { randomInt, type Rng } from './random.ts'
import type { SeatId, SpeakingDirection, SpeechOrder } from './state.ts'

/**
 * 负责点击“开始投票”的座位：1 号存活时是 1 号，
 * 否则是存活玩家里编号最小的人（等价于存活座位中的最小号）。
 */
export function getVotingStarter(alive: readonly SeatId[]): SeatId {
  if (alive.length === 0) {
    throw new Error('没有存活的玩家')
  }
  return Math.min(...alive)
}

/**
 * 随机选出发言起始座位与方向：
 * - 顺时针按座位号递增（1 → 2 → 3 → 1）；
 * - 逆时针按座位号递减（1 → 3 → 2 → 1）；
 * 只排列存活玩家，绕回时自动跳过已出局玩家。
 */
export function buildSpeechOrder(alive: readonly SeatId[], rng: Rng): SpeechOrder {
  if (alive.length === 0) {
    throw new Error('没有存活的玩家，无法生成发言顺序')
  }
  if (alive.some((seat) => !Number.isInteger(seat) || seat < 1)) {
    throw new Error('存活座位必须是正整数')
  }
  const seats = [...alive].sort((a, b) => a - b)
  if (new Set(seats).size !== seats.length) {
    throw new Error('存活座位不能重复')
  }

  const startIndex = randomInt(rng, seats.length)
  const direction: SpeakingDirection =
    randomInt(rng, 2) === 0 ? 'clockwise' : 'counterclockwise'
  const step = direction === 'clockwise' ? 1 : -1

  const order: SeatId[] = []
  for (let offset = 0; offset < seats.length; offset += 1) {
    const index = (((startIndex + step * offset) % seats.length) + seats.length) % seats.length
    order.push(seats[index])
  }
  return { startSeat: seats[startIndex], direction, order }
}
