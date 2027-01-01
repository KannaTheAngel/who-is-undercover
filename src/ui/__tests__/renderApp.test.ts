import test from 'node:test'
import assert from 'node:assert/strict'
import type { LobbyPlayerView, RoomView } from '../../server/protocol.ts'
import type { PlayerView } from '../../game/index.ts'
import {
  connectionBannerText,
  renderApp,
  type AppState,
} from '../renderApp.ts'
import {
  canStartGame,
  lobbyStatusHint,
  renderLobby,
} from '../renderLobby.ts'
import { renderHome, roleSummary, type HomeState } from '../renderHome.ts'
import { renderGamePreview } from '../renderGamePreview.ts'

function makeHome(overrides: Partial<HomeState> = {}): HomeState {
  return {
    createNickname: '',
    joinNickname: '',
    joinCode: '',
    createPlayerCount: 5,
    createBlankEnabled: true,
    ...overrides,
  }
}

function makePlayer(
  seat: number,
  overrides: Partial<LobbyPlayerView> = {},
): LobbyPlayerView {
  return {
    seat,
    nickname: `玩家${seat}号`,
    ready: false,
    online: true,
    isHost: false,
    isYou: false,
    ...overrides,
  }
}

function makeRoomView(overrides: Partial<RoomView> = {}): RoomView {
  const basePlayers = overrides.players ?? [
    makePlayer(1, { nickname: '房主', isHost: true }),
  ]
  const youSeat =
    overrides.you?.seat ?? basePlayers.find((player) => player.isYou)?.seat ?? 1
  const players = basePlayers.map((player) => ({
    ...player,
    isYou: player.seat === youSeat,
  }))
  const youPlayer = players.find((player) => player.seat === youSeat) ?? players[0]
  return {
    code: overrides.code ?? 'AB2CD6',
    status: overrides.status ?? 'lobby',
    hostSeat: overrides.hostSeat ?? players.find((player) => player.isHost)?.seat ?? 1,
    settings: overrides.settings ?? { playerCount: 5, blankEnabled: true },
    you: {
      seat: youSeat,
      token: 'token-test',
      nickname: youPlayer.nickname,
      host: youPlayer.isHost,
      ready: youPlayer.ready,
      ...overrides.you,
    },
    players,
    game: overrides.game ?? null,
  }
}

function makeRevealGame(overrides: Partial<{
  words: string[]
  blank: boolean
  confirmed: boolean
  seat: number
}> = {}): PlayerView {
  const blank = overrides.blank ?? false
  const words = overrides.words ?? ['牛奶']
  return {
    phase: 'reveal',
    playerCount: 5,
    round: 0,
    you: {
      seat: overrides.seat ?? 1,
      alive: true,
      confirmed: overrides.confirmed ?? false,
      card: blank ? { kind: 'empty' } : { kind: 'words', words },
    },
    seats: [1, 2, 3, 4, 5].map((seat) => ({ seat, alive: true, confirmed: false })),
    confirmedCount: overrides.confirmed ? 1 : 0,
  }
}

test('首页：展示创建与加入两个入口，人数与角色摘要随设置变化', () => {
  const html = renderHome(makeHome(), { joinFirst: false })
  assert.match(html, /谁是卧底/)
  assert.match(html, /创建房间/)
  assert.match(html, /加入房间/)
  assert.match(html, /5 人/)
  assert.match(html, /3 名平民 · 1 名卧底 · 1 名白板/)
  assert.match(html, /data-action="createRoom"/)
  assert.match(html, /data-action="joinRoom"/)
  assert.match(html, /role="switch"/)
  assert.match(html, /aria-checked="true"/)
  // 默认创建在前、加入在后
  assert.ok(html.indexOf('创建房间') < html.lastIndexOf('加入房间'))

  const joinFirst = renderHome(makeHome({ joinCode: 'AB2CD6' }), { joinFirst: true })
  assert.ok(joinFirst.indexOf('加入房间') < joinFirst.indexOf('创建房间'))
  assert.match(joinFirst, /value="AB2CD6"/)
  assert.match(joinFirst, /已为你填好房间码/)

  const noBlank = renderHome(makeHome({ createPlayerCount: 3 }), { joinFirst: false })
  assert.match(noBlank, /3–4 人局没有白板/)
  assert.match(noBlank, /2 名平民 · 1 名卧底/)
  assert.match(noBlank, /data-action="toggleBlank"/)
  // 3 人局时白板开关禁用且不显示“开启”
  assert.match(noBlank, /data-action="toggleBlank"\s+disabled/)
  assert.doesNotMatch(noBlank, /aria-checked="true"[^>]*data-action="toggleBlank"|data-action="toggleBlank"[^>]*aria-checked="true"/)
  // 人数下限/上限按钮禁用
  assert.match(noBlank, /data-action="decreaseCount"[\s\S]*?disabled/)
  const max = renderHome(makeHome({ createPlayerCount: 12 }), { joinFirst: false })
  assert.match(max, /7 名平民 · 4 名卧底 · 1 名白板/)
  assert.match(max, /data-action="increaseCount"[\s\S]*?disabled/)
  assert.equal(roleSummary(6, false), '4 名平民 · 2 名卧底')
  assert.equal(roleSummary(8, true), '5 名平民 · 2 名卧底 · 1 名白板')
})

test('首页：昵称输入内容会被转义，不会注入 HTML', () => {
  const html = renderHome(
    makeHome({
      createNickname: '"><script>alert(1)</script>',
      joinNickname: '<img src=x onerror=alert(1)>',
      joinCode: 'AB2CD6',
    }),
    { joinFirst: false },
  )
  assert.equal(html.includes('<script>alert(1)</script>'), false)
  assert.equal(html.includes('<img src=x'), false)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /&quot;&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
})

function lobbyWith(players: LobbyPlayerView[], options: {
  viewerSeat: number
  playerCount?: number
  blankEnabled?: boolean
}): RoomView {
  const host = players.find((player) => player.isHost) ?? players[0]
  return makeRoomView({
    players,
    hostSeat: host.seat,
    settings: {
      playerCount: options.playerCount ?? 5,
      blankEnabled: options.blankEnabled ?? true,
    },
    you: {
      seat: options.viewerSeat,
      token: 'token-test',
      nickname: players.find((player) => player.seat === options.viewerSeat)?.nickname ?? '',
      host: players.find((player) => player.seat === options.viewerSeat)?.isHost ?? false,
      ready: players.find((player) => player.seat === options.viewerSeat)?.ready ?? false,
    },
  })
}

test('大厅（房主视角）：房间码、座位、空位、离线状态和可移出按钮', () => {
  const room = lobbyWith(
    [
      makePlayer(1, { nickname: '房主', isHost: true, ready: false }),
      makePlayer(2, { nickname: '小明', ready: true }),
      makePlayer(3, { nickname: '小红', online: false, ready: false }),
    ],
    { viewerSeat: 1 },
  )
  const html = renderLobby(room)
  assert.match(html, /AB2CD6/)
  assert.match(html, /你是 <strong>1 号<\/strong> · 房主 · 房主/)
  assert.match(html, /已准备 <strong>1<\/strong> \/ 3 人/)
  assert.match(html, /还差 2 名玩家加入/)
  assert.match(html, /小明/)
  assert.match(html, /已准备/)
  assert.match(html, /离线/)
  // 空位 4、5
  assert.equal((html.match(/seat-empty/g) ?? []).length, 2)
  assert.equal((html.match(/等待加入…/g) ?? []).length, 2)
  // 房主可以调整设置
  assert.match(html, /data-action="decreaseCapacity"/)
  assert.match(html, /data-action="increaseCapacity"/)
  assert.match(html, /data-action="toggleLobbyBlank"/)
  // 已加入 3 人，可以降到 3 人
  assert.match(html, /data-action="decreaseCapacity"[^>]*aria-label="减少人数"/)
  // 离线玩家有“移出”按钮，数据里带座位号
  assert.match(html, /data-action="kickPlayer" data-seat="3"/)
  assert.doesNotMatch(html, /data-action="kickPlayer" data-seat="1"/)
  assert.doesNotMatch(html, /data-action="kickPlayer" data-seat="2"/)
  // 未满员且未全员准备：开始按钮禁用
  assert.match(html, /data-action="startGame"[^>]*disabled/)
  // 房主自己的按钮是“准备”
  assert.match(html, /data-action="toggleReady"[\s\S]*?准备\s*<\/button>/)
})

test('大厅（普通玩家视角）：只读设置，没有开始/移出/调人数按钮', () => {
  const room = lobbyWith(
    [
      makePlayer(1, { nickname: '房主', isHost: true, ready: true }),
      makePlayer(2, { nickname: '小明', ready: true }),
      makePlayer(3, { nickname: '小红', online: false }),
    ],
    { viewerSeat: 2, playerCount: 3 },
  )
  const html = renderLobby(room)
  assert.match(html, /你是 <strong>2 号<\/strong> · 小明/)
  assert.doesNotMatch(html, /data-action="startGame"/)
  assert.doesNotMatch(html, /data-action="kickPlayer"/)
  assert.doesNotMatch(html, /data-action="decreaseCapacity"/)
  assert.doesNotMatch(html, /data-action="increaseCapacity"/)
  assert.doesNotMatch(html, /data-action="toggleLobbyBlank"/)
  assert.match(html, /由房主设置/)
  assert.match(html, /等待 3 号重新连接/)
  // 自己已准备，按钮显示“取消准备”
  assert.match(html, /data-action="toggleReady"[\s\S]*?取消准备\s*<\/button>/)
})

test('大厅：开始游戏条件与提示文案', () => {
  const basePlayers = (allReady: boolean, online = true) => [
    makePlayer(1, { nickname: '房主', isHost: true, ready: allReady }),
    makePlayer(2, { ready: allReady, online }),
    makePlayer(3, { ready: allReady }),
  ]

  const allReady = lobbyWith(basePlayers(true), { viewerSeat: 1, playerCount: 3 })
  assert.equal(canStartGame(allReady), true)
  assert.equal(lobbyStatusHint(allReady), '全员准备完毕，可以开始游戏')
  const allReadyHtml = renderLobby(allReady)
  assert.match(allReadyHtml, /data-action="startGame"\s*>开始游戏<\/button>/)
  assert.doesNotMatch(allReadyHtml, /data-action="startGame"[^>]*disabled/)

  const hostNotReady = lobbyWith(
    [
      makePlayer(1, { nickname: '房主', isHost: true, ready: false }),
      makePlayer(2, { ready: true }),
      makePlayer(3, { ready: true }),
    ],
    { viewerSeat: 1, playerCount: 3 },
  )
  assert.equal(canStartGame(hostNotReady), false)
  assert.equal(lobbyStatusHint(hostNotReady), '你先点一下“准备”，就可以开始游戏了')
  assert.match(renderLobby(hostNotReady), /data-action="startGame"[^>]*disabled/)

  const othersNotReady = lobbyWith(basePlayers(false), { viewerSeat: 1, playerCount: 3 })
  assert.equal(canStartGame(othersNotReady), false)
  assert.equal(lobbyStatusHint(othersNotReady), '还有 3 人未准备')

  const offline = lobbyWith(basePlayers(true, false), { viewerSeat: 1, playerCount: 3 })
  assert.equal(canStartGame(offline), false)
  assert.equal(lobbyStatusHint(offline), '等待 2 号重新连接')

  const notFull = lobbyWith(basePlayers(true), { viewerSeat: 1, playerCount: 5 })
  assert.equal(canStartGame(notFull), false)
  assert.equal(lobbyStatusHint(notFull), '还差 2 名玩家加入')

  const nonHostAllReady = lobbyWith(basePlayers(true), { viewerSeat: 2, playerCount: 3 })
  assert.equal(canStartGame(nonHostAllReady), false)
  assert.equal(lobbyStatusHint(nonHostAllReady), '全员准备完毕，等待房主开始游戏')
  assert.doesNotMatch(renderLobby(nonHostAllReady), /data-action="startGame"/)
})

test('大厅：人数边界、白板开关和昵称转义', () => {
  // 已加入 3 人、容量 3：不能再减；容量 12：不能再加
  const fullThree = lobbyWith(
    [
      makePlayer(1, { isHost: true }),
      makePlayer(2),
      makePlayer(3),
    ],
    { viewerSeat: 1, playerCount: 3 },
  )
  assert.match(renderLobby(fullThree), /data-action="decreaseCapacity"[^>]*aria-label="减少人数"[^>]*disabled/)
  assert.doesNotMatch(renderLobby(fullThree), /data-action="increaseCapacity"[^>]*disabled/)
  assert.match(renderLobby(fullThree), /3–4 人局不启用白板/)
  assert.match(renderLobby(fullThree), /data-action="toggleLobbyBlank"[^>]*disabled/)

  const fullTwelve = makeRoomView({
    players: Array.from({ length: 12 }, (_, index) =>
      makePlayer(index + 1, { isHost: index === 0, isYou: index === 0 }),
    ),
    settings: { playerCount: 12, blankEnabled: false },
  })
  const twelveHtml = renderLobby(fullTwelve)
  assert.match(twelveHtml, /data-action="increaseCapacity"[^>]*aria-label="增加人数"[^>]*disabled/)
  assert.match(twelveHtml, /关闭：多出的名额给平民/)

  const xssRoom = lobbyWith(
    [
      makePlayer(1, { nickname: '<b>房主</b>', isHost: true }),
      makePlayer(2, { nickname: '<img src=x onerror=alert(1)>', ready: true }),
    ],
    { viewerSeat: 1, playerCount: 3 },
  )
  const xssHtml = renderLobby(xssRoom)
  assert.equal(xssHtml.includes('<img src=x'), false)
  assert.equal(xssHtml.includes('<b>房主</b>'), false)
  assert.match(xssHtml, /&lt;img src=x onerror=alert\(1\)&gt;/)
})

test('对局预览：发牌阶段只展示自己的词语或白板，不出现角色名', () => {
  const wordRoom = makeRoomView({
    status: 'playing',
    players: [
      makePlayer(1, { nickname: '房主', isHost: true, ready: true }),
      makePlayer(2, { nickname: '小明', ready: true }),
    ],
    game: makeRevealGame({ words: ['牛奶'] }),
  })
  const hostHtml = renderGamePreview(wordRoom)
  assert.match(hostHtml, /你的词语/)
  assert.match(hostHtml, /牛奶/)
  assert.match(hostHtml, /发牌已完成/)
  assert.match(hostHtml, /data-action="abortGame"/)
  assert.doesNotMatch(hostHtml, /平民|卧底/)
  assert.match(hostHtml, /房间 AB2CD6/)

  const guestRoom = makeRoomView({
    status: 'playing',
    players: [
      makePlayer(1, { nickname: '房主', isHost: true, ready: true }),
      makePlayer(2, { nickname: '小明', ready: true, isYou: true }),
    ],
    you: { seat: 2, token: 't2', nickname: '小明', host: false, ready: true },
    game: makeRevealGame({ words: ['豆浆'], seat: 2 }),
  })
  const guestHtml = renderGamePreview(guestRoom)
  assert.match(guestHtml, /豆浆/)
  assert.doesNotMatch(guestHtml, /data-action="abortGame"/)
  assert.match(guestHtml, /等待房主结束本局/)

  const blankHtml = renderGamePreview(
    makeRoomView({ status: 'playing', game: makeRevealGame({ blank: true }) }),
  )
  assert.match(blankHtml, /白板/)
  assert.match(blankHtml, /存活到游戏结束就获胜/)
  assert.match(blankHtml, /game-card is-blank/)

  const escapedHtml = renderGamePreview(
    makeRoomView({ status: 'playing', game: makeRevealGame({ words: ['<script>x</script>'] }) }),
  )
  assert.equal(escapedHtml.includes('<script>x</script>'), false)
  assert.match(escapedHtml, /&lt;script&gt;x&lt;\/script&gt;/)

  // 后续阶段的占位画面不会崩溃
  const laterPhase = makeRevealGame() as unknown as { phase: string }
  laterPhase.phase = 'voting'
  const laterHtml = renderGamePreview(
    makeRoomView({ status: 'playing', game: laterPhase as unknown as PlayerView }),
  )
  assert.match(laterHtml, /对局进行中/)
  assert.match(laterHtml, /投票/)
})

test('renderApp：按连接状态、恢复中、首页、大厅、对局切换画面并显示提示', () => {
  const base: AppState = {
    socketStatus: 'online',
    room: null,
    home: makeHome(),
    flash: null,
    joinFirst: false,
    restoring: false,
  }

  assert.equal(connectionBannerText('online'), null)
  assert.match(connectionBannerText('connecting') ?? '', /正在连接服务器/)
  assert.match(connectionBannerText('reconnecting') ?? '', /正在重连/)
  assert.match(connectionBannerText('closed') ?? '', /连接已断开/)

  const onlineHome = renderApp(base)
  assert.equal(onlineHome.includes('conn-banner'), false)
  assert.match(onlineHome, /谁是卧底/)

  const reconnecting = renderApp({
    ...base,
    socketStatus: 'reconnecting',
    flash: { kind: 'error', text: '<b>出错了</b>' },
  })
  assert.match(reconnecting, /conn-banner is-reconnecting/)
  assert.match(reconnecting, /连接已断开，正在重连…/)
  assert.match(reconnecting, /toast toast-error/)
  assert.match(reconnecting, /&lt;b&gt;出错了&lt;\/b&gt;/)
  assert.equal(reconnecting.includes('<b>出错了</b>'), false)

  const restoring = renderApp({ ...base, restoring: true, socketStatus: 'connecting' })
  assert.match(restoring, /正在回到房间…/)
  assert.match(restoring, /正在连接服务器…/)
  assert.doesNotMatch(restoring, /创建房间/)

  const flashInfo = renderApp({ ...base, flash: { kind: 'info', text: '已离开房间' } })
  assert.match(flashInfo, /toast toast-info/)
  assert.match(flashInfo, /已离开房间/)

  const lobbyRoom = makeRoomView()
  const lobbyHtml = renderApp({ ...base, room: lobbyRoom })
  assert.match(lobbyHtml, /AB2CD6/)
  assert.match(lobbyHtml, /room-code/)

  const playingRoom = makeRoomView({
    status: 'playing',
    game: makeRevealGame({ words: ['苹果'] }),
  })
  const gameHtml = renderApp({ ...base, room: playingRoom })
  assert.match(gameHtml, /苹果/)
  assert.match(gameHtml, /发牌已完成/)
})
