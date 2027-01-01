import './style.css'
import { RoomSocket } from './app/roomSocket.ts'
import type { ErrorMessage, ServerMessage } from './server/protocol.ts'
import { renderApp, type AppState } from './ui/renderApp.ts'
import {
  MAX_CREATE_PLAYERS,
  MIN_CREATE_PLAYERS,
  ROOM_CODE_LENGTH,
} from './ui/renderHome.ts'

interface Session {
  readonly code: string
  readonly token: string
}

const SESSION_KEY = 'wiu:session:v1'
const FLASH_DURATION_MS = 5000

const stageElement = document.querySelector<HTMLElement>('#app')
if (!stageElement) {
  throw new Error('找不到 #app 容器')
}
const stage: HTMLElement = stageElement

const state: AppState = {
  socketStatus: 'connecting',
  room: null,
  home: {
    createNickname: '',
    joinNickname: '',
    joinCode: '',
    createPlayerCount: 5,
    createBlankEnabled: true,
  },
  flash: null,
  joinFirst: false,
  restoring: false,
  selectedVote: null,
  wordVisible: false,
}

let session: Session | null = loadSession()
let pendingRejoin = false
let rejoinInFlight = false
let flashTimer: ReturnType<typeof setTimeout> | null = null
let destroyed = false

function loadSession(): Session | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (parsed !== null && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      if (
        typeof record.code === 'string' &&
        record.code.length > 0 &&
        typeof record.token === 'string' &&
        record.token.length > 0
      ) {
        return { code: record.code, token: record.token }
      }
    }
  } catch {
    // 隐私模式或本地数据损坏：当作没有保存过。
  }
  return null
}

function saveSession(next: Session | null): void {
  try {
    if (next) window.localStorage.setItem(SESSION_KEY, JSON.stringify(next))
    else window.localStorage.removeItem(SESSION_KEY)
  } catch {
    // 忽略存储失败（例如隐私模式）。
  }
}

function normalizeCodeInput(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, ROOM_CODE_LENGTH)
}

function readRoomParam(): string {
  try {
    const raw = new URLSearchParams(window.location.search).get('room') ?? ''
    const code = raw.trim().toUpperCase()
    return code.length === ROOM_CODE_LENGTH ? code : ''
  } catch {
    return ''
  }
}

function setRoomParam(code: string | null): void {
  try {
    const url = new URL(window.location.href)
    if (code) url.searchParams.set('room', code)
    else url.searchParams.delete('room')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // 忽略历史记录更新失败。
  }
}

function render(): void {
  stage.innerHTML = renderApp(state)
}

function flash(kind: 'error' | 'info', text: string): void {
  if (flashTimer !== null) clearTimeout(flashTimer)
  state.flash = { kind, text }
  flashTimer = setTimeout(() => {
    flashTimer = null
    if (state.flash?.text === text) {
      state.flash = null
      render()
    }
  }, FLASH_DURATION_MS)
  render()
}

/** 被移出 / 被其他页面替换后回到首页，并清掉保存的会话与链接里的房间码。 */
function clearLocalGameUi(): void {
  state.selectedVote = null
  state.wordVisible = false
}

function goHomeAfterRemoval(message: string): void {
  session = null
  saveSession(null)
  state.room = null
  state.restoring = false
  rejoinInFlight = false
  pendingRejoin = false
  state.home.joinCode = ''
  state.joinFirst = false
  clearLocalGameUi()
  setRoomParam(null)
  flash('error', message)
  // 服务器随后会以 4001/4002 关闭旧连接；直接换一条干净连接，避免旧连接上的操作落到新房主或新房间里。
  socket.disconnect()
  socket.connect()
}

/** 自动回到旧房间失败（房间没了或令牌失效）时回到首页，并把失效的房间码留在输入框里方便重试。 */
function goHomeAfterRejoinFailure(code: string, message: string): void {
  session = null
  saveSession(null)
  state.room = null
  state.restoring = false
  rejoinInFlight = false
  pendingRejoin = false
  state.home.joinCode = code
  state.joinFirst = code.length > 0
  clearLocalGameUi()
  setRoomParam(code.length > 0 ? code : null)
  flash('error', message)
}

function handleErrorMessage(error: ErrorMessage): void {
  if (error.code === 'KICKED') {
    goHomeAfterRemoval('你已被房主移出房间')
    return
  }
  if (error.code === 'REPLACED') {
    goHomeAfterRemoval('你已在其他页面重新进入房间，本页面已退出')
    return
  }
  if (rejoinInFlight) {
    const failedCode = session?.code ?? ''
    if (
      error.code === 'ROOM_NOT_FOUND' ||
      error.code === 'INVALID_TOKEN' ||
      error.code === 'INVALID_ROOM_CODE'
    ) {
      goHomeAfterRejoinFailure(failedCode, '房间已失效或令牌已过期，请重新加入或创建房间')
      return
    }
    rejoinInFlight = false
    pendingRejoin = false
    state.restoring = false
    flash('error', error.message)
    return
  }
  flash('error', error.message)
}

function handleServerMessage(message: ServerMessage): void {
  if (message.type === 'room') {
    const room = message.room
    const enteredRoom = state.room === null || state.room.code !== room.code
    if (enteredRoom) {
      // 成功进入新房间后，清掉之前留在首页的错误提示（例如输错房间码的提示）。
      if (flashTimer !== null) {
        clearTimeout(flashTimer)
        flashTimer = null
      }
      state.flash = null
    }

    // 阶段、轮次或房间变化时收起本地临时状态；同一阶段内其他人的动作不会打断已经选中的票或已展开的词卡。
    const previousGame = state.room?.game ?? null
    const previousKey = previousGame ? `${previousGame.phase}|${previousGame.round}` : null
    const nextGame = room.game
    const nextKey = nextGame ? `${nextGame.phase}|${nextGame.round}` : null
    if (enteredRoom || previousKey !== nextKey) {
      clearLocalGameUi()
    }
    if (!nextGame || nextGame.phase !== 'voting') {
      state.selectedVote = null
    } else if (nextGame.hasVoted) {
      state.selectedVote = null
    }

    rejoinInFlight = false
    pendingRejoin = false
    state.restoring = false
    state.room = room
    session = { code: room.code, token: room.you.token }
    saveSession(session)
    setRoomParam(room.code)
    render()
    return
  }
  handleErrorMessage(message)
}

const socket = new RoomSocket(
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`,
  {
    onStatus(status) {
      state.socketStatus = status
      render()
    },
    onOpen() {
      if (session && (pendingRejoin || state.room !== null || state.restoring)) {
        rejoinInFlight = true
        pendingRejoin = false
        const sent = socket.send({
          type: 'rejoinRoom',
          code: session.code,
          token: session.token,
        })
        if (!sent) {
          rejoinInFlight = false
          pendingRejoin = true
        }
      }
      render()
    },
    onMessage(message) {
      handleServerMessage(message)
    },
    onClose(info) {
      if (info.willReconnect) {
        pendingRejoin = session !== null
        return
      }
      // 没有经过错误消息就被关闭（较少见）：回到首页并尝试建立干净连接。
      if (!destroyed && state.room === null && !rejoinInFlight && !state.restoring) {
        socket.connect()
      }
    },
  },
)

function sendCommand(command: Record<string, unknown>): boolean {
  if (state.socketStatus !== 'online') {
    flash('error', '连接已断开，正在重连，请稍候再试')
    return false
  }
  const sent = socket.send(command)
  if (!sent) {
    flash('error', '发送失败，请稍后重试')
  }
  return sent
}

async function copyInviteLink(code: string): Promise<void> {
  const url = `${window.location.origin}${window.location.pathname}?room=${code}`
  let copied = false
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(url)
      copied = true
    }
  } catch {
    copied = false
  }
  if (!copied) {
    try {
      const textarea = document.createElement('textarea')
      textarea.value = url
      textarea.setAttribute('readonly', '')
      textarea.style.position = 'fixed'
      textarea.style.top = '-1000px'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      copied = document.execCommand('copy')
      document.body.removeChild(textarea)
    } catch {
      copied = false
    }
  }
  if (copied) {
    flash('info', '邀请链接已复制，发给同事打开即可')
  } else {
    flash('error', `复制失败，请让同事输入房间码 ${code}`)
  }
}

stage.addEventListener('click', (event) => {
  const target = event.target
  if (!(target instanceof Element)) return
  const button = target.closest<HTMLButtonElement>('[data-action]')
  if (!button || button.disabled) return

  switch (button.dataset.action) {
    case 'decreaseCount':
      state.home.createPlayerCount = Math.max(
        MIN_CREATE_PLAYERS,
        state.home.createPlayerCount - 1,
      )
      render()
      break
    case 'increaseCount':
      state.home.createPlayerCount = Math.min(
        MAX_CREATE_PLAYERS,
        state.home.createPlayerCount + 1,
      )
      render()
      break
    case 'toggleBlank':
      if (state.home.createPlayerCount >= 5) {
        state.home.createBlankEnabled = !state.home.createBlankEnabled
        render()
      }
      break
    case 'createRoom': {
      const count = state.home.createPlayerCount
      sendCommand({
        type: 'createRoom',
        playerCount: count,
        blankEnabled: count >= 5 ? state.home.createBlankEnabled : true,
        nickname: state.home.createNickname,
      })
      break
    }
    case 'joinRoom': {
      const code = normalizeCodeInput(state.home.joinCode)
      if (code.length !== ROOM_CODE_LENGTH) {
        flash('error', '请输入 6 位房间码')
        break
      }
      sendCommand({ type: 'joinRoom', code, nickname: state.home.joinNickname })
      break
    }
    case 'toggleReady': {
      const room = state.room
      if (!room || room.status !== 'lobby') break
      sendCommand({ type: 'setReady', ready: !room.you.ready })
      break
    }
    case 'startGame':
      sendCommand({ type: 'startGame' })
      break
    case 'abortGame':
      sendCommand({ type: 'abortGame' })
      break
    case 'confirmWord':
      sendCommand({ type: 'confirmWord' })
      break
    case 'beginVoting':
      sendCommand({ type: 'beginVoting' })
      break
    case 'toggleWord': {
      const room = state.room
      if (!room || room.status !== 'playing' || !room.game) break
      state.wordVisible = !state.wordVisible
      render()
      break
    }
    case 'selectVote': {
      const room = state.room
      const game = room && room.status === 'playing' ? room.game : null
      if (!game || game.phase !== 'voting' || game.hasVoted) break
      const seat = Number(button.dataset.seat)
      if (!Number.isInteger(seat) || !game.candidates.includes(seat)) break
      state.selectedVote = state.selectedVote === seat ? null : seat
      render()
      break
    }
    case 'confirmVote': {
      const room = state.room
      const game = room && room.status === 'playing' ? room.game : null
      if (!game || game.phase !== 'voting' || game.hasVoted) break
      const target = state.selectedVote
      if (target === null || !game.candidates.includes(target)) {
        flash('error', '请先选择要投票的玩家')
        break
      }
      if (sendCommand({ type: 'castVote', target })) {
        state.selectedVote = null
        render()
      }
      break
    }
    case 'continueGame':
      sendCommand({ type: 'continueGame' })
      break
    case 'nextGame':
      sendCommand({ type: 'nextGame' })
      break
    case 'kickPlayer': {
      const seat = Number(button.dataset.seat)
      if (Number.isInteger(seat)) sendCommand({ type: 'kickPlayer', seat })
      break
    }
    case 'decreaseCapacity':
    case 'increaseCapacity': {
      const room = state.room
      if (!room || room.status !== 'lobby' || !room.you.host) break
      const minCount = Math.max(MIN_CREATE_PLAYERS, room.players.length)
      const delta = button.dataset.action === 'increaseCapacity' ? 1 : -1
      const nextCount = Math.min(
        MAX_CREATE_PLAYERS,
        Math.max(minCount, room.settings.playerCount + delta),
      )
      if (nextCount !== room.settings.playerCount) {
        sendCommand({ type: 'setSettings', playerCount: nextCount })
      }
      break
    }
    case 'toggleLobbyBlank': {
      const room = state.room
      if (!room || room.status !== 'lobby' || !room.you.host) break
      if (room.settings.playerCount < 5) break
      sendCommand({ type: 'setSettings', blankEnabled: !room.settings.blankEnabled })
      break
    }
    case 'copyInvite': {
      const room = state.room
      if (room) void copyInviteLink(room.code)
      break
    }
    case 'leaveRoom': {
      if (!state.room) break
      const sent = sendCommand({ type: 'leaveRoom' })
      if (sent) {
        session = null
        saveSession(null)
        state.room = null
        state.restoring = false
        state.home.joinCode = ''
        state.joinFirst = false
        clearLocalGameUi()
        setRoomParam(null)
        flash('info', '已离开房间')
      }
      break
    }
  }
})

stage.addEventListener('input', (event) => {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  const field = target.dataset.field
  if (field === 'joinCode') {
    const cleaned = normalizeCodeInput(target.value)
    if (target.value !== cleaned) target.value = cleaned
    state.home.joinCode = cleaned
  } else if (field === 'createNickname') {
    state.home.createNickname = target.value
  } else if (field === 'joinNickname') {
    state.home.joinNickname = target.value
  }
})

stage.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter') return
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  const action = target.dataset.enterAction
  if (!action) return
  event.preventDefault()
  const button = stage.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (button && !button.disabled) button.click()
})

// 启动：带房间码的邀请链接优先；否则如果本地保存了会话，就自动回到原来的房间。
const initialRoomParam = readRoomParam()
if (session && (!initialRoomParam || initialRoomParam === session.code)) {
  pendingRejoin = true
  state.restoring = true
  state.joinFirst = false
} else {
  if (session) {
    session = null
    saveSession(null)
  }
  if (initialRoomParam) {
    state.home.joinCode = initialRoomParam
    state.joinFirst = true
  }
}

render()
socket.connect()

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    destroyed = true
    if (flashTimer !== null) clearTimeout(flashTimer)
    socket.disconnect()
  })
}
