import type { RoomView } from '../server/protocol.ts'
import { escapeHtml } from './html.ts'

const PHASE_LABELS: Readonly<Record<string, string>> = {
  reveal: '查看词语',
  speech: '发言',
  voting: '投票',
  voteResult: '投票结果',
  result: '结算',
}

/**
 * 第 2 步的对局预览：房间刚开局（发牌阶段）时，在自己的手机上显示自己的卡片。
 * 完整对局界面（确认、发言顺序、投票、结算）将在第 3 步接入。
 */
export function renderGamePreview(room: RoomView): string {
  const game = room.game
  const isHost = room.you.host

  let body: string
  if (game && game.phase === 'reveal') {
    const card = game.you.card
    const cardClass = card.kind === 'empty' ? 'game-card is-blank' : 'game-card'
    const cardBody =
      card.kind === 'empty'
        ? `
          <p class="eyebrow">你的身份</p>
          <p class="blank-title">白板</p>
          <p class="blank-goal">你没有词语。隐藏身份，存活到游戏结束就获胜。</p>
        `
        : `
          <p class="eyebrow">${card.words.length > 1 ? '你看到的词语' : '你的词语'}</p>
          ${card.words.map((word) => `<p class="word">${escapeHtml(word)}</p>`).join('')}
        `
    body = `
      <section class="${cardClass}" aria-label="你的卡片">
        ${cardBody}
      </section>
      <p class="notice">词语只有你自己能看到，请不要给旁边的人看。</p>
      <section class="panel panel-compact">
        <h2 class="panel-title">发牌已完成</h2>
        <p class="hint">这是第 2 步的联机验证画面：每个人手机上只出现自己的词语或“白板”。确认词语、发言顺序和投票界面会在第 3 步接入。</p>
      </section>
    `
  } else if (game) {
    const phaseLabel = PHASE_LABELS[game.phase] ?? game.phase
    body = `
      <section class="panel panel-compact">
        <h2 class="panel-title">对局进行中</h2>
        <p class="hint">当前阶段：${escapeHtml(phaseLabel)}。完整对局界面将在第 3 步接入。</p>
      </section>
    `
  } else {
    body = `
      <section class="panel panel-compact">
        <h2 class="panel-title">正在进入对局…</h2>
        <p class="hint">房主已经开局，正在同步每个人的卡片。</p>
      </section>
    `
  }

  return `
    <main class="screen screen-game">
      <header class="room-head room-head-game">
        <div>
          <p class="room-label">房间 ${room.code}</p>
          <p class="your-line">你是 <strong>${room.you.seat} 号</strong> · ${escapeHtml(room.you.nickname)}${isHost ? ' · 房主' : ''}</p>
        </div>
        <span class="tag">发牌阶段</span>
      </header>
      ${body}
      ${isHost
        ? '<button type="button" class="btn btn-secondary btn-block" data-action="abortGame">结束本局，回到大厅</button>'
        : '<p class="waiting center">等待房主结束本局（第 3 步将接入完整流程）。</p>'}
      <div class="screen-foot">
        <button type="button" class="btn btn-text btn-danger-text" data-action="leaveRoom">退出房间</button>
      </div>
    </main>
  `
}
