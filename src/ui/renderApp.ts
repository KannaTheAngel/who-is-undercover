import type { SocketStatus } from '../app/roomSocket.ts'
import type { RoomView } from '../server/protocol.ts'
import { renderGame } from './renderGame.ts'
import { escapeHtml } from './html.ts'
import { renderHome, type HomeState } from './renderHome.ts'
import { renderLobby } from './renderLobby.ts'

export interface FlashMessage {
  readonly kind: 'error' | 'info'
  readonly text: string
}

export interface AppState {
  socketStatus: SocketStatus
  room: RoomView | null
  home: HomeState
  flash: FlashMessage | null
  /** 通过邀请链接进入时，把“加入房间”放在前面。 */
  joinFirst: boolean
  /** 启动时正在用本地令牌自动回到房间。 */
  restoring: boolean
  /** 投票页当前选中的候选人；只存在于客户端，不进入房间或牌局状态。 */
  selectedVote: number | null
  /** 对局中是否展开了自己的词语/白板卡片（重新进入新阶段时自动收起）。 */
  wordVisible: boolean
}

export function connectionBannerText(status: SocketStatus): string | null {
  switch (status) {
    case 'online':
      return null
    case 'connecting':
      return '正在连接服务器…'
    case 'reconnecting':
      return '连接已断开，正在重连…'
    case 'closed':
      return '连接已断开，请刷新页面重试'
  }
}

function renderRestoring(): string {
  return `
    <main class="screen screen-center">
      <div class="loading-card">
        <span class="spinner" aria-hidden="true"></span>
        <p>正在回到房间…</p>
      </div>
    </main>
  `
}

export function renderApp(state: AppState): string {
  const bannerText = connectionBannerText(state.socketStatus)
  const banner = bannerText
    ? `<div class="conn-banner ${state.socketStatus === 'reconnecting' ? 'is-reconnecting' : ''}" role="status">${escapeHtml(bannerText)}</div>`
    : ''
  const flash = state.flash
    ? `<div class="toast toast-${state.flash.kind}" role="${state.flash.kind === 'error' ? 'alert' : 'status'}">${escapeHtml(state.flash.text)}</div>`
    : ''

  let screen: string
  if (state.restoring && state.room === null) {
    screen = renderRestoring()
  } else if (state.room === null) {
    screen = renderHome(state.home, { joinFirst: state.joinFirst })
  } else if (state.room.status === 'lobby') {
    screen = renderLobby(state.room)
  } else {
    screen = renderGame(state.room, {
      selectedVote: state.selectedVote,
      wordVisible: state.wordVisible,
    })
  }

  return `<div class="app-shell">${banner}${flash}${screen}</div>`
}
