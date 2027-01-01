import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WORD_PAIRS,
  createSeededRng,
  pickWordPair,
  validateWordPairs,
  type WordPair,
} from '../index.ts'
import { expectRuleError } from './helpers.ts'

test('内置词库至少 100 对：ID 唯一、每对两个不同的非空词、没有重复词对', () => {
  assert.ok(WORD_PAIRS.length >= 100, `词库只有 ${WORD_PAIRS.length} 对`)
  validateWordPairs(WORD_PAIRS)

  for (const pair of WORD_PAIRS) {
    assert.equal(pair.words.length, 2)
    assert.notEqual(pair.words[0].trim(), pair.words[1].trim())
    assert.ok(pair.words[0].trim().length > 0)
    assert.ok(pair.words[1].trim().length > 0)
  }
})

test('validateWordPairs 拒绝非法词库', () => {
  const invalidBanks: WordPair[][] = [
    [],
    [
      { id: 'a', words: ['牛奶', '豆浆'] },
      { id: 'a', words: ['可乐', '雪碧'] },
    ],
    [{ id: '', words: ['牛奶', '豆浆'] }],
    [{ id: 'a', words: ['牛奶', '牛奶'] }],
    [{ id: 'a', words: ['牛奶', ''] }],
    [{ id: 'a', words: ['牛奶', '   '] }],
    [
      { id: 'a', words: ['牛奶', '豆浆'] },
      { id: 'b', words: ['豆浆', '牛奶'] },
    ],
  ]
  for (const pairs of invalidBanks) {
    expectRuleError('INVALID_WORD_PAIRS', () => validateWordPairs(pairs))
  }
})

test('pickWordPair 随机决定哪一个是平民词，两个方向都会出现', () => {
  const pairs: WordPair[] = [{ id: 'a', words: ['牛奶', '豆浆'] }]
  const rng = createSeededRng(2027)
  const seenCivilianWords = new Set<string>()
  for (let index = 0; index < 80; index += 1) {
    const picked = pickWordPair(pairs, rng)
    assert.equal(picked.pair.id, 'a')
    assert.notEqual(picked.civilianWord, picked.undercoverWord)
    assert.deepEqual(
      new Set([picked.civilianWord, picked.undercoverWord]),
      new Set(['牛奶', '豆浆']),
    )
    seenCivilianWords.add(picked.civilianWord)
  }
  assert.deepEqual([...seenCivilianWords].sort(), ['牛奶', '豆浆'])
})

test('pickWordPair 优先避开排除的词对，全部排除时退回完整词库', () => {
  const pairs: WordPair[] = [
    { id: 'a', words: ['甲', '乙'] },
    { id: 'b', words: ['丙', '丁'] },
    { id: 'c', words: ['戊', '己'] },
  ]
  for (let seed = 1; seed <= 30; seed += 1) {
    const picked = pickWordPair(pairs, createSeededRng(seed), ['a', 'b'])
    assert.equal(picked.pair.id, 'c')
  }

  const fallbackIds = new Set<string>()
  for (let seed = 1; seed <= 60; seed += 1) {
    fallbackIds.add(
      pickWordPair(pairs, createSeededRng(seed), ['a', 'b', 'c']).pair.id,
    )
  }
  assert.deepEqual([...fallbackIds].sort(), ['a', 'b', 'c'])
})

test('pickWordPair 对非法词库抛出规则错误', () => {
  expectRuleError('INVALID_WORD_PAIRS', () =>
    pickWordPair([], createSeededRng(1)),
  )
})
