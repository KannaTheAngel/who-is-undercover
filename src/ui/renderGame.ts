import type {
  PlayerView,
  PublicVoteRecord,
  ResultView,
  RevealView,
  SpeechView,
  VoteResultView,
  VotingView,
} from '../game/index.ts'
import type { RoomView } from '../server/protocol.ts'
import { escapeHtml } from './html.ts'

export interface GameUiState {
  /** 客户端本地选中的投票目标（尚未提交）。 */
  selectedVote: number | null
  /** 客户端本地是否展开了自己的词语/白板卡片。 */
  wordVisible: boolean
}

const PHASE_LABELS: Readonly<Record<string, string>> = {
  reveal: '发牌确认',
  speech: '发言',
  voting: '投票',
  voteResult: '投票结果',
  result: '本局结算',
}

function nicknameOf(room: RoomView, seat: number): string {
  return room.players.find((player) => player.seat === seat)?.nickname ?? `玩家${seat}号`
}

/** “X 号 + 昵称（如果是自定义昵称）”，昵称已做 HTML 转义。 */
function seatName(room: RoomView, seat: number): string {
  const nickname = nicknameOf(room, seat)
  if (nickname === `玩家${seat}号`) return `${seat} 号`
  return `${seat} 号 ${escapeHtml(nickname)}`
}

function phaseLabel(game: PlayerView): string {
  if (game.phase === 'reveal') return '发牌阶段'
  if (game.phase === 'result') return '本局结算'
  return `第 ${game.round} 轮 · ${PHASE_LABELS[game.phase] ?? game.phase}`
}

function progressTrack(done: number, total: number): string {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0
  return `<div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><span style="width:${percent}%"></span></div>`
}

/** 发牌阶段的大卡片（未确认时展示）。 */
function bigCard(card: PlayerView['you']['card']): string {
  if (card.kind === 'empty') {
    return `
      <section class="game-card is-blank" aria-label="你的卡片">
        <p class="eyebrow">你的身份</p>
        <p class="blank-title">白板</p>
        <p class="blank-goal">你没有词语。隐藏身份，存活到游戏结束就获胜。</p>
      </section>
    `
  }
  return `
    <section class="game-card" aria-label="你的卡片">
      <p class="eyebrow">${card.words.length > 1 ? '你看到的词语' : '你的词语'}</p>
      ${card.words.map((word) => `<p class="word">${escapeHtml(word)}</p>`).join('')}
    </section>
  `
}

/** 对局中随时可以展开/收起的自己的词卡；白板显示“你是白板”和目标。 */
function wordPeek(game: PlayerView, wordVisible: boolean): string {
  const card = game.you.card
  const isBlank = card.kind === 'empty'
  const title = isBlank ? '我的身份' : '我的词语'
  const actionLabel = wordVisible ? '收起' : isBlank ? '查看身份' : '查看词语'
  const body = wordVisible
    ? isBlank
      ? '<p class="peek-blank">白板 · 没有词语，存活到游戏结束就获胜</p>'
      : `<p class="peek-word">${card.words.map((word) => escapeHtml(word)).join(' / ')}</p>`
    : ''
  return `
    <section class="peek-card ${wordVisible ? 'is-open' : ''}" aria-label="我的词语">
      <div class="peek-head">
        <span class="peek-title">${title}</span>
        <button type="button" class="btn btn-ghost btn-small" data-action="toggleWord" aria-expanded="${wordVisible ? 'true' : 'false'}">${actionLabel}</button>
      </div>
      ${body}
    </section>
  `
}

function outPanel(title = '你已出局'): string {
  return `
    <section class="panel status-panel">
      <p class="status-mark is-out">×</p>
      <h2 class="panel-title">${title}</h2>
    </section>
  `
}

function renderReveal(game: RevealView, ui: GameUiState): string {
  const total = game.playerCount
  const confirmed = game.confirmedCount
  const progress = `
    <div class="progress-line">
      <span>已确认 <strong>${confirmed}</strong> / ${total} 人</span>
    </div>
    ${progressTrack(confirmed, total)}
  `

  if (!game.you.confirmed) {
    const buttonLabel = game.you.card.kind === 'empty' ? '我明白了，确认身份' : '我记住了，确认词语'
    return `
      ${bigCard(game.you.card)}
      <p class="notice">只有你自己的手机能看到，记住后点击下方按钮确认。</p>
      <button type="button" class="btn btn-primary btn-block" data-action="confirmWord">${buttonLabel}</button>
      ${progress}
    `
  }

  return `
    <section class="panel status-panel">
      <p class="status-mark is-done">✓</p>
      <h2 class="panel-title">已确认</h2>
      <p class="hint">等待其他玩家确认词语（<strong>${confirmed}</strong> / ${total}）</p>
      ${progressTrack(confirmed, total)}
    </section>
    ${wordPeek(game, ui.wordVisible)}
  `
}

function renderSpeechOrder(room: RoomView, game: SpeechView): string {
  const directionText = game.speech.direction === 'clockwise' ? '顺时针' : '逆时针'
  const chips = game.speech.order
    .map(
      (seat, index) => `
        <li class="order-item ${seat === game.you.seat ? 'is-you' : ''}">
          <span class="order-index">${index + 1}</span>
          <span class="seat-pill">${seat} 号</span>
          <span class="order-name">${escapeHtml(nicknameOf(room, seat))}</span>
          ${seat === game.you.seat ? '<span class="tag tag-you">你</span>' : ''}
        </li>
      `,
    )
    .join('')
  return `
    <section class="panel speech-panel">
      <p class="eyebrow">第 ${game.round} 轮发言</p>
      <h2 class="speech-title">从 <strong>${seatName(room, game.speech.startSeat)}</strong> 开始，${directionText}发言</h2>
      <ol class="order-list" aria-label="发言顺序">
        ${chips}
      </ol>
    </section>
  `
}

function renderSpeech(room: RoomView, game: SpeechView, ui: GameUiState): string {
  const starter = seatName(room, game.starterSeat)
  const order = renderSpeechOrder(room, game)

  if (!game.you.alive) {
    return `
      ${outPanel()}
      <p class="waiting center">本轮由存活玩家继续，等待 ${starter} 点击「开始投票」。</p>
      ${order}
    `
  }

  const action = game.canBeginVoting
    ? '<button type="button" class="btn btn-primary btn-block" data-action="beginVoting">开始投票</button>'
    : `<p class="waiting center">发言结束后，请 ${starter} 点击「开始投票」</p>`

  return `
    ${order}
    <p class="notice">按顺序每人说一句话，所有人发完后开始投票。</p>
    ${action}
    ${wordPeek(game, ui.wordVisible)}
  `
}

function renderVoting(room: RoomView, game: VotingView, ui: GameUiState): string {
  const total = game.voterCount
  const cast = game.ballotsCast
  const progress = `
    <div class="progress-line">
      <span>已投 <strong>${cast}</strong> / ${total} 人</span>
      <span class="hint-inline">全部投完后才公布结果</span>
    </div>
    ${progressTrack(cast, total)}
  `

  if (!game.you.alive) {
    return `
      ${outPanel()}
      <p class="waiting center">你已出局，本轮不能投票。等待其他玩家投票（${cast} / ${total}）。</p>
      ${progress}
    `
  }

  if (game.hasVoted) {
    return `
      <section class="panel status-panel">
        <p class="status-mark is-done">✓</p>
        <h2 class="panel-title">已投票</h2>
        <p class="hint">等待其他玩家投票（<strong>${cast}</strong> / ${total}）</p>
        ${progressTrack(cast, total)}
      </section>
      ${wordPeek(game, ui.wordVisible)}
    `
  }

  const selected = ui.selectedVote
  const candidateSeats = game.candidates
  const candidates = candidateSeats
    .map((seat) => {
      const isSelected = selected === seat
      const nickname = escapeHtml(nicknameOf(room, seat))
      return `
        <li>
          <button
            type="button"
            class="candidate ${isSelected ? 'is-selected' : ''}"
            data-action="selectVote"
            data-seat="${seat}"
            aria-pressed="${isSelected ? 'true' : 'false'}"
          >
            <span class="seat-pill">${seat} 号</span>
            <span class="candidate-name">${nickname}</span>
            <span class="candidate-check" aria-hidden="true">${isSelected ? '✓' : ''}</span>
          </button>
        </li>
      `
    })
    .join('')

  const selectedIsCandidate = selected !== null && candidateSeats.includes(selected)
  const confirmLabel = selectedIsCandidate ? `确认投给 ${selected} 号` : '请选择要投票的玩家'

  return `
    ${progress}
    <section class="panel vote-panel">
      <div class="panel-heading">
        <h2 class="panel-title">投出你怀疑的玩家</h2>
        <span class="tag">匿名投票</span>
      </div>
      <ul class="candidate-list" aria-label="投票对象">
        ${candidates}
      </ul>
      <button
        type="button"
        class="btn btn-primary btn-block"
        data-action="confirmVote"
        ${selectedIsCandidate ? '' : 'disabled'}
      >${confirmLabel}</button>
      <p class="hint center">每人一票，不能投自己；确认后不能修改。</p>
    </section>
    ${wordPeek(game, ui.wordVisible)}
  `
}

function renderVoteResult(room: RoomView, game: VoteResultView, ui: GameUiState): string {
  const result = game.result
  const tallySorted = [...result.tally].sort(
    (a, b) => b.votes - a.votes || a.seat - b.seat,
  )
  const maxVotes = Math.max(...result.tally.map((entry) => entry.votes))
  const tallyRows = tallySorted
    .map((entry) => {
      const isTop = entry.votes === maxVotes
      const width = maxVotes > 0 ? Math.round((entry.votes / maxVotes) * 100) : 0
      return `
        <li class="tally-row ${isTop ? 'is-top' : ''}">
          <span class="tally-seat">${entry.seat} 号</span>
          <span class="tally-name">${escapeHtml(nicknameOf(room, entry.seat))}</span>
          <span class="tally-bar" aria-hidden="true"><span style="width:${width}%"></span></span>
          <span class="tally-votes">${entry.votes} 票</span>
        </li>
      `
    })
    .join('')

  const outBlock = result.tie
    ? `
      <div class="outcome-line is-tie">
        <span class="outcome-icon">平</span>
        <div>
          <p class="outcome-title">平票，无人出局</p>
          <p class="hint">得票最高的是 ${result.topSeats.map((seat) => seatName(room, seat)).join('、')}，进入下一轮发言。</p>
        </div>
      </div>
    `
    : `
      <div class="outcome-line is-out">
        <span class="outcome-icon">出</span>
        <div>
          <p class="outcome-title">${seatName(room, result.outSeat ?? 0)} 出局</p>
          <p class="outcome-sub">身份：<strong class="role-name role-${result.outRoleId ?? 'unknown'}">${escapeHtml(result.outRoleName ?? '')}</strong></p>
          <p class="hint">只公布身份，不公布词语。</p>
        </div>
      </div>
    `

  const ballots = result.ballots
    .map(
      (ballot) => `
        <span class="ballot-chip">
          <span>${ballot.voter} 号</span>
          <span class="ballot-arrow">→</span>
          <span>${ballot.target} 号</span>
        </span>
      `,
    )
    .join('')

  let outcomeBanner = ''
  if (game.outcome) {
    const campLabel = game.outcome.camp === 'good' ? '好人阵营胜利' : '卧底阵营胜利'
    const awards = game.outcome.sideAwards
      .map(
        (award) =>
          `<p class="side-award">${escapeHtml(award.label)}：${award.winners.map((seat) => seatName(room, seat)).join('、')}</p>`,
      )
      .join('')
    outcomeBanner = `
      <section class="end-banner ${game.outcome.camp === 'good' ? 'is-good' : 'is-undercover'}">
        <p class="eyebrow">本局结束</p>
        <p class="end-title">${campLabel}</p>
        ${awards}
      </section>
    `
  }

  const continueLabel = game.outcome ? '查看结算' : `进入第 ${game.round + 1} 轮发言`
  const continueArea = game.canContinue
    ? `<button type="button" class="btn btn-primary btn-block" data-action="continueGame">${continueLabel}</button>`
    : `<p class="waiting center">等待 ${seatName(room, game.starterSeat)} 点击「${continueLabel}」</p>`

  return `
    <section class="panel result-panel">
      <p class="eyebrow">第 ${game.round} 轮投票结果</p>
      ${outBlock}
      <div class="result-section">
        <h3 class="section-title">得票情况</h3>
        <ul class="tally-list">
          ${tallyRows}
        </ul>
      </div>
      <div class="result-section">
        <h3 class="section-title">投票明细</h3>
        <div class="ballot-list">
          ${ballots}
        </div>
      </div>
    </section>
    ${outcomeBanner}
    ${continueArea}
    ${game.you.alive ? wordPeek(game, ui.wordVisible) : ''}
  `
}

function revealedWordText(words: readonly string[]): string {
  return words.length === 0 ? '无词语' : words.map((word) => escapeHtml(word)).join(' / ')
}

function renderHistoryRecord(room: RoomView, record: PublicVoteRecord): string {
  const sortedTally = [...record.tally].sort((a, b) => b.votes - a.votes || a.seat - b.seat)
  const outText = record.tie
    ? '平票，无人出局'
    : `${seatName(room, record.outSeat ?? 0)} 出局 · ${escapeHtml(record.outRoleName ?? '')}`
  const tallyChips = sortedTally
    .map((entry) => `<span class="mini-chip">${entry.seat} 号 ${entry.votes} 票</span>`)
    .join('')
  const ballots = record.ballots
    .map((ballot) => `<span class="mini-chip">${ballot.voter} 号 → ${ballot.target} 号</span>`)
    .join('')
  return `
    <li class="history-item">
      <p class="history-title">第 ${record.round} 轮：<strong>${outText}</strong></p>
      <p class="history-label">得票</p>
      <div class="mini-chip-list">${tallyChips}</div>
      <p class="history-label">投票</p>
      <div class="mini-chip-list">${ballots}</div>
    </li>
  `
}

function renderResult(room: RoomView, game: ResultView): string {
  const outcome = game.outcome
  const youSeat = room.you.seat
  const mine = game.revealedPlayers.find((player) => player.seat === youSeat)
  const campLabel = outcome.camp === 'good' ? '好人阵营胜利' : '卧底阵营胜利'
  const reasonLabel =
    outcome.reason === 'all-undercovers-out'
      ? '所有卧底都已出局'
      : '存活卧底人数已达到其余存活玩家数'

  const awards = outcome.sideAwards
    .map(
      (award) =>
        `<p class="side-award">${escapeHtml(award.label)}：${award.winners.map((seat) => seatName(room, seat)).join('、')}</p>`,
    )
    .join('')

  const reasons: string[] = []
  if (game.yourResult.factionWon) reasons.push('你的阵营获胜')
  for (const award of game.yourResult.sideAwards) reasons.push(`达成「${escapeHtml(award.label)}」`)
  if (reasons.length === 0) reasons.push('你的阵营没有获胜')

  const players = [...game.revealedPlayers]
    .sort((a, b) => a.seat - b.seat)
    .map((player) => {
      const isYou = player.seat === youSeat
      return `
        <li class="reveal-row ${player.won ? 'is-winner' : 'is-loser'} ${isYou ? 'is-you' : ''}">
          <span class="seat-pill">${player.seat} 号</span>
          <div class="reveal-main">
            <p class="reveal-name">
              ${escapeHtml(nicknameOf(room, player.seat))}
              ${isYou ? '<span class="tag tag-you">你</span>' : ''}
              <span class="tag role-tag role-${player.roleId}">${escapeHtml(player.roleName)}</span>
              <span class="tag">${player.alive ? '存活' : '出局'}</span>
            </p>
            <p class="reveal-words">${revealedWordText(player.words)}</p>
          </div>
          <span class="win-badge ${player.won ? 'is-win' : 'is-lose'}">${player.won ? '胜' : '负'}</span>
        </li>
      `
    })
    .join('')

  const history = game.history
    .map((record) => renderHistoryRecord(room, record))
    .join('')

  const offlineSeats = room.players.filter((player) => !player.online).map((player) => player.seat)
  const allOnline = offlineSeats.length === 0
  const nextArea = room.you.host
    ? `
      <div class="result-actions">
        <button type="button" class="btn btn-primary btn-block" data-action="nextGame" ${allOnline ? '' : 'disabled'}>下一局</button>
        ${allOnline ? '' : `<p class="hint center">${offlineSeats.map((seat) => `${seat} 号`).join('、')}离线，等待重连后才能开始下一局；也可以先返回大厅处理。</p>`}
        <button type="button" class="btn btn-secondary btn-block" data-action="abortGame">返回大厅</button>
      </div>
    `
    : '<p class="waiting center">等待房主开始下一局</p>'

  return `
    <section class="end-banner result-banner ${game.yourResult.won ? 'is-win' : 'is-lose'}">
      <p class="eyebrow">${game.yourResult.won ? '本局胜利' : '本局失败'}</p>
      <p class="end-title">${game.yourResult.won ? '你赢了' : '你输了'}</p>
      <p class="end-sub">${mine ? `你是 ${youSeat} 号 · ${escapeHtml(mine.roleName)}` : `你是 ${youSeat} 号`} · ${reasons.join('，')}</p>
    </section>

    <section class="panel result-panel">
      <div class="panel-heading">
        <h2 class="panel-title">${campLabel}</h2>
        <span class="tag ${outcome.camp === 'good' ? 'tag-good' : 'tag-undercover'}">${reasonLabel}</span>
      </div>
      ${awards}
      <div class="word-pair">
        <div class="word-tile">
          <p class="word-tile-label">平民词</p>
          <p class="word-tile-word">${escapeHtml(game.civilianWord)}</p>
        </div>
        <div class="word-tile is-undercover">
          <p class="word-tile-label">卧底词</p>
          <p class="word-tile-word">${escapeHtml(game.undercoverWord)}</p>
        </div>
      </div>
    </section>

    <section class="panel result-panel">
      <h2 class="panel-title">所有人身份</h2>
      <ul class="reveal-list">
        ${players}
      </ul>
    </section>

    <section class="panel result-panel">
      <h2 class="panel-title">逐轮投票</h2>
      <ol class="history-list">
        ${history}
      </ol>
    </section>

    ${nextArea}
  `
}

/**
 * 对局中的完整界面：发牌确认、发言顺序、投票、投票结果与结算。
 * 只读取 RoomView 里按座位裁剪过的 PlayerView，不接触完整牌局。
 */
export function renderGame(room: RoomView, ui: GameUiState): string {
  const game = room.game
  const isHost = room.you.host
  const header = `
    <header class="room-head room-head-game">
      <div>
        <p class="room-label">房间 ${room.code}</p>
        <p class="your-line">
          你是 <strong>${room.you.seat} 号</strong> · ${escapeHtml(room.you.nickname)}${isHost ? ' · 房主' : ''}${!game?.you.alive && game?.phase !== 'result' ? ' · 已出局' : ''}
        </p>
      </div>
      <span class="tag tag-phase phase-${game?.phase ?? 'starting'}">${game ? phaseLabel(game) : '准备中'}</span>
    </header>
  `

  let body: string
  if (!game) {
    body = `
      <section class="panel status-panel">
        <span class="spinner" aria-hidden="true"></span>
        <h2 class="panel-title">正在进入对局…</h2>
        <p class="hint">房主已经开局，正在同步每个人的卡片。</p>
      </section>
    `
  } else {
    switch (game.phase) {
      case 'reveal':
        body = renderReveal(game, ui)
        break
      case 'speech':
        body = renderSpeech(room, game, ui)
        break
      case 'voting':
        body = renderVoting(room, game, ui)
        break
      case 'voteResult':
        body = renderVoteResult(room, game, ui)
        break
      case 'result':
        body = renderResult(room, game)
        break
    }
  }

  return `
    <main class="screen screen-game phase-${game?.phase ?? 'starting'}">
      ${header}
      ${body}
      <div class="screen-foot">
        <button type="button" class="btn btn-text btn-danger-text" data-action="leaveRoom">退出房间</button>
      </div>
    </main>
  `
}

export { PHASE_LABELS }
