import test from 'node:test'
import assert from 'node:assert/strict'
import type { RevealView } from '../../game/index.ts'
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

interface Lobby {
  readonly code: string
  readonly clients: TestClient[]
  readonly tokens: string[]
  readonly views: RoomView[]
}

async function joinPlayer(
  wsUrl: string,
  code: string,
  existingClients: readonly TestClient[],
  nickname?: string,
): Promise<{ client: TestClient; view: RoomView }> {
  const client = await connectTestClient(wsUrl)
  client.send({
    type: 'joinRoom',
    code,
    ...(nickname === undefined ? {} : { nickname }),
  })
  const expectedCount = existingClients.length + 1
  for (const existing of existingClients) {
    await existing.nextRoom((room) => room.players.length === expectedCount)
  }
  const view = await client.nextRoom(
    (room) => room.players.length === expectedCount && room.you.seat === expectedCount,
  )
  return { client, view }
}

async function makeLobby(
  wsUrl: string,
  playerCount: number,
  options: { blankEnabled?: boolean } = {},
): Promise<Lobby> {
  const { client: host, room: first } = await createRoomWithClient(wsUrl, {
    playerCount,
    blankEnabled: options.blankEnabled ?? true,
    nickname: '房主',
  })
  const clients: TestClient[] = [host]
  const tokens: string[] = [first.you.token]
  const views: RoomView[] = [first]
  for (let seat = 2; seat <= playerCount; seat += 1) {
    const { client, view } = await joinPlayer(wsUrl, first.code, clients, `玩家${seat}号`)
    clients.push(client)
    tokens.push(view.you.token)
    views.push(view)
  }
  return { code: first.code, clients, tokens, views }
}

/** 发送一个会触发广播的命令，并按顺序收齐每个在线客户端的广播快照。 */
async function broadcast(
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

async function makeReady(
  clients: readonly TestClient[],
  code: string,
): Promise<RoomView[]> {
  let views: RoomView[] = []
  for (let index = 0; index < clients.length; index += 1) {
    views = await broadcast(clients[index], clients, { type: 'setReady', ready: true }, (room) =>
      room.players.filter((player) => player.ready).length >= index + 1 &&
      room.players.find((player) => player.seat === index + 1)?.ready === true,
    )
  }
  assert.ok(views.every((view) => view.code === code))
  return views
}

async function expectError(
  client: TestClient,
  command: unknown,
  code: ErrorCode,
): Promise<void> {
  client.send(command)
  const error = await client.nextError((candidate) => candidate.code === code)
  assert.equal(error.code, code)
}

test('创建房间：房主是 1 号，拥有自己的令牌，初始设置正确', async () => {
  await withServer(async ({ wsUrl, baseUrl }) => {
    const { client, room } = await createRoomWithClient(wsUrl, {
      playerCount: 5,
      blankEnabled: true,
      nickname: '  房主  ',
    })
    try {
      assert.match(room.code, /^[A-HJ-NP-Z2-9]{6}$/)
      assert.equal(room.status, 'lobby')
      assert.equal(room.hostSeat, 1)
      assert.deepEqual(room.settings, { playerCount: 5, blankEnabled: true })
      assert.equal(room.you.seat, 1)
      assert.equal(room.you.nickname, '房主')
      assert.equal(room.you.host, true)
      assert.equal(room.you.ready, false)
      assert.ok(room.you.token.length >= 20)
      assert.deepEqual(room.players, [
        { seat: 1, nickname: '房主', ready: false, online: true, isHost: true, isYou: true },
      ])
      assert.equal(room.game, null)

      // 已在房间中的连接不能再次创建或加入
      await expectError(client, { type: 'createRoom', playerCount: 4 }, 'ALREADY_IN_ROOM')
      await expectError(client, { type: 'joinRoom', code: room.code }, 'ALREADY_IN_ROOM')

      // 健康检查能看到房间和人数
      const health = await (await fetch(`${baseUrl}/api/health`)).json()
      assert.deepEqual(health, { ok: true, rooms: 1, players: 1 })

      // 昵称留空时默认是“玩家1号”
      const other = await connectTestClient(wsUrl)
      other.send({ type: 'createRoom', playerCount: 3 })
      const otherRoom = await other.nextRoom()
      assert.equal(otherRoom.you.nickname, '玩家1号')
      other.close()
    } finally {
      client.close()
    }
  })
})

test('创建房间参数校验：人数 3–12 的整数，白板开关必须是布尔值，出错后连接仍可用', async () => {
  await withServer(async ({ wsUrl }) => {
    const client = await connectTestClient(wsUrl)
    try {
      for (const playerCount of [2, 13, 3.5, '5', null, undefined]) {
        await expectError(
          client,
          { type: 'createRoom', playerCount },
          'INVALID_PLAYER_COUNT',
        )
      }
      // requestId 会原样带回
      client.send({ type: 'createRoom', playerCount: 2, requestId: 'req-count' })
      const error = await client.nextError((candidate) => candidate.requestId === 'req-count')
      assert.equal(error.code, 'INVALID_PLAYER_COUNT')

      await expectError(
        client,
        { type: 'createRoom', playerCount: 5, blankEnabled: 'yes' },
        'INVALID_SETTINGS',
      )
      client.send({ type: 'createRoom', playerCount: 3, blankEnabled: false })
      const room = await client.nextRoom()
      assert.equal(room.settings.playerCount, 3)
      assert.equal(room.settings.blankEnabled, false)
    } finally {
      client.close()
    }
  })
})

test('加入房间：按加入顺序落座，房间满后拒绝，令牌不出现在别人的视图里', async () => {
  await withServer(async ({ wsUrl, baseUrl }) => {
    const { client: host, room: hostRoom } = await createRoomWithClient(wsUrl, {
      playerCount: 4,
      nickname: '房主',
    })
    const clients: TestClient[] = [host]
    const tokens: string[] = [hostRoom.you.token]
    try {
      const second = await joinPlayer(wsUrl, hostRoom.code, clients, '小明')
      clients.push(second.client)
      tokens.push(second.view.you.token)
      assert.equal(second.view.you.seat, 2)
      assert.equal(second.view.you.nickname, '小明')
      assert.equal(second.view.you.host, false)
      assert.deepEqual(
        second.view.players.map((player) => [player.seat, player.isHost, player.isYou]),
        [
          [1, true, false],
          [2, false, true],
        ],
      )

      const third = await joinPlayer(wsUrl, hostRoom.code, clients)
      clients.push(third.client)
      tokens.push(third.view.you.token)
      assert.equal(third.view.you.nickname, '玩家3号')
      assert.equal(new Set(tokens).size, 3)

      // 房间码不区分大小写
      const fourth = await connectTestClient(wsUrl)
      fourth.send({ type: 'joinRoom', code: hostRoom.code.toLowerCase(), nickname: '玩家4号' })
      for (const existing of clients) {
        await existing.nextRoom((room) => room.players.length === 4)
      }
      const fourthView = await fourth.nextRoom((room) => room.you.seat === 4)
      clients.push(fourth)
      tokens.push(fourthView.you.token)

      assert.equal(fourthView.players.length, 4)
      assert.equal(fourthView.players.filter((player) => player.isHost).length, 1)
      assert.equal(fourthView.players.filter((player) => player.isYou).length, 1)

      // 每个客户端的视图只包含自己的令牌
      for (const client of clients) {
        const latest = client.rooms[client.rooms.length - 1]
        assert.ok(latest.you.token.length >= 20)
        for (const token of tokens) {
          if (token === latest.you.token) continue
          assert.equal(JSON.stringify(latest).includes(token), false)
        }
      }

      // 第 5 个人进不来
      const fifth = await connectTestClient(wsUrl)
      await expectError(fifth, { type: 'joinRoom', code: hostRoom.code }, 'ROOM_FULL')
      fifth.close()

      // 格式错误、不存在的房间
      const stranger = await connectTestClient(wsUrl)
      await expectError(stranger, { type: 'joinRoom', code: 'ABC' }, 'INVALID_ROOM_CODE')
      await expectError(stranger, { type: 'joinRoom', code: 'OOO000' }, 'INVALID_ROOM_CODE')
      await expectError(stranger, { type: 'joinRoom', code: 'ZZZZZZ' }, 'ROOM_NOT_FOUND')
      stranger.close()

      const health = await (await fetch(`${baseUrl}/api/health`)).json()
      assert.deepEqual(health, { ok: true, rooms: 1, players: 4 })
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('昵称：留空用默认值，控制字符被清理、空白合并，超过 12 个字符被拒绝', async () => {
  await withServer(async ({ wsUrl }) => {
    const { client: host, room } = await createRoomWithClient(wsUrl, {
      playerCount: 5,
      nickname: '   ',
    })
    try {
      assert.equal(room.you.nickname, '玩家1号')

      const c2 = await connectTestClient(wsUrl)
      c2.send({ type: 'joinRoom', code: room.code, nickname: '  阿\n  强  ' })
      await host.nextRoom((view) => view.players.length === 2)
      const v2 = await c2.nextRoom((view) => view.you.seat === 2)
      assert.equal(v2.you.nickname, '阿 强')

      const c3 = await connectTestClient(wsUrl)
      await expectError(
        c3,
        { type: 'joinRoom', code: room.code, nickname: 'abcdefghijklm' },
        'INVALID_NICKNAME',
      )
      await expectError(
        c3,
        { type: 'joinRoom', code: room.code, nickname: 123 },
        'INVALID_NICKNAME',
      )
      // 刚好 12 个字符可以
      c3.send({ type: 'joinRoom', code: room.code, nickname: 'abcdefghijkl' })
      await host.nextRoom((view) => view.players.length === 3)
      await c2.nextRoom((view) => view.players.length === 3)
      const v3 = await c3.nextRoom((view) => view.you.seat === 3)
      assert.equal(v3.you.nickname, 'abcdefghijkl')

      c2.close()
      c3.close()
    } finally {
      host.close()
    }
  })
})

test('房主修改设置：只有大厅里的房主可以改，人数不能低于已加入人数', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 4)
    const [host, second, third] = lobby.clients
    try {
      await expectError(second, { type: 'setSettings', playerCount: 3 }, 'NOT_HOST')

      // 4 人已加入，不能把人数降到 3
      await expectError(host, { type: 'setSettings', playerCount: 3 }, 'PLAYER_COUNT_BELOW_JOINED')
      await expectError(host, { type: 'setSettings', playerCount: 2 }, 'INVALID_PLAYER_COUNT')
      await expectError(host, { type: 'setSettings', playerCount: 13 }, 'INVALID_PLAYER_COUNT')
      await expectError(host, { type: 'setSettings', playerCount: null }, 'INVALID_PLAYER_COUNT')
      await expectError(host, { type: 'setSettings', blankEnabled: 'no' }, 'INVALID_SETTINGS')
      await expectError(host, { type: 'setSettings' }, 'INVALID_SETTINGS')

      // 合法修改会广播给所有人
      let views = await broadcast(
        host,
        lobby.clients,
        { type: 'setSettings', playerCount: 6, blankEnabled: false },
        (room) => room.settings.playerCount === 6,
      )
      for (const view of views) {
        assert.deepEqual(view.settings, { playerCount: 6, blankEnabled: false })
      }

      // 扩容后可以继续加入
      const fifth = await joinPlayer(wsUrl, lobby.code, lobby.clients, '第五人')
      lobby.clients.push(fifth.client)
      assert.equal(fifth.view.you.seat, 5)
      assert.equal(fifth.view.settings.playerCount, 6)

      // 再改回 5 人（不低于已加入的 5 人）
      views = await broadcast(
        host,
        lobby.clients,
        { type: 'setSettings', playerCount: 5, blankEnabled: true },
        (room) => room.settings.playerCount === 5,
      )
      for (const view of views) assert.equal(view.settings.blankEnabled, true)

      // 容量改回 5 人后，第 6 个加入的人被拒绝
      const sixth = await connectTestClient(wsUrl)
      await expectError(sixth, { type: 'joinRoom', code: lobby.code }, 'ROOM_FULL')
      sixth.close()

      // 非房主的操作不会改变设置
      const secondLatest = second.rooms[second.rooms.length - 1]
      assert.equal(secondLatest.settings.playerCount, 5)
      third.close()
    } finally {
      for (const client of lobby.clients) client.close()
    }
  })
})

test('准备与开局条件：必须人齐、全员准备且在线，只有房主能开始', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 3)
    const [host, second, third] = lobby.clients
    try {
      assert.equal(third.rooms[0].you.seat, 3)

      // 非房主无论何时都不能开始
      await expectError(second, { type: 'startGame' }, 'NOT_HOST')

      // 未准备时不能开始
      await expectError(host, { type: 'startGame' }, 'NOT_ALL_READY')
      await broadcast(second, lobby.clients, { type: 'setReady', ready: true }, (room) =>
        room.players.find((player) => player.seat === 2)?.ready === true,
      )
      await broadcast(host, lobby.clients, { type: 'setReady', ready: true }, (room) =>
        room.players.find((player) => player.seat === 1)?.ready === true,
      )
      await expectError(host, { type: 'startGame' }, 'NOT_ALL_READY')

      await broadcast(third, lobby.clients, { type: 'setReady', ready: true }, (room) =>
        room.players.every((player) => player.ready),
      )

      // 三号离线后，即使都准备了也不能开始
      third.close()
      await host.nextRoom((room) => room.players[2].online === false)
      await second.nextRoom((room) => room.players[2].online === false)
      await expectError(host, { type: 'startGame' }, 'PLAYER_OFFLINE')

      // 三号用令牌重连后可以开始
      const reconnected = await connectTestClient(wsUrl)
      reconnected.send({ type: 'rejoinRoom', code: lobby.code, token: lobby.tokens[2] })
      await host.nextRoom((room) => room.players[2].online === true)
      await second.nextRoom((room) => room.players[2].online === true)
      const reconnectedView = await reconnected.nextRoom(
        (room) => room.players[2].online === true && room.you.seat === 3,
      )
      assert.equal(reconnectedView.you.ready, true)
      assert.equal(reconnectedView.you.token, lobby.tokens[2])

      const playing = await broadcast(
        host,
        [host, second, reconnected],
        { type: 'startGame' },
        (room) => room.status === 'playing',
      )
      for (const view of playing) {
        assert.equal(view.status, 'playing')
        assert.equal(view.game?.phase, 'reveal')
      }

      // 对局开始后：设置、准备、移人都被拒绝；新玩家不能加入
      await expectError(host, { type: 'setSettings', playerCount: 4 }, 'WRONG_STATUS')
      await expectError(second, { type: 'setReady', ready: false }, 'WRONG_STATUS')
      await expectError(host, { type: 'kickPlayer', seat: 2 }, 'WRONG_STATUS')
      const outsider = await connectTestClient(wsUrl)
      await expectError(outsider, { type: 'joinRoom', code: lobby.code }, 'GAME_IN_PROGRESS')
      outsider.close()

      // 非房主不能结束，房主可以结束并回到大厅（所有人重置为未准备）
      await expectError(second, { type: 'abortGame' }, 'NOT_HOST')
      const lobbyAgain = await broadcast(
        host,
        [host, second, reconnected],
        { type: 'abortGame' },
        (room) => room.status === 'lobby',
      )
      for (const view of lobbyAgain) {
        assert.equal(view.status, 'lobby')
        assert.equal(view.game, null)
        assert.ok(view.players.every((player) => !player.ready))
      }

      // 回到大厅后又可以修改设置
      await broadcast(
        host,
        [host, second, reconnected],
        { type: 'setSettings', playerCount: 4 },
        (room) => room.settings.playerCount === 4,
      )
      reconnected.close()
    } finally {
      for (const client of [host, second]) client.close()
    }
  })
})

test('未满员的房间即使全员准备也不能开始', async () => {
  await withServer(async ({ wsUrl }) => {
    // 房间容量 4 人，但只加入 3 人
    const { client: host, room: first } = await createRoomWithClient(wsUrl, {
      playerCount: 4,
      nickname: '房主',
    })
    const clients: TestClient[] = [host]
    try {
      const second = await joinPlayer(wsUrl, first.code, clients, '二号')
      clients.push(second.client)
      const third = await joinPlayer(wsUrl, first.code, clients, '三号')
      clients.push(third.client)
      assert.equal(third.view.players.length, 3)

      let views: RoomView[] = []
      for (let index = 0; index < clients.length; index += 1) {
        views = await broadcast(
          clients[index],
          clients,
          { type: 'setReady', ready: true },
          (room) =>
            room.players.filter((player) => player.ready).length >= index + 1 &&
            room.players.find((player) => player.seat === index + 1)?.ready === true,
        )
      }
      assert.ok(views.every((view) => view.players.every((player) => player.ready)))
      await expectError(host, { type: 'startGame' }, 'ROOM_NOT_FULL')
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('开局发牌：每个客户端只收到自己的发牌视图，结束对局后下一局换词对', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 5)
    try {
      await makeReady(lobby.clients, lobby.code)
      const playingViews = await broadcast(
        lobby.clients[0],
        lobby.clients,
        { type: 'startGame' },
        (room) => room.status === 'playing',
      )

      const cards: Array<{ seat: number; words: string[] }> = []
      for (let index = 0; index < playingViews.length; index += 1) {
        const view = playingViews[index]
        assert.equal(view.you.seat, index + 1)
        assert.ok(view.game)
        const game = view.game as RevealView
        assert.equal(game.phase, 'reveal')
        assert.equal(game.round, 0)
        assert.equal(game.you.seat, index + 1)
        assert.equal(game.confirmedCount, 0)
        if (game.you.card.kind === 'words') {
          assert.equal(game.you.card.words.length, 1)
          cards.push({ seat: index + 1, words: [...game.you.card.words] })
        } else {
          assert.deepEqual(game.you.card, { kind: 'empty' })
          cards.push({ seat: index + 1, words: [] })
        }
      }

      // 5 人局：1 白板、3 平民读同一个词、1 卧底读另一个词
      assert.equal(cards.filter((card) => card.words.length === 0).length, 1)
      const wordCounts = new Map<string, number>()
      for (const card of cards) {
        if (card.words.length === 0) continue
        wordCounts.set(card.words[0], (wordCounts.get(card.words[0]) ?? 0) + 1)
      }
      assert.deepEqual([...wordCounts.values()].sort((a, b) => a - b), [1, 3])
      const distinctWords = [...wordCounts.keys()]
      assert.equal(distinctWords.length, 2)

      // 任何人的视图都不包含别人的令牌，也不包含自己没拿到的另一个词
      for (let index = 0; index < playingViews.length; index += 1) {
        const serialized = JSON.stringify(playingViews[index])
        for (const token of lobby.tokens) {
          if (token === playingViews[index].you.token) continue
          assert.equal(serialized.includes(token), false)
        }
        for (const word of distinctWords) {
          if (!cards[index].words.includes(word)) {
            assert.equal(serialized.includes(word), false, `${index + 1} 号视图不应包含别人的词`)
          }
        }
      }

      const firstCards = playingViews.map((view) => {
        const game = view.game as RevealView
        return game.you.card.kind === 'words' ? game.you.card.words.join('|') : 'blank'
      })

      // 结束对局回到大厅，所有人重置为未准备
      const lobbyViews = await broadcast(
        lobby.clients[0],
        lobby.clients,
        { type: 'abortGame' },
        (room) => room.status === 'lobby',
      )
      for (const view of lobbyViews) {
        assert.equal(view.game, null)
        assert.ok(view.players.every((player) => !player.ready))
      }

      // 下一局避开上一局用过的词对
      await makeReady(lobby.clients, lobby.code)
      const secondPlayingViews = await broadcast(
        lobby.clients[0],
        lobby.clients,
        { type: 'startGame' },
        (room) => room.status === 'playing',
      )
      const secondCards = secondPlayingViews.map((view) => {
        const game = view.game as RevealView
        return game.you.card.kind === 'words' ? game.you.card.words.join('|') : 'blank'
      })
      assert.notDeepEqual(secondCards, firstCards)
      for (const view of secondPlayingViews) {
        assert.equal((view.game as RevealView).phase, 'reveal')
      }
    } finally {
      for (const client of lobby.clients) client.close()
    }
  })
})

test('关闭白板：5 人局收到 4 个相同词 + 1 个不同词，没有空卡片', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 5, { blankEnabled: false })
    try {
      await makeReady(lobby.clients, lobby.code)
      const views = await broadcast(
        lobby.clients[0],
        lobby.clients,
        { type: 'startGame' },
        (room) => room.status === 'playing',
      )
      const wordCounts = new Map<string, number>()
      for (const view of views) {
        const game = view.game as RevealView
        assert.equal(game.you.card.kind, 'words')
        if (game.you.card.kind === 'words') {
          assert.equal(game.you.card.words.length, 1)
          const word = game.you.card.words[0]
          wordCounts.set(word, (wordCounts.get(word) ?? 0) + 1)
        }
      }
      assert.deepEqual([...wordCounts.values()].sort((a, b) => a - b), [1, 4])
    } finally {
      for (const client of lobby.clients) client.close()
    }
  })
})

test('断线重连：座位、准备状态和令牌保留；同令牌的新连接会挤掉旧连接', async () => {
  await withServer(async ({ wsUrl }) => {
    const { client: host, room: hostRoom } = await createRoomWithClient(wsUrl, {
      playerCount: 4,
      nickname: '房主',
    })
    const clients: TestClient[] = [host]
    try {
      const second = await joinPlayer(wsUrl, hostRoom.code, clients, '二号')
      clients.push(second.client)
      const secondToken = second.view.you.token
      await broadcast(second.client, clients, { type: 'setReady', ready: true }, (room) =>
        room.players.find((player) => player.seat === 2)?.ready === true,
      )

      // 二号断开：房主看到离线，但座位和准备状态保留
      second.client.close()
      const offlineView = await host.nextRoom((room) => room.players[1].online === false)
      assert.equal(offlineView.players.length, 2)
      assert.equal(offlineView.players[1].ready, true)
      assert.equal(offlineView.hostSeat, 1)

      // 刷新/重连：新连接用房间码 + 令牌回到 2 号座位
      const again = await connectTestClient(wsUrl)
      again.send({ type: 'rejoinRoom', code: hostRoom.code, token: secondToken })
      await host.nextRoom((room) => room.players[1].online === true)
      const againView = await again.nextRoom((room) => room.you.seat === 2)
      assert.equal(againView.you.token, secondToken)
      assert.equal(againView.you.ready, true)
      assert.equal(againView.you.nickname, '二号')
      assert.equal(againView.players[1].online, true)

      // 刷新期间房间设置的变化也能看到
      await broadcast(host, [host, again], { type: 'setSettings', playerCount: 5 }, (room) =>
        room.settings.playerCount === 5,
      )

      // 错误令牌 / 错误房间 / 缺少令牌
      const probe = await connectTestClient(wsUrl)
      await expectError(
        probe,
        { type: 'rejoinRoom', code: hostRoom.code, token: 'wrong-token' },
        'INVALID_TOKEN',
      )
      await expectError(probe, { type: 'rejoinRoom', code: hostRoom.code }, 'INVALID_TOKEN')
      await expectError(
        probe,
        { type: 'rejoinRoom', code: 'ZZZZZZ', token: secondToken },
        'ROOM_NOT_FOUND',
      )
      await expectError(
        probe,
        { type: 'rejoinRoom', code: 'bad', token: secondToken },
        'INVALID_ROOM_CODE',
      )
      probe.close()

      // 同一个令牌在第二个新页面重连：旧连接被挤掉（REPLACED + 关闭码 4001）
      const replacement = await connectTestClient(wsUrl)
      replacement.send({ type: 'rejoinRoom', code: hostRoom.code, token: secondToken })
      const replacedError = await again.nextError((error) => error.code === 'REPLACED')
      assert.equal(replacedError.code, 'REPLACED')
      const closeInfo = await again.closed
      assert.equal(closeInfo.code, 4001)
      await host.nextRoom((room) => room.players[1].online === true)
      const replacementView = await replacement.nextRoom((room) => room.you.seat === 2)
      assert.equal(replacementView.you.token, secondToken)

      // 被挤掉的旧连接关闭不会把新连接标记为离线，新连接仍可正常操作
      const views = await broadcast(
        replacement,
        [host, replacement],
        { type: 'setReady', ready: false },
        (room) => room.players.find((player) => player.seat === 2)?.ready === false,
      )
      assert.equal(views[0].players[1].online, true)

      // 已在房间里的连接再次 rejoin 会被拒绝
      await expectError(
        replacement,
        { type: 'rejoinRoom', code: hostRoom.code, token: secondToken },
        'ALREADY_IN_ROOM',
      )
      replacement.close()
    } finally {
      for (const client of clients) client.close()
    }
  })
})

test('房主离线自动顺延：编号最小的在线玩家成为新房主，原房主重连后变回普通玩家', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 3)
    const [host, second, third] = lobby.clients
    try {
      host.close()
      const afterHostLeft = await second.nextRoom((room) => room.hostSeat === 2)
      await third.nextRoom((room) => room.hostSeat === 2)
      assert.equal(afterHostLeft.you.host, true)
      assert.equal(afterHostLeft.players[0].online, false)
      assert.equal(afterHostLeft.players[1].isHost, true)

      // 新房主可以修改设置
      await broadcast(second, [second, third], { type: 'setSettings', blankEnabled: false }, (room) =>
        room.settings.blankEnabled === false,
      )

      // 原房主重连：回到 1 号座位，但不再是房主
      const original = await connectTestClient(wsUrl)
      original.send({ type: 'rejoinRoom', code: lobby.code, token: lobby.tokens[0] })
      await second.nextRoom((room) => room.players[0].online === true)
      await third.nextRoom((room) => room.players[0].online === true)
      const originalView = await original.nextRoom((room) => room.players[0].online === true)
      assert.equal(originalView.you.seat, 1)
      assert.equal(originalView.you.host, false)
      assert.equal(originalView.hostSeat, 2)
      await expectError(original, { type: 'setSettings', playerCount: 4 }, 'NOT_HOST')

      original.close()
    } finally {
      for (const client of [host, second, third]) client.close()
    }
  })
})

test('房主离线且房间空无一人后，新加入的玩家接任房主', async () => {
  await withServer(async ({ wsUrl }) => {
    const { client: oldHost, room: first } = await createRoomWithClient(wsUrl, {
      playerCount: 3,
      nickname: '旧房主',
    })
    const oldToken = first.you.token
    try {
      oldHost.close()
      await new Promise((resolve) => setTimeout(resolve, 30))

      const joiner = await connectTestClient(wsUrl)
      joiner.send({ type: 'joinRoom', code: first.code, nickname: '新玩家' })
      const joinerView = await joiner.nextRoom((room) => room.you.seat === 2)
      assert.equal(joinerView.you.host, true)
      assert.equal(joinerView.hostSeat, 2)
      assert.equal(joinerView.players[0].online, false)
      assert.equal(joinerView.players[0].isHost, false)

      // 旧房主重连后只是普通玩家
      const original = await connectTestClient(wsUrl)
      original.send({ type: 'rejoinRoom', code: first.code, token: oldToken })
      await joiner.nextRoom((room) => room.players[0].online === true)
      const originalView = await original.nextRoom((room) => room.players[0].online === true)
      assert.equal(originalView.you.host, false)
      assert.equal(originalView.hostSeat, 2)
      assert.equal(originalView.players[1].isHost, true)

      original.close()
      joiner.close()
    } finally {
      oldHost.close()
    }
  })
})

test('大厅里离开：座位保持连续、房主顺延、新玩家补位、最后一人离开后房间被删除', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 4)
    const [host, second, third, fourth] = lobby.clients
    try {
      // 二号离开：三号变 2 号、四号变 3 号，令牌不变
      second.send({ type: 'leaveRoom' })
      const afterSecondLeft = [
        await host.nextRoom((room) => room.players.length === 3),
        await third.nextRoom((room) => room.players.length === 3),
        await fourth.nextRoom((room) => room.players.length === 3),
      ]
      for (const view of afterSecondLeft) {
        assert.deepEqual(view.players.map((player) => player.seat), [1, 2, 3])
        assert.equal(view.hostSeat, 1)
      }
      assert.equal(afterSecondLeft[1].you.seat, 2)
      assert.equal(afterSecondLeft[1].you.token, lobby.tokens[2])
      assert.equal(afterSecondLeft[2].you.seat, 3)

      // 离开的二号连接还在，可以创建新房间
      second.send({ type: 'createRoom', playerCount: 3, nickname: '重新开始' })
      const newRoom = await second.nextRoom()
      assert.equal(newRoom.you.seat, 1)
      assert.notEqual(newRoom.code, lobby.code)

      // 房主离开：剩下的三号和四号前移，三号成为新房主（1 号）
      host.send({ type: 'leaveRoom' })
      const afterHostLeft = [
        await third.nextRoom((room) => room.players.length === 2),
        await fourth.nextRoom((room) => room.players.length === 2),
      ]
      for (const view of afterHostLeft) {
        assert.equal(view.hostSeat, 1)
        assert.deepEqual(view.players.map((player) => player.seat), [1, 2])
      }
      assert.equal(afterHostLeft[0].you.seat, 1)
      assert.equal(afterHostLeft[0].you.host, true)
      assert.equal(afterHostLeft[0].you.token, lobby.tokens[2])
      assert.equal(afterHostLeft[1].you.seat, 2)
      assert.equal(afterHostLeft[1].you.token, lobby.tokens[3])

      // 新玩家补位到 3 号
      const fifth = await joinPlayer(wsUrl, lobby.code, [third, fourth], '补位')
      assert.equal(fifth.view.you.seat, 3)
      assert.equal(fifth.view.players.length, 3)

      // 三号离开（房主）：四号变 1 号兼房主，五号变 2 号
      third.send({ type: 'leaveRoom' })
      const afterThirdLeft = [
        await fourth.nextRoom((room) => room.players.length === 2),
        await fifth.client.nextRoom((room) => room.players.length === 2),
      ]
      for (const view of afterThirdLeft) {
        assert.equal(view.hostSeat, 1)
        assert.deepEqual(view.players.map((player) => player.seat), [1, 2])
      }
      assert.equal(afterThirdLeft[0].you.host, true)

      // 四号离开：只剩五号，五号变成 1 号兼房主
      fourth.send({ type: 'leaveRoom' })
      const lastView = await fifth.client.nextRoom((room) => room.players.length === 1)
      assert.equal(lastView.you.seat, 1)
      assert.equal(lastView.you.host, true)
      assert.equal(lastView.hostSeat, 1)

      // 五号离开：房间被删除
      fifth.client.send({ type: 'leaveRoom' })
      await new Promise((resolve) => setTimeout(resolve, 30))
      const late = await connectTestClient(wsUrl)
      await expectError(late, { type: 'joinRoom', code: lobby.code }, 'ROOM_NOT_FOUND')
      late.close()
    } finally {
      for (const client of lobby.clients) client.close()
    }
  })
})

test('移出玩家：大厅里只有房主能移出别人，被移出者收到 KICKED 并断开，离线玩家也可被移出', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 4)
    const [host, second, third, fourth] = lobby.clients
    try {
      await expectError(host, { type: 'kickPlayer', seat: 1 }, 'CANNOT_KICK_SELF')
      await expectError(host, { type: 'kickPlayer', seat: 99 }, 'INVALID_SEAT')
      await expectError(host, { type: 'kickPlayer', seat: 2.5 }, 'INVALID_SEAT')
      await expectError(third, { type: 'kickPlayer', seat: 2 }, 'NOT_HOST')

      // 移出在线的二号：二号收到 KICKED 并以 4002 关闭；三号、四号前移
      host.send({ type: 'kickPlayer', seat: 2 })
      await second.nextError((error) => error.code === 'KICKED')
      const closeInfo = await second.closed
      assert.equal(closeInfo.code, 4002)
      const views = [
        await host.nextRoom((room) => room.players.length === 3),
        await third.nextRoom((room) => room.players.length === 3),
        await fourth.nextRoom((room) => room.players.length === 3),
      ]
      for (const view of views) {
        assert.deepEqual(view.players.map((player) => player.seat), [1, 2, 3])
      }
      assert.equal(views[1].you.seat, 2)
      assert.equal(views[1].you.token, lobby.tokens[2])

      // 被移出者的令牌失效
      const probe = await connectTestClient(wsUrl)
      await expectError(
        probe,
        { type: 'rejoinRoom', code: lobby.code, token: lobby.tokens[1] },
        'INVALID_TOKEN',
      )
      probe.close()

      // 四号离线后被房主移出：座位释放，新玩家补位
      fourth.close()
      await host.nextRoom((room) => room.players[2].online === false)
      await third.nextRoom((room) => room.players[2].online === false)
      host.send({ type: 'kickPlayer', seat: 3 })
      const afterKick = [
        await host.nextRoom((room) => room.players.length === 2),
        await third.nextRoom((room) => room.players.length === 2),
      ]
      for (const view of afterKick) assert.equal(view.players.length, 2)

      const replacement = await joinPlayer(wsUrl, lobby.code, [host, third], '新人')
      assert.equal(replacement.view.you.seat, 3)
      replacement.client.close()
    } finally {
      for (const client of lobby.clients) client.close()
    }
  })
})

test('对局中离开 / 房主离线：座位不压缩、令牌保留可重连，新房东可以结束对局', async () => {
  await withServer(async ({ wsUrl }) => {
    const lobby = await makeLobby(wsUrl, 3)
    const [host, second, third] = lobby.clients
    try {
      await makeReady(lobby.clients, lobby.code)
      await broadcast(lobby.clients[0], lobby.clients, { type: 'startGame' }, (room) =>
        room.status === 'playing',
      )

      // 三号在对局中离开：房间仍保留 3 个座位，三号只是离线
      third.send({ type: 'leaveRoom' })
      const afterLeave = [
        await host.nextRoom((room) => room.players[2].online === false),
        await second.nextRoom((room) => room.players[2].online === false),
      ]
      for (const view of afterLeave) {
        assert.equal(view.status, 'playing')
        assert.equal(view.players.length, 3)
        assert.deepEqual(view.players.map((player) => player.seat), [1, 2, 3])
        assert.ok(view.game)
      }

      // 房主（一号）断线：房主顺延给在线的二号，牌局不变
      host.close()
      const secondView = await second.nextRoom((room) => room.hostSeat === 2)
      assert.equal(secondView.status, 'playing')
      assert.equal(secondView.you.host, true)
      assert.equal(secondView.players[0].online, false)
      assert.ok(secondView.game)

      // 原房主重连：回到 1 号座位，仍是同一局，但不再是房主
      const originalHost = await connectTestClient(wsUrl)
      originalHost.send({ type: 'rejoinRoom', code: lobby.code, token: lobby.tokens[0] })
      await second.nextRoom((room) => room.players[0].online === true)
      const originalView = await originalHost.nextRoom(
        (room) => room.players[0].online === true && room.you.seat === 1,
      )
      assert.equal(originalView.status, 'playing')
      assert.equal(originalView.you.host, false)
      assert.equal(originalView.hostSeat, 2)
      assert.equal(originalView.game?.phase, 'reveal')
      await expectError(originalHost, { type: 'abortGame' }, 'NOT_HOST')

      // 新房东结束对局，在线玩家回到大厅
      second.send({ type: 'abortGame' })
      const lobbyViews = [
        await second.nextRoom((room) => room.status === 'lobby'),
        await originalHost.nextRoom((room) => room.status === 'lobby'),
      ]
      for (const view of lobbyViews) {
        assert.equal(view.status, 'lobby')
        assert.equal(view.game, null)
        assert.equal(view.hostSeat, 2)
        assert.ok(view.players.every((player) => !player.ready))
      }

      // 三号重连后回到大厅的 3 号座位
      const thirdAgain = await connectTestClient(wsUrl)
      thirdAgain.send({ type: 'rejoinRoom', code: lobby.code, token: lobby.tokens[2] })
      await second.nextRoom((room) => room.players[2].online === true)
      await originalHost.nextRoom((room) => room.players[2].online === true)
      const thirdView = await thirdAgain.nextRoom((room) => room.you.seat === 3)
      assert.equal(thirdView.status, 'lobby')
      assert.equal(thirdView.players[2].online, true)

      originalHost.close()
      thirdAgain.close()
    } finally {
      for (const client of [host, second, third]) client.close()
    }
  })
})

test('房间清理：所有玩家离线超过 TTL 才移除，有人重连会重置离线计时', async () => {
  let now = 1_000
  await withServer(
    async (testServer) => {
      const { wsUrl } = testServer
      const manager = testServer.server.rooms
      const { client: host, room: hostRoom } = await createRoomWithClient(wsUrl, {
        playerCount: 3,
        nickname: '房主',
      })
      const second = await joinPlayer(wsUrl, hostRoom.code, [host], '二号')
      const hostToken = hostRoom.you.token
      const secondToken = second.view.you.token

      // 两人都离线：emptySince = 1000
      host.close()
      second.client.close()
      await new Promise((resolve) => setTimeout(resolve, 30))
      assert.equal(manager.roomCount, 1)

      now = 1_999
      assert.equal(manager.sweepIdleRooms(), 0)
      assert.equal(manager.roomCount, 1)

      // 二号在过期前重连，清空 emptySince
      const secondAgain = await connectTestClient(wsUrl)
      secondAgain.send({ type: 'rejoinRoom', code: hostRoom.code, token: secondToken })
      const rejoined = await secondAgain.nextRoom((room) => room.you.seat === 2)
      assert.equal(rejoined.players[0].online, false)
      now = 6_999
      assert.equal(manager.sweepIdleRooms(), 0, '有人在线时不应清理房间')

      // 二号再次离线：从此刻重新计算 TTL
      secondAgain.close()
      await new Promise((resolve) => setTimeout(resolve, 30))
      now += 999
      assert.equal(manager.sweepIdleRooms(), 0)
      now += 1
      assert.equal(manager.sweepIdleRooms(), 1)
      assert.equal(manager.roomCount, 0)

      // 已清理的房间无法再进入，令牌也就无效了
      const late = await connectTestClient(wsUrl)
      await expectError(
        late,
        { type: 'rejoinRoom', code: hostRoom.code, token: hostToken },
        'ROOM_NOT_FOUND',
      )
      late.close()
    },
    { now: () => now, emptyRoomTtlMs: 1_000, sweepIntervalMs: 0 },
  )
})
