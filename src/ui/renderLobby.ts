import type { RoomView } from '../server/protocol.ts'
import { escapeHtml } from './html.ts'
import { MAX_CREATE_PLAYERS, MIN_CREATE_PLAYERS } from './renderHome.ts'

export function canStartGame(room: RoomView): boolean {
  return (
    room.you.host &&
    room.players.length === room.settings.playerCount &&
    room.players.every((player) => player.ready && player.online)
  )
}

export function lobbyStatusHint(room: RoomView): string {
  const missing = room.settings.playerCount - room.players.length
  if (missing > 0) return `还差 ${missing} 名玩家加入`

  const offlineSeats = room.players
    .filter((player) => !player.online)
    .map((player) => `${player.seat} 号`)
  if (offlineSeats.length > 0) {
    return `等待 ${offlineSeats.join('、')}重新连接`
  }

  const notReady = room.players.filter((player) => !player.ready)
  if (notReady.length > 0) {
    if (room.you.host && !room.you.ready && notReady.length === 1) {
      return '你先点一下“准备”，就可以开始游戏了'
    }
    return `还有 ${notReady.length} 人未准备`
  }

  return room.you.host ? '全员准备完毕，可以开始游戏' : '全员准备完毕，等待房主开始游戏'
}

function renderSeat(room: RoomView, seat: number): string {
  const player = room.players.find((candidate) => candidate.seat === seat)
  if (!player) {
    return `
      <li class="seat seat-empty" aria-label="${seat} 号空位">
        <span class="seat-number">${seat} 号</span>
        <span class="seat-name">等待加入…</span>
      </li>
    `
  }

  const stateClass = !player.online ? 'state-offline' : player.ready ? 'state-ready' : 'state-waiting'
  const stateText = !player.online ? '离线' : player.ready ? '已准备' : '未准备'
  const showKick = room.you.host && !player.isYou && !player.online
  return `
    <li class="seat ${player.isYou ? 'is-you' : ''} ${player.online ? '' : 'is-offline'}">
      <span class="seat-number">${player.seat} 号</span>
      <span class="seat-name">
        ${escapeHtml(player.nickname)}
        ${player.isYou ? '<span class="tag tag-you">你</span>' : ''}
        ${player.isHost ? '<span class="tag tag-host">房主</span>' : ''}
      </span>
      <span class="seat-tail">
        <span class="state ${stateClass}">${stateText}</span>
        ${showKick ? `<button type="button" class="btn btn-tiny btn-ghost" data-action="kickPlayer" data-seat="${player.seat}">移出</button>` : ''}
      </span>
    </li>
  `
}

export function renderLobby(room: RoomView): string {
  const isHost = room.you.host
  const joined = room.players.length
  const count = room.settings.playerCount
  const minCount = Math.max(MIN_CREATE_PLAYERS, joined)
  const effectiveBlank = count >= 5 && room.settings.blankEnabled
  const readyCount = room.players.filter((player) => player.ready).length
  const startEnabled = canStartGame(room)

  const seats: string[] = []
  for (let seat = 1; seat <= count; seat += 1) {
    seats.push(renderSeat(room, seat))
  }

  const playerCountControl = isHost
    ? `
      <div class="stepper stepper-small" role="group" aria-label="房间人数">
        <button type="button" class="stepper-btn" data-action="decreaseCapacity" aria-label="减少人数" ${count <= minCount ? 'disabled' : ''}>−</button>
        <output class="stepper-value" aria-live="polite">${count} 人</output>
        <button type="button" class="stepper-btn" data-action="increaseCapacity" aria-label="增加人数" ${count >= MAX_CREATE_PLAYERS ? 'disabled' : ''}>+</button>
      </div>
    `
    : `<span class="setting-value">${count} 人</span>`

  const blankControl = isHost
    ? `
      <button
        type="button"
        class="toggle ${effectiveBlank ? 'is-on' : ''}"
        role="switch"
        aria-checked="${effectiveBlank ? 'true' : 'false'}"
        aria-label="白板开关"
        data-action="toggleLobbyBlank"
        ${count < 5 ? 'disabled' : ''}
      >
        <span class="toggle-knob" aria-hidden="true"></span>
      </button>
    `
    : `<span class="setting-value">${count < 5 ? '不启用' : room.settings.blankEnabled ? '开启' : '关闭'}</span>`

  const blankHint =
    count < 5
      ? '3–4 人局不启用白板'
      : room.settings.blankEnabled
        ? '开启：加入 1 名白板，存活到终局即胜'
        : '关闭：多出的名额给平民'

  return `
    <main class="screen screen-lobby">
      <header class="room-head">
        <div>
          <p class="room-label">房间码</p>
          <p class="room-code" aria-label="房间码 ${room.code}">${room.code}</p>
          <p class="your-line">你是 <strong>${room.you.seat} 号</strong> · ${escapeHtml(room.you.nickname)}${isHost ? ' · 房主' : ''}</p>
        </div>
        <button type="button" class="btn btn-ghost btn-small" data-action="copyInvite">复制邀请链接</button>
      </header>
      <p class="invite-hint">让同事打开同一个网址，输入房间码；或直接打开你复制的邀请链接。</p>

      <ul class="seat-list" aria-label="玩家列表">
        ${seats.join('')}
      </ul>

      <section class="panel panel-compact" aria-labelledby="settings-title">
        <div class="panel-heading">
          <h2 class="panel-title" id="settings-title">房间设置</h2>
          <span class="tag ${isHost ? 'tag-accent' : ''}">${isHost ? '你可以在大厅修改' : '由房主设置'}</span>
        </div>
        <div class="field field-row">
          <div class="field-copy">
            <span class="label">玩家人数</span>
            <p class="hint">${isHost ? `已有 ${joined} 人，人数不能低于 ${minCount} 人` : `当前 ${joined} / ${count} 人`}</p>
          </div>
          ${playerCountControl}
        </div>
        <div class="field field-row field-last">
          <div class="field-copy">
            <span class="label">白板</span>
            <p class="hint">${blankHint}</p>
          </div>
          ${blankControl}
        </div>
      </section>

      <div class="lobby-progress">
        <span>已准备 <strong>${readyCount}</strong> / ${joined} 人</span>
        <span class="lobby-hint">${escapeHtml(lobbyStatusHint(room))}</span>
      </div>

      <div class="lobby-actions">
        <button type="button" class="btn ${room.you.ready ? 'btn-secondary' : 'btn-primary'} btn-block" data-action="toggleReady">
          ${room.you.ready ? '取消准备' : '准备'}
        </button>
        ${isHost
          ? `<button type="button" class="btn btn-primary btn-block" data-action="startGame" ${startEnabled ? '' : 'disabled'}>开始游戏</button>`
          : ''}
      </div>

      <div class="screen-foot">
        <button type="button" class="btn btn-text btn-danger-text" data-action="leaveRoom">离开房间</button>
      </div>
    </main>
  `
}
