import { getBaseRoleCounts } from '../game/index.ts'
import { escapeHtml } from './html.ts'

export const MIN_CREATE_PLAYERS = 3
export const MAX_CREATE_PLAYERS = 12
export const ROOM_CODE_LENGTH = 6

export interface HomeState {
  createNickname: string
  joinNickname: string
  joinCode: string
  createPlayerCount: number
  createBlankEnabled: boolean
}

export function roleSummary(playerCount: number, blankEnabled: boolean): string {
  const counts = getBaseRoleCounts(playerCount, { blankEnabled })
  const parts = [
    `${counts.civilian} 名平民`,
    `${counts.undercover} 名卧底`,
  ]
  if (counts.blank > 0) parts.push(`${counts.blank} 名白板`)
  return parts.join(' · ')
}

function renderJoinPanel(state: HomeState, joinFirst: boolean): string {
  return `
    <section class="panel ${joinFirst ? 'panel-highlight' : ''}" aria-labelledby="join-title">
      <div class="panel-heading">
        <h2 class="panel-title" id="join-title">加入房间</h2>
        ${joinFirst ? '<span class="tag tag-accent">邀请链接</span>' : ''}
      </div>
      <div class="field">
        <label class="label" for="join-code">房间码</label>
        <input
          id="join-code"
          class="input input-code"
          data-field="joinCode"
          data-enter-action="joinRoom"
          type="text"
          value="${escapeHtml(state.joinCode)}"
          placeholder="输入 6 位房间码"
          maxlength="${ROOM_CODE_LENGTH}"
          autocapitalize="characters"
          autocomplete="off"
          autocorrect="off"
          spellcheck="false"
          inputmode="latin"
        />
      </div>
      <div class="field">
        <label class="label" for="join-nickname">昵称 <span class="optional">选填</span></label>
        <input
          id="join-nickname"
          class="input"
          data-field="joinNickname"
          data-enter-action="joinRoom"
          type="text"
          value="${escapeHtml(state.joinNickname)}"
          placeholder="怎么称呼你（留空为“玩家N号”）"
          maxlength="12"
          autocomplete="off"
        />
      </div>
      <button type="button" class="btn btn-primary btn-block" data-action="joinRoom">加入房间</button>
      ${joinFirst ? '<p class="hint center">已为你填好房间码，填写昵称后加入即可。</p>' : ''}
    </section>
  `
}

function renderCreatePanel(state: HomeState): string {
  const count = state.createPlayerCount
  const hasBlank = count >= 5
  const blankOn = hasBlank && state.createBlankEnabled
  return `
    <section class="panel" aria-labelledby="create-title">
      <div class="panel-heading">
        <h2 class="panel-title" id="create-title">创建房间</h2>
        <span class="tag">你将成为房主</span>
      </div>
      <div class="field">
        <label class="label" for="create-nickname">昵称 <span class="optional">选填</span></label>
        <input
          id="create-nickname"
          class="input"
          data-field="createNickname"
          data-enter-action="createRoom"
          type="text"
          value="${escapeHtml(state.createNickname)}"
          placeholder="怎么称呼你（留空为“玩家1号”）"
          maxlength="12"
          autocomplete="off"
        />
      </div>
      <div class="field">
        <span class="label">玩家人数</span>
        <div class="stepper" role="group" aria-label="玩家人数">
          <button
            type="button"
            class="stepper-btn"
            data-action="decreaseCount"
            aria-label="减少人数"
            ${count <= MIN_CREATE_PLAYERS ? 'disabled' : ''}
          >−</button>
          <output class="stepper-value" aria-live="polite">${count} 人</output>
          <button
            type="button"
            class="stepper-btn"
            data-action="increaseCount"
            aria-label="增加人数"
            ${count >= MAX_CREATE_PLAYERS ? 'disabled' : ''}
          >+</button>
        </div>
        <p class="hint">${escapeHtml(roleSummary(count, state.createBlankEnabled))}</p>
      </div>
      <div class="field field-row">
        <div class="field-copy">
          <span class="label" id="blank-label">白板</span>
          <p class="hint">
            ${hasBlank
              ? state.createBlankEnabled
                ? '开启：加入 1 名白板，存活到终局即胜'
                : '关闭：多出的名额给平民'
              : '3–4 人局没有白板，5 人起可开启'}
          </p>
        </div>
        <button
          type="button"
          class="toggle ${blankOn ? 'is-on' : ''}"
          role="switch"
          aria-checked="${blankOn ? 'true' : 'false'}"
          aria-labelledby="blank-label"
          data-action="toggleBlank"
          ${hasBlank ? '' : 'disabled'}
        >
          <span class="toggle-knob" aria-hidden="true"></span>
        </button>
      </div>
      <button type="button" class="btn btn-primary btn-block" data-action="createRoom">创建房间</button>
    </section>
  `
}

export function renderHome(state: HomeState, options: { joinFirst: boolean }): string {
  const joinPanel = renderJoinPanel(state, options.joinFirst)
  const createPanel = renderCreatePanel(state)
  return `
    <main class="screen screen-home">
      <header class="hero">
        <p class="eyebrow">Who is Undercover</p>
        <h1 class="hero-title">谁是卧底</h1>
        <p class="lede">每人一台手机，各自看词、各自投票。不用主持人，也不用传手机。</p>
      </header>
      ${options.joinFirst ? `${joinPanel}${createPanel}` : `${createPanel}${joinPanel}`}
      <footer class="page-foot">按座位号 1 → N 顺时针围坐 · 3–12 人</footer>
    </main>
  `
}
