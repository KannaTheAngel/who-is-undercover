import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ROOM_CODE_ALPHABET,
  generateRoomCode,
  normalizeNickname,
  normalizeRoomCode,
  RoomError,
} from '../protocol.ts'
import { connectTestClient, createRoomWithClient, startTestServer } from './testClient.ts'

test('generateRoomCode：6 位，只使用去掉 0/O/1/I 的字符集', () => {
  for (let index = 0; index < 200; index += 1) {
    const code = generateRoomCode()
    assert.equal(code.length, 6)
    for (const char of code) {
      assert.ok(ROOM_CODE_ALPHABET.includes(char), `出现了字符集之外的字符 ${char}`)
    }
    assert.equal(/[01OI]/.test(code), false)
  }
})

test('normalizeRoomCode 与 normalizeNickname 的边界', () => {
  assert.equal(normalizeRoomCode(' ab2cd6 '), 'AB2CD6')
  assert.throws(
    () => normalizeRoomCode('AB2CD'),
    (error: unknown) => error instanceof RoomError && error.code === 'INVALID_ROOM_CODE',
  )
  assert.throws(
    () => normalizeRoomCode(123),
    (error: unknown) => error instanceof RoomError && error.code === 'INVALID_ROOM_CODE',
  )

  assert.equal(normalizeNickname(undefined, '玩家2号'), '玩家2号')
  assert.equal(normalizeNickname(null, '玩家2号'), '玩家2号')
  assert.equal(normalizeNickname('   ', '玩家2号'), '玩家2号')
  assert.equal(normalizeNickname('\u0000 \t\n', '玩家2号'), '玩家2号')
  assert.equal(normalizeNickname('  A\u0007  B  ', 'x'), 'A B')
  assert.equal(normalizeNickname('一二三四五六七八九十十一', 'x'), '一二三四五六七八九十十一')
  assert.throws(
    () => normalizeNickname('一二三四五六七八九十十一十二', 'x'),
    (error: unknown) => error instanceof RoomError && error.code === 'INVALID_NICKNAME',
  )
  assert.throws(
    () => normalizeNickname({}, 'x'),
    (error: unknown) => error instanceof RoomError && error.code === 'INVALID_NICKNAME',
  )
})

test('协议容错：坏消息返回错误但连接可继续使用，未知命令带回 requestId', async () => {
  const testServer = await startTestServer()
  const client = await connectTestClient(testServer.wsUrl)
  try {
    client.sendRaw('not json')
    assert.equal((await client.nextError((error) => error.code === 'BAD_MESSAGE')).code, 'BAD_MESSAGE')

    for (const raw of ['[]', 'null', '123', '"text"', '{}', '{"type":""}', '{"type":123}']) {
      client.sendRaw(raw)
      const error = await client.nextError((candidate) => candidate.code === 'BAD_MESSAGE')
      assert.equal(error.code, 'BAD_MESSAGE', `raw=${raw}`)
    }

    client.send({ type: 'dance', requestId: 'req-unknown' })
    const unknown = await client.nextError((error) => error.code === 'UNKNOWN_COMMAND')
    assert.equal(unknown.requestId, 'req-unknown')

    // 未加入房间时的操作都被拒绝
    for (const command of [
      { type: 'setReady', ready: true },
      { type: 'leaveRoom' },
      { type: 'startGame' },
      { type: 'abortGame' },
      { type: 'setSettings', playerCount: 4 },
      { type: 'kickPlayer', seat: 2 },
    ]) {
      client.send(command)
      const error = await client.nextError((candidate) => candidate.code === 'NOT_IN_ROOM')
      assert.equal(error.code, 'NOT_IN_ROOM', JSON.stringify(command))
    }

    // 未加入房间时用 rejoinRoom 进入不存在的房间：报房间不存在
    client.send({ type: 'rejoinRoom', code: 'ZZZZZZ', token: 'x' })
    const missingRoom = await client.nextError((error) => error.code === 'ROOM_NOT_FOUND')
    assert.equal(missingRoom.code, 'ROOM_NOT_FOUND')

    // 入房后字段类型错误也能恢复
    client.send({ type: 'createRoom', playerCount: 3 })
    await client.nextRoom()
    client.send({ type: 'setReady', ready: 'yes', requestId: 'req-ready' })
    const badReady = await client.nextError((error) => error.requestId === 'req-ready')
    assert.equal(badReady.code, 'BAD_MESSAGE')
    client.send({ type: 'kickPlayer', seat: '2', requestId: 'req-kick' })
    const badSeat = await client.nextError((error) => error.requestId === 'req-kick')
    assert.equal(badSeat.code, 'INVALID_SEAT')

    // 二进制消息被拒绝但连接保持可用
    client.ws.send(Buffer.from([1, 2, 3]), { binary: true })
    const binaryError = await client.nextError((error) => error.code === 'BAD_MESSAGE')
    assert.equal(binaryError.code, 'BAD_MESSAGE')

    // 连接仍然可用：可以正常准备
    client.send({ type: 'setReady', ready: true })
    const room = await client.nextRoom((candidate) => candidate.you.ready === true)
    assert.equal(room.status, 'lobby')
  } finally {
    client.close()
    await testServer.cleanup()
  }
})

test('超过消息大小上限的连接会被服务器关闭，不影响其他房间', async () => {
  const testServer = await startTestServer()
  try {
    const { client: normal } = await createRoomWithClient(testServer.wsUrl, { playerCount: 3 })
    const attacker = await connectTestClient(testServer.wsUrl)
    attacker.sendRaw(
      JSON.stringify({ type: 'createRoom', playerCount: 3, nickname: 'x'.repeat(20_000) }),
    )
    const closeInfo = await Promise.race([
      attacker.closed,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('等待连接关闭超时')), 3000),
      ),
    ])
    assert.equal(closeInfo.code, 1009)

    // 正常房间不受影响
    normal.send({ type: 'setReady', ready: true })
    const room = await normal.nextRoom((candidate) => candidate.you.ready === true)
    assert.equal(room.status, 'lobby')
    normal.close()
  } finally {
    await testServer.cleanup()
  }
})
