import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BLANK_SURVIVAL_RULE,
  DEFAULT_ROLES,
  WORD_PAIRS,
  buildRoleRegistry,
  createGame,
  createSeededRng,
  getBaseRoleCounts,
  type GameOptions,
  type RoleCount,
  type RoleDefinition,
  type WordPair,
} from '../index.ts'
import { expectRuleError } from './helpers.ts'

const EXPECTED_TABLE: Record<number, readonly [civilian: number, undercover: number, blank: number]> = {
  3: [2, 1, 0],
  4: [3, 1, 0],
  5: [3, 1, 1],
  6: [3, 2, 1],
  7: [4, 2, 1],
  8: [5, 2, 1],
  9: [5, 3, 1],
  10: [6, 3, 1],
  11: [7, 3, 1],
  12: [7, 4, 1],
}

test('3–12 人的默认角色配置符合约定表', () => {
  for (let playerCount = 3; playerCount <= 12; playerCount += 1) {
    const counts = getBaseRoleCounts(playerCount)
    const [civilian, undercover, blank] = EXPECTED_TABLE[playerCount]
    assert.deepEqual(counts, { civilian, undercover, blank })
    assert.equal(counts.civilian + counts.undercover + counts.blank, playerCount)
    assert.equal(counts.undercover, Math.floor(playerCount / 3))
    assert.equal(counts.blank, playerCount >= 5 ? 1 : 0)
  }
})

test('关闭白板后名额全部给平民；3–4 人本来就没有白板', () => {
  for (let playerCount = 3; playerCount <= 12; playerCount += 1) {
    const counts = getBaseRoleCounts(playerCount, { blankEnabled: false })
    const [, undercover] = EXPECTED_TABLE[playerCount]
    assert.equal(counts.blank, 0)
    assert.equal(counts.undercover, undercover)
    assert.equal(counts.civilian, playerCount - undercover)
    if (playerCount <= 4) {
      assert.deepEqual(
        getBaseRoleCounts(playerCount, { blankEnabled: true }),
        getBaseRoleCounts(playerCount, { blankEnabled: false }),
      )
    }
  }
})

test('非法玩家人数抛出 INVALID_PLAYER_COUNT', () => {
  for (const bad of [0, 2, 13, 3.5, -1, Number.NaN]) {
    expectRuleError('INVALID_PLAYER_COUNT', () => getBaseRoleCounts(bad))
    expectRuleError('INVALID_PLAYER_COUNT', () =>
      createGame(createSeededRng(1), { playerCount: bad }),
    )
  }
})

test('createGame 按人数表发牌：角色数量、座位、词语和初始状态都正确', () => {
  for (let playerCount = 3; playerCount <= 12; playerCount += 1) {
    const [civilian, undercover, blank] = EXPECTED_TABLE[playerCount]
    for (let seed = 1; seed <= 4; seed += 1) {
      const state = createGame(createSeededRng(seed * 100 + playerCount), { playerCount })
      assert.equal(state.phase, 'reveal')
      assert.equal(state.round, 0)
      assert.deepEqual(state.history, [])
      assert.equal(state.playerCount, playerCount)
      assert.deepEqual(
        state.players.map((player) => player.seat),
        Array.from({ length: playerCount }, (_, index) => index + 1),
      )
      assert.ok(state.players.every((player) => player.alive && !player.confirmed))

      const actualCounts = new Map<string, number>()
      for (const player of state.players) {
        actualCounts.set(player.roleId, (actualCounts.get(player.roleId) ?? 0) + 1)
      }
      assert.equal(actualCounts.get('civilian'), civilian)
      assert.equal(actualCounts.get('undercover'), undercover)
      assert.equal(actualCounts.get('blank') ?? 0, blank)

      assert.notEqual(state.civilianWord, state.undercoverWord)
      const pair = WORD_PAIRS.find((candidate) => candidate.id === state.wordPairId)
      assert.ok(pair, `找不到词对 ${state.wordPairId}`)
      assert.deepEqual(
        new Set([state.civilianWord, state.undercoverWord]),
        new Set(pair.words),
      )

      for (const player of state.players) {
        const role = state.roles[player.roleId]
        if (role.wordAccess === 'civilian') {
          assert.deepEqual(player.words, [state.civilianWord])
        } else if (role.wordAccess === 'undercover') {
          assert.deepEqual(player.words, [state.undercoverWord])
        } else if (role.wordAccess === 'none') {
          assert.deepEqual(player.words, [])
        } else {
          assert.fail(`首版默认角色不应出现 wordAccess=${role.wordAccess}`)
        }
      }
    }
  }
})

test('blankEnabled=false 时不发白板，平民多一名', () => {
  for (let playerCount = 5; playerCount <= 12; playerCount += 1) {
    const state = createGame(createSeededRng(7 + playerCount), {
      playerCount,
      blankEnabled: false,
    })
    assert.equal(state.players.some((player) => player.roleId === 'blank'), false)
    assert.equal(
      state.players.filter((player) => player.roleId === 'civilian').length,
      playerCount - Math.floor(playerCount / 3),
    )
    assert.equal(
      state.players.filter((player) => player.roleId === 'undercover').length,
      Math.floor(playerCount / 3),
    )
  }
})

test('角色分配、白板位置和平民词方向都是随机的', () => {
  const undercoverSeats = new Set<number>()
  const blankSeats = new Set<number>()
  const civilianWords = new Set<string>()
  const bank = [WORD_PAIRS[0]]
  for (let seed = 1; seed <= 300; seed += 1) {
    const state = createGame(createSeededRng(seed), {
      playerCount: 5,
      wordPairs: bank,
    })
    undercoverSeats.add(state.players.find((player) => player.roleId === 'undercover')!.seat)
    blankSeats.add(state.players.find((player) => player.roleId === 'blank')!.seat)
    civilianWords.add(state.civilianWord)
  }
  assert.deepEqual([...undercoverSeats].sort(), [1, 2, 3, 4, 5])
  assert.deepEqual([...blankSeats].sort(), [1, 2, 3, 4, 5])
  assert.deepEqual([...civilianWords].sort(), [...bank[0].words].sort())
})

test('上一局用过的词对会被避开，全部避开时退回完整词库', () => {
  const bank: WordPair[] = [
    { id: 'p1', words: ['甲', '乙'] },
    { id: 'p2', words: ['丙', '丁'] },
  ]
  const first = createGame(createSeededRng(3), { playerCount: 5, wordPairs: bank })
  const otherId = first.wordPairId === 'p1' ? 'p2' : 'p1'
  for (let seed = 1; seed <= 20; seed += 1) {
    const next = createGame(createSeededRng(seed), {
      playerCount: 5,
      wordPairs: bank,
      excludeWordPairIds: [first.wordPairId],
    })
    assert.equal(next.wordPairId, otherId)
  }

  const fallbackIds = new Set<string>()
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = createGame(createSeededRng(seed), {
      playerCount: 5,
      wordPairs: bank,
      excludeWordPairIds: ['p1', 'p2'],
    })
    fallbackIds.add(next.wordPairId)
  }
  assert.deepEqual([...fallbackIds].sort(), ['p1', 'p2'])
})

test('默认附加胜利规则只有“白板存活到终局”，可被替换', () => {
  const defaultGame = createGame(createSeededRng(1), { playerCount: 5 })
  assert.deepEqual(
    defaultGame.sideAwardRules.map((rule) => rule.id),
    [BLANK_SURVIVAL_RULE.id],
  )
  const customGame = createGame(createSeededRng(1), {
    playerCount: 5,
    sideAwardRules: [],
  })
  assert.deepEqual(customGame.sideAwardRules, [])
})

test('扩展角色示例：自定义“天使”看到两个词，且两个词的显示顺序随机', () => {
  const angel: RoleDefinition = {
    id: 'angel',
    name: '天使',
    camp: 'good',
    wordAccess: 'both',
    description: '看得到两个词，但不知道哪一个是卧底词。',
  }
  const options: GameOptions = {
    playerCount: 5,
    roles: { angel },
    roleComposition: [
      { roleId: 'civilian', count: 3 },
      { roleId: 'undercover', count: 1 },
      { roleId: 'angel', count: 1 },
    ],
  }

  const orders = new Set<string>()
  for (let seed = 1; seed <= 80; seed += 1) {
    const state = createGame(createSeededRng(seed), options)
    assert.equal(state.roles.angel?.name, '天使')
    assert.equal('angel' in DEFAULT_ROLES, false, '自定义角色不应改动默认角色表')

    const angels = state.players.filter((player) => player.roleId === 'angel')
    assert.equal(angels.length, 1)
    const angelPlayer = angels[0]
    assert.equal(angelPlayer.words.length, 2)
    assert.deepEqual(
      new Set(angelPlayer.words),
      new Set([state.civilianWord, state.undercoverWord]),
    )
    orders.add(
      angelPlayer.words[0] === state.civilianWord
        ? 'civilian-first'
        : 'undercover-first',
    )

    assert.equal(
      state.players.filter((player) => player.roleId === 'civilian').length,
      3,
    )
    assert.equal(
      state.players.filter((player) => player.roleId === 'undercover').length,
      1,
    )
    for (const player of state.players) {
      if (player.roleId === 'civilian') {
        assert.deepEqual(player.words, [state.civilianWord])
      } else if (player.roleId === 'undercover') {
        assert.deepEqual(player.words, [state.undercoverWord])
      }
    }
  }
  assert.equal(orders.size, 2, '两个词的显示顺序应该随机')
})

test('buildRoleRegistry 拒绝非法角色定义', () => {
  expectRuleError('INVALID_ROLE_DEFINITION', () =>
    buildRoleRegistry({
      wrong: {
        id: 'other',
        name: '错误',
        camp: 'good',
        wordAccess: 'civilian',
        description: '',
      },
    }),
  )
  expectRuleError('INVALID_ROLE_DEFINITION', () =>
    buildRoleRegistry({
      ghost: { id: 'ghost', name: '  ', camp: 'good', wordAccess: 'none', description: '' },
    }),
  )
  expectRuleError('INVALID_ROLE_DEFINITION', () =>
    buildRoleRegistry({
      ghost: {
        id: 'ghost',
        name: '幽灵',
        camp: 'villain' as unknown as RoleDefinition['camp'],
        wordAccess: 'none',
        description: '',
      },
    }),
  )
  expectRuleError('INVALID_ROLE_DEFINITION', () =>
    buildRoleRegistry({
      ghost: {
        id: 'ghost',
        name: '幽灵',
        camp: 'neutral',
        wordAccess: 'all' as unknown as RoleDefinition['wordAccess'],
        description: '',
      },
    }),
  )
})

test('非法角色组合抛出 INVALID_ROLE_COMPOSITION', () => {
  const badCompositions: RoleCount[][] = [
    [{ roleId: 'civilian', count: 4 }, { roleId: 'ghost', count: 1 }],
    [{ roleId: 'civilian', count: 4 }, { roleId: 'undercover', count: 2 }],
    [{ roleId: 'civilian', count: 5 }, { roleId: 'undercover', count: 0 }],
    [{ roleId: 'civilian', count: 6 }, { roleId: 'undercover', count: -1 }],
    [
      { roleId: 'civilian', count: 3 },
      { roleId: 'civilian', count: 1 },
      { roleId: 'undercover', count: 1 },
    ],
    [{ roleId: 'civilian', count: 5 }],
    [],
  ]
  for (const roleComposition of badCompositions) {
    expectRuleError('INVALID_ROLE_COMPOSITION', () =>
      createGame(createSeededRng(1), { playerCount: 5, roleComposition }),
    )
  }

  // 3 人局：2 卧底 + 1 平民，开局就已经满足卧底胜利条件
  expectRuleError('INVALID_ROLE_COMPOSITION', () =>
    createGame(createSeededRng(1), {
      playerCount: 3,
      roleComposition: [
        { roleId: 'undercover', count: 2 },
        { roleId: 'civilian', count: 1 },
      ],
    }),
  )
})

test('非法自定义词库抛出 INVALID_WORD_PAIRS', () => {
  expectRuleError('INVALID_WORD_PAIRS', () =>
    createGame(createSeededRng(1), { playerCount: 5, wordPairs: [] }),
  )
  expectRuleError('INVALID_WORD_PAIRS', () =>
    createGame(createSeededRng(1), {
      playerCount: 5,
      wordPairs: [
        { id: 'x', words: ['甲', '乙'] },
        { id: 'x', words: ['丙', '丁'] },
      ],
    }),
  )
})
