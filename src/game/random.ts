/** 返回 [0, 1) 区间浮点数的随机源。 */
export type Rng = () => number

/** mulberry32：给定种子后产生可复现的随机数序列，用于洗牌、选词和发言顺序。 */
export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

export function randomInt(rng: Rng, maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError('maxExclusive 必须是正整数')
  }
  return Math.floor(rng() * maxExclusive)
}

/** 返回洗牌后的新数组，不修改传入数组。 */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = randomInt(rng, i + 1)
    const current = result[i]
    result[i] = result[j]
    result[j] = current
  }
  return result
}
