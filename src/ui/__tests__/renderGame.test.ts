import test from 'node:test'
import assert from 'node:assert/strict'
import type {
  Ballot,
  GameOutcome,
  PlayerView,
  PublicVoteRecord,
  ResultView,
  RevealView,
  SeatVoteCount,
  SpeakingDirection,
  SpeechView,
  VoteResultView,
  VotingView,
} from '../../game/index.ts'
import type { LobbyPlayerView, RoomView } from '../../server/protocol.ts'
import { renderGame, type GameUiState } from '../renderGame.ts'

const NICKNAMES = ['房主', '小明', '小红', '小刚', '小美']
const UI_IDLE: GameUiState = { selectedVote: null, wordVisible: false }

function makePlayer(seat: number, overrides: Partial<LobbyPlayerView> = {}): LobbyPlayerView {
  return {
    seat,
    nickname: NICKNAMES[seat - 1] ?? `玩家${seat}号`,
    ready: true,
    online: true,
    isHost: seat === 1,
    isYou: false,
    ...overrides,
  }
}

function makeRoom(
  game: PlayerView,
  options: { viewerSeat?: number; players?: LobbyPlayerView[] } = {},
): RoomView {
  const viewerSeat = options.viewerSeat ?? game.you.seat
  const players = (
    options.players ??
    Array.from({ length: 5 }, (_, index) => makePlayer(index + 1))
  ).map((player) => ({ ...player, isYou: player.seat === viewerSeat }))
  const viewer = players.find((player) => player.seat === viewerSeat) ?? players[0]
  const hostSeat = players.find((player) => player.isHost)?.seat ?? 1
  return {
    code: 'AB2CD6',
    status: 'playing',
    hostSeat,
    settings: { playerCount: 5, blankEnabled: true },
    you: {
      seat: viewerSeat,
      token: 'token-test',
      nickname: viewer.nickname,
      host: viewerSeat === hostSeat,
      ready: true,
    },
    players,
    game,
  }
}

function cardOf(words: string[] | null): PlayerView['you']['card'] {
  return words === null ? { kind: 'empty' } : { kind: 'words', words }
}

function makeReveal(
  seat: number,
  options: {
    words?: string[] | null
    confirmed?: boolean
    confirmedCount?: number
    playerCount?: number
  } = {},
): RevealView {
  const playerCount = options.playerCount ?? 5
  const confirmed = options.confirmed ?? false
  return {
    phase: 'reveal',
    playerCount,
    round: 0,
    you: {
      seat,
      alive: true,
      confirmed,
      card: cardOf(options.words === undefined ? ['牛奶'] : options.words),
    },
    seats: Array.from({ length: playerCount }, (_, index) => ({
      seat: index + 1,
      alive: true,
      confirmed: index + 1 <= (options.confirmedCount ?? 0),
    })),
    confirmedCount: options.confirmedCount ?? 0,
  }
}

function makeSpeech(
  seat: number,
  options: {
    aliveSeats?: number[]
    startSeat?: number
    direction?: SpeakingDirection
    round?: number
  } = {},
): SpeechView {
  const aliveSeats = options.aliveSeats ?? [1, 2, 3, 4, 5]
  const alive = aliveSeats.includes(seat)
  return {
    phase: 'speech',
    playerCount: 5,
    round: options.round ?? 1,
    you: { seat, alive, confirmed: true, card: cardOf(['牛奶']) },
    seats: [1, 2, 3, 4, 5].map((candidate) => ({
      seat: candidate,
      alive: aliveSeats.includes(candidate),
      confirmed: true,
    })),
    speech: {
      startSeat: options.startSeat ?? aliveSeats[0],
      direction: options.direction ?? 'clockwise',
    },
  }
}

function makeVoting(
  seat: number,
  options: {
    aliveSeats?: number[]
    hasVoted?: boolean
    ballotsCast?: number
    candidates?: number[]
    round?: number
    words?: string[] | null
  } = {},
): VotingView {
  const aliveSeats = options.aliveSeats ?? [1, 2, 3, 4, 5]
  const alive = aliveSeats.includes(seat)
  return {
    phase: 'voting',
    playerCount: 5,
    round: options.round ?? 1,
    you: {
      seat,
      alive,
      confirmed: true,
      card: cardOf(options.words === undefined ? ['牛奶'] : options.words),
    },
    seats: [1, 2, 3, 4, 5].map((candidate) => ({
      seat: candidate,
      alive: aliveSeats.includes(candidate),
      confirmed: true,
    })),
    candidates: options.candidates ?? (alive ? aliveSeats.filter((s) => s !== seat) : []),
    hasVoted: options.hasVoted ?? false,
    ballotsCast: options.ballotsCast ?? 0,
    voterCount: aliveSeats.length,
  }
}

function makeRecord(
  round: number,
  options: {
    outSeat?: number | null
    outRoleId?: string | null
    outRoleName?: string | null
    ballots?: Ballot[]
    tally?: SeatVoteCount[]
    topSeats?: number[]
    tie?: boolean
    voterCount?: number
  } = {},
): PublicVoteRecord {
  const outSeat = options.outSeat === undefined ? 2 : options.outSeat
  const tie = options.tie ?? outSeat === null
  return {
    round,
    voterCount: options.voterCount ?? 5,
    ballots: options.ballots ?? [],
    tally: options.tally ?? [],
    topSeats: options.topSeats ?? (tie ? [1, 2] : outSeat === null ? [] : [outSeat]),
    outSeat: tie ? null : outSeat,
    outRoleId: tie ? null : (options.outRoleId ?? (outSeat === 2 ? 'undercover' : 'civilian')),
    outRoleName: tie ? null : (options.outRoleName ?? (outSeat === 2 ? '卧底' : '平民')),
    tie,
  }
}

const DEFAULT_BALLOTS: Ballot[] = [
  { voter: 1, target: 2 },
  { voter: 2, target: 1 },
  { voter: 3, target: 2 },
  { voter: 4, target: 2 },
  { voter: 5, target: 3 },
]
const DEFAULT_TALLY: SeatVoteCount[] = [
  { seat: 1, votes: 1 },
  { seat: 2, votes: 3 },
  { seat: 3, votes: 1 },
  { seat: 4, votes: 0 },
  { seat: 5, votes: 0 },
]

function makeVoteResult(
  seat: number,
  options: {
    result?: Partial<VoteResultView['result']>
    outcome?: GameOutcome | null
    aliveSeats?: number[]
    words?: string[] | null
  } = {},
): VoteResultView {
  const aliveSeats = options.aliveSeats ?? [1, 3, 4, 5]
  const alive = aliveSeats.includes(seat)
  const defaultWords: string[] | null = seat === 2 ? ['豆浆'] : seat === 5 ? null : ['牛奶']
  return {
    phase: 'voteResult',
    playerCount: 5,
    round: 1,
    you: {
      seat,
      alive,
      confirmed: true,
      card: cardOf(options.words === undefined ? defaultWords : options.words),
    },
    seats: [1, 2, 3, 4, 5].map((candidate) => ({
      seat: candidate,
      alive: aliveSeats.includes(candidate),
      confirmed: true,
    })),
    result: {
      round: 1,
      voterCount: 5,
      ballots: DEFAULT_BALLOTS,
      tally: DEFAULT_TALLY,
      topSeats: [2],
      outSeat: 2,
      outRoleId: 'undercover',
      outRoleName: '卧底',
      tie: false,
      ...options.result,
    },
    outcome: options.outcome ?? null,
  }
}

function makeResultView(
  seat: number,
  options: {
    camp: 'good' | 'undercover'
    undercoverSeats: number[]
    blankSeats?: number[]
    deadSeats: number[]
    history: PublicVoteRecord[]
    civilianWord?: string
    undercoverWord?: string
  },
): ResultView {
  const blankSeats = options.blankSeats ?? []
  const civilianWord = options.civilianWord ?? '牛奶'
  const undercoverWord = options.undercoverWord ?? '豆浆'
  const roles = new Map<number, { roleId: string; roleName: string; camp: 'good' | 'undercover' | 'neutral'; words: string[] }>()
  for (let s = 1; s <= 5; s += 1) {
    if (options.undercoverSeats.includes(s)) {
      roles.set(s, { roleId: 'undercover', roleName: '卧底', camp: 'undercover', words: [undercoverWord] })
    } else if (blankSeats.includes(s)) {
      roles.set(s, { roleId: 'blank', roleName: '白板', camp: 'neutral', words: [] })
    } else {
      roles.set(s, { roleId: 'civilian', roleName: '平民', camp: 'good', words: [civilianWord] })
    }
  }
  const aliveBlankSeats = blankSeats.filter((s) => !options.deadSeats.includes(s))
  const sideAwards =
    aliveBlankSeats.length > 0
      ? [{ id: 'blank-survival', label: '白板存活到终局', winners: aliveBlankSeats }]
      : []
  const factionSeats = [1, 2, 3, 4, 5].filter((s) => roles.get(s)!.camp === options.camp)
  const winners = [...new Set([...factionSeats, ...sideAwards.flatMap((award) => award.winners)])].sort(
    (a, b) => a - b,
  )
  const outcome: GameOutcome = {
    camp: options.camp,
    reason: options.camp === 'good' ? 'all-undercovers-out' : 'undercovers-reached-parity',
    sideAwards,
    winners,
  }
  const viewerRole = roles.get(seat)!
  const myAwards = sideAwards.filter((award) => award.winners.includes(seat))
  const factionWon = viewerRole.camp === options.camp
  return {
    phase: 'result',
    playerCount: 5,
    round: options.history.length,
    you: {
      seat,
      alive: !options.deadSeats.includes(seat),
      confirmed: true,
      card: viewerRole.words.length === 0 ? { kind: 'empty' } : { kind: 'words', words: [...viewerRole.words] },
    },
    seats: [1, 2, 3, 4, 5].map((candidate) => ({
      seat: candidate,
      alive: !options.deadSeats.includes(candidate),
      confirmed: true,
    })),
    outcome,
    civilianWord,
    undercoverWord,
    wordPairId: 'test-pair',
    revealedPlayers: [1, 2, 3, 4, 5].map((candidate) => {
      const role = roles.get(candidate)!
      return {
        seat: candidate,
        alive: !options.deadSeats.includes(candidate),
        roleId: role.roleId,
        roleName: role.roleName,
        camp: role.camp,
        words: [...role.words],
        won: winners.includes(candidate),
      }
    }),
    history: options.history,
    yourResult: {
      won: factionWon || myAwards.length > 0,
      factionWon,
      sideAwards: myAwards,
    },
  }
}

test('发牌确认：未确认时展示自己的词或白板、确认按钮与进度', () => {
  const html = renderGame(makeRoom(makeReveal(1, { words: ['牛奶'] })), UI_IDLE)
  assert.match(html, /房间 AB2CD6/)
  assert.match(html, /发牌阶段/)
  assert.match(html, /你的词语/)
  assert.match(html, /牛奶/)
  assert.match(html, /我记住了，确认词语/)
  assert.match(html, /data-action="confirmWord"/)
  assert.match(html, /已确认 <strong>0<\/strong> \/ 5 人/)
  assert.match(html, /data-action="leaveRoom"/)
  assert.doesNotMatch(html, /卧底|平民|白板/)

  const blankHtml = renderGame(makeRoom(makeReveal(5, { words: null })), UI_IDLE)
  assert.match(blankHtml, /你的身份/)
  assert.match(blankHtml, /白板/)
  assert.match(blankHtml, /你没有词语。隐藏身份，存活到游戏结束就获胜。/)
  assert.match(blankHtml, /我明白了，确认身份/)
  assert.match(blankHtml, /game-card is-blank/)

  const escaped = renderGame(
    makeRoom(makeReveal(1, { words: ['<script>牛奶</script>'] })),
    UI_IDLE,
  )
  assert.equal(escaped.includes('<script>牛奶</script>'), false)
  assert.match(escaped, /&lt;script&gt;牛奶&lt;\/script&gt;/)
})

test('发牌确认：已确认后隐藏词卡并可展开查看，进度随人数更新', () => {
  const room = makeRoom(makeReveal(1, { confirmed: true, confirmedCount: 2 }))
  const hidden = renderGame(room, UI_IDLE)
  assert.match(hidden, /已确认/)
  assert.match(hidden, /等待其他玩家确认词语（<strong>2<\/strong> \/ 5）/)
  assert.match(hidden, /data-action="toggleWord"/)
  assert.match(hidden, /查看词语/)
  assert.equal(hidden.includes('牛奶'), false)
  assert.equal(hidden.includes('data-action="confirmWord"'), false)

  const shown = renderGame(room, { selectedVote: null, wordVisible: true })
  assert.match(shown, /牛奶/)
  assert.match(shown, /收起/)
  assert.match(shown, /peek-card is-open/)

  const blankHidden = renderGame(
    makeRoom(makeReveal(5, { words: null, confirmed: true, confirmedCount: 3 })),
    UI_IDLE,
  )
  assert.match(blankHidden, /我的身份/)
  assert.match(blankHidden, /查看身份/)
  const blankShown = renderGame(
    makeRoom(makeReveal(5, { words: null, confirmed: true, confirmedCount: 3 })),
    { selectedVote: null, wordVisible: true },
  )
  assert.match(blankShown, /白板 · 没有词语，存活到游戏结束就获胜/)
})

test('发言阶段：只展示起始玩家与方向，不展示完整顺序；只有房主有开始投票按钮', () => {
  const hostHtml = renderGame(makeRoom(makeSpeech(1, { startSeat: 3 })), UI_IDLE)
  assert.match(hostHtml, /第 1 轮 · 发言/)
  assert.match(hostHtml, /第 1 轮发言/)
  assert.match(hostHtml, /从 <strong>3 号 小红<\/strong> 开始，顺时针发言/)
  assert.match(hostHtml, /由房主点击“开始投票”/)
  assert.match(hostHtml, /data-action="beginVoting"/)
  assert.match(hostHtml, /开始投票<\/button>/)
  // 不再渲染完整顺序列表，也不会按顺序列出其他玩家
  assert.equal(hostHtml.includes('order-list'), false)
  assert.equal(hostHtml.includes('order-item'), false)
  assert.equal(hostHtml.includes('4 号 小刚'), false)
  assert.equal(hostHtml.includes('5 号 小美'), false)

  const otherHtml = renderGame(makeRoom(makeSpeech(2, { startSeat: 3 })), UI_IDLE)
  assert.equal(otherHtml.includes('data-action="beginVoting"'), false)
  assert.match(
    otherHtml,
    /按实际座位的顺时针方向依次发言，所有人发完后等待房主点击「开始投票」/,
  )

  const reverseHtml = renderGame(
    makeRoom(makeSpeech(1, { startSeat: 3, direction: 'counterclockwise' })),
    UI_IDLE,
  )
  assert.match(reverseHtml, /从 <strong>3 号 小红<\/strong> 开始，逆时针发言/)
  assert.match(reverseHtml, /按实际座位的逆时针方向依次发言/)

  // 已出局的普通玩家：只能旁观并等待房主
  const outHtml = renderGame(
    makeRoom(makeSpeech(3, { aliveSeats: [1, 2, 4, 5], startSeat: 1 })),
    UI_IDLE,
  )
  assert.match(outHtml, /你已出局/)
  assert.match(outHtml, /从 <strong>1 号 房主<\/strong> 开始，顺时针发言/)
  assert.match(outHtml, /你已出局，等待房主点击「开始投票」/)
  assert.equal(outHtml.includes('data-action="beginVoting"'), false)
  assert.equal(outHtml.includes('data-action="toggleWord"'), false)
  assert.equal(outHtml.includes('order-item'), false)

  // 房主即使已经出局，仍然可以点击“开始投票”，只是不再显示词卡
  const outHostHtml = renderGame(
    makeRoom(makeSpeech(1, { aliveSeats: [2, 3, 4, 5], startSeat: 2 })),
    UI_IDLE,
  )
  assert.match(outHostHtml, /你已出局/)
  assert.match(outHostHtml, /从 <strong>2 号 小明<\/strong> 开始，顺时针发言/)
  assert.match(outHostHtml, /data-action="beginVoting"/)
  assert.equal(outHostHtml.includes('data-action="toggleWord"'), false)

  // 发言阶段房主也可以展开自己的词
  const peekHtml = renderGame(makeRoom(makeSpeech(1, { startSeat: 3 })), {
    selectedVote: null,
    wordVisible: true,
  })
  assert.match(peekHtml, /data-action="beginVoting"/)
  assert.match(peekHtml, /牛奶/)
})

test('投票阶段：选票、确认、已投票和出局视角', () => {
  const aliveSeats = [1, 2, 4, 5]
  const room = makeRoom(makeVoting(2, { aliveSeats, ballotsCast: 1 }))
  const fresh = renderGame(room, UI_IDLE)
  assert.match(fresh, /第 1 轮 · 投票/)
  assert.match(fresh, /已投 <strong>1<\/strong> \/ 4 人/)
  assert.equal((fresh.match(/data-action="selectVote"/g) ?? []).length, 3)
  assert.equal(fresh.includes('data-seat="2"'), false)
  assert.match(fresh, /data-seat="1"/)
  assert.match(fresh, /data-seat="4"/)
  assert.match(fresh, /data-seat="5"/)
  assert.match(fresh, /请选择要投票的玩家<\/button>/)
  assert.match(fresh, /data-action="confirmVote"[^>]*disabled/)
  assert.equal((fresh.match(/aria-pressed="false"/g) ?? []).length, 3)
  assert.match(fresh, /匿名投票/)
  assert.match(fresh, /不能投自己；确认后不能修改/)

  const selected = renderGame(room, { selectedVote: 4, wordVisible: false })
  assert.equal((selected.match(/aria-pressed="true"/g) ?? []).length, 1)
  assert.match(selected, /class="candidate is-selected"[\s\S]*?data-seat="4"/)
  assert.match(selected, /确认投给 4 号<\/button>/)
  assert.doesNotMatch(selected, /data-action="confirmVote"[^>]*disabled/)

  // 选中的不是合法候选人：忽略选择
  const stale = renderGame(room, { selectedVote: 2, wordVisible: false })
  assert.equal((stale.match(/aria-pressed="true"/g) ?? []).length, 0)
  assert.match(stale, /请选择要投票的玩家<\/button>/)
  assert.match(stale, /data-action="confirmVote"[^>]*disabled/)

  const voted = renderGame(
    makeRoom(makeVoting(2, { aliveSeats, ballotsCast: 2, hasVoted: true })),
    UI_IDLE,
  )
  assert.match(voted, /已投票/)
  assert.match(voted, /等待其他玩家投票（<strong>2<\/strong> \/ 4）/)
  assert.equal(voted.includes('data-action="selectVote"'), false)
  assert.equal(voted.includes('data-action="confirmVote"'), false)
  assert.match(voted, /data-action="toggleWord"/)

  const outHtml = renderGame(
    makeRoom(makeVoting(3, { aliveSeats, ballotsCast: 1 })),
    UI_IDLE,
  )
  assert.match(outHtml, /你已出局/)
  assert.match(outHtml, /你已出局，本轮不能投票。等待其他玩家投票（1 \/ 4）。/)
  assert.equal(outHtml.includes('data-action="selectVote"'), false)
  assert.equal(outHtml.includes('data-action="toggleWord"'), false)

  // 昵称转义
  const players = [1, 2, 3, 4, 5].map((s) =>
    makePlayer(s, s === 4 ? { nickname: '<img src=x onerror=alert(1)>' } : {}),
  )
  const escapedRoom = makeRoom(makeVoting(2, { aliveSeats, ballotsCast: 1 }), { players })
  const escaped = renderGame(escapedRoom, { selectedVote: 4, wordVisible: false })
  assert.equal(escaped.includes('<img src=x'), false)
  assert.match(escaped, /&lt;img src=x onerror=alert\(1\)&gt;/)
})

test('投票结果：出局身份、得票、明细、保密与“继续”权限', () => {
  const room = makeRoom(makeVoteResult(1))
  const html = renderGame(room, UI_IDLE)
  assert.match(html, /第 1 轮 · 投票结果/)
  assert.match(html, /第 1 轮投票结果/)
  assert.match(html, /2 号 小明 出局/)
  assert.match(html, /身份：<strong class="role-name role-undercover">卧底<\/strong>/)
  assert.match(html, /只公布身份，不公布词语。/)
  assert.equal((html.match(/class="tally-row/g) ?? []).length, 5)
  assert.match(html, /class="tally-row is-top"[\s\S]*?2 号/)
  assert.equal((html.match(/class="ballot-chip"/g) ?? []).length, 5)
  assert.match(html, /<span>1 号<\/span>[\s\S]*?→[\s\S]*?<span>2 号<\/span>/)
  // 本轮尚未分出胜负：不给结算横幅，继续按钮进入下一轮
  assert.equal(html.includes('end-banner'), false)
  assert.match(html, /data-action="continueGame"/)
  assert.match(html, /进入第 2 轮发言<\/button>/)
  assert.equal(html.includes('查看结算'), false)
  // 词卡收起时，页面 HTML 里完全不出现词
  assert.equal(html.includes('牛奶'), false)
  assert.equal(html.includes('豆浆'), false)
  assert.match(html, /data-action="toggleWord"/)

  const peeked = renderGame(room, { selectedVote: null, wordVisible: true })
  assert.match(peeked, /牛奶/)
  assert.match(peeked, /收起/)

  // 不是房主：没有继续按钮，显示在等房主
  const waiting = renderGame(makeRoom(makeVoteResult(3)), UI_IDLE)
  assert.equal(waiting.includes('data-action="continueGame"'), false)
  assert.match(waiting, /等待房主点击「进入第 2 轮发言」/)
  assert.equal(waiting.includes('牛奶'), false)

  // 已出局的普通玩家：不显示词卡，但能看到结果并在等待房主
  const outView = renderGame(makeRoom(makeVoteResult(2)), UI_IDLE)
  assert.match(outView, /已出局/)
  assert.equal(outView.includes('data-action="toggleWord"'), false)
  assert.equal(outView.includes('data-action="continueGame"'), false)
  assert.match(outView, /等待房主点击「进入第 2 轮发言」/)
  assert.equal(outView.includes('豆浆'), false)

  // 房主已经被投出：仍然有“继续/查看结算”按钮，只是没有词卡
  const outHostView = renderGame(
    makeRoom(
      makeVoteResult(1, {
        aliveSeats: [2, 3, 4, 5],
        result: { outSeat: 1, outRoleId: 'civilian', outRoleName: '平民', topSeats: [1] },
      }),
    ),
    UI_IDLE,
  )
  assert.match(outHostView, /已出局/)
  assert.match(outHostView, /1 号 房主 出局/)
  assert.match(outHostView, /身份：<strong class="role-name role-civilian">平民<\/strong>/)
  assert.match(outHostView, /data-action="continueGame"/)
  assert.match(outHostView, /进入第 2 轮发言<\/button>/)
  assert.equal(outHostView.includes('data-action="toggleWord"'), false)

  // 已经分出胜负：显示本局结束横幅与“查看结算”
  const outcome: GameOutcome = {
    camp: 'good',
    reason: 'all-undercovers-out',
    sideAwards: [{ id: 'blank-survival', label: '白板存活到终局', winners: [5] }],
    winners: [1, 3, 4, 5],
  }
  const finished = renderGame(
    makeRoom(makeVoteResult(1, { outcome })),
    UI_IDLE,
  )
  assert.match(finished, /end-banner is-good/)
  assert.match(finished, /本局结束/)
  assert.match(finished, /好人阵营胜利/)
  assert.match(finished, /白板存活到终局：5 号 小美/)
  assert.match(finished, /查看结算<\/button>/)
  assert.equal(finished.includes('进入第 2 轮发言'), false)
  assert.equal(finished.includes('牛奶'), false)

  // 不是房主时：已分胜负也只显示在等房主点击“查看结算”
  const finishedWaiting = renderGame(
    makeRoom(makeVoteResult(3, { outcome })),
    UI_IDLE,
  )
  assert.equal(finishedWaiting.includes('data-action="continueGame"'), false)
  assert.match(finishedWaiting, /等待房主点击「查看结算」/)
  assert.match(finishedWaiting, /本局结束/)
})

test('投票结果平票：无人出局、不显示身份；房主可以继续，其他人等待房主', () => {
  const tieOptions = {
    aliveSeats: [1, 2, 3, 4, 5],
    result: {
        tie: true,
        outSeat: null,
        outRoleId: null,
        outRoleName: null,
        topSeats: [1, 2],
        tally: [
          { seat: 1, votes: 2 },
          { seat: 2, votes: 2 },
          { seat: 3, votes: 1 },
          { seat: 4, votes: 0 },
          { seat: 5, votes: 0 },
        ],
        ballots: [
          { voter: 1, target: 2 },
          { voter: 2, target: 1 },
          { voter: 3, target: 2 },
          { voter: 4, target: 1 },
          { voter: 5, target: 3 },
        ],
      },
  }
  const html = renderGame(makeRoom(makeVoteResult(5, tieOptions)), UI_IDLE)
  assert.match(html, /outcome-line is-tie/)
  assert.match(html, /平票，无人出局/)
  assert.match(html, /得票最高的是 1 号 房主、2 号 小明/)
  assert.equal(html.includes('role-name'), false)
  assert.equal((html.match(/class="tally-row is-top"/g) ?? []).length, 2)
  assert.equal(html.includes('data-action="continueGame"'), false)
  assert.match(html, /等待房主点击「进入第 2 轮发言」/)
  assert.equal(html.includes('end-banner'), false)

  // 房主看到继续按钮
  const hostHtml = renderGame(makeRoom(makeVoteResult(1, tieOptions)), UI_IDLE)
  assert.match(hostHtml, /平票，无人出局/)
  assert.match(hostHtml, /data-action="continueGame"/)
  assert.match(hostHtml, /进入第 2 轮发言<\/button>/)
})

test('结算：好人胜且白板存活——个人胜负、双方词语、全员身份与逐轮投票', () => {
  const history = [
    makeRecord(1, {
      outSeat: 2,
      ballots: DEFAULT_BALLOTS,
      tally: DEFAULT_TALLY,
      topSeats: [2],
    }),
  ]
  const game = makeResultView(1, {
    camp: 'good',
    undercoverSeats: [2],
    blankSeats: [5],
    deadSeats: [2],
    history,
  })
  const html = renderGame(makeRoom(game), UI_IDLE)
  assert.match(html, /本局结算/)
  assert.match(html, /本局胜利/)
  assert.match(html, /你赢了/)
  assert.match(html, /你是 1 号 · 平民 · 你的阵营获胜/)
  assert.match(html, /好人阵营胜利/)
  assert.match(html, /所有卧底都已出局/)
  assert.match(html, /白板存活到终局：5 号 小美/)
  assert.match(html, /平民词/)
  assert.match(html, /卧底词/)
  assert.match(html, /牛奶/)
  assert.match(html, /豆浆/)
  assert.equal((html.match(/class="reveal-row/g) ?? []).length, 5)
  assert.match(html, /reveal-row is-winner[^>]*>[\s\S]*?2 号[\s\S]*?小明[\s\S]*?卧底[\s\S]*?出局[\s\S]*?负/)
  assert.match(html, /reveal-row is-winner[^>]*>[\s\S]*?5 号[\s\S]*?小美[\s\S]*?白板[\s\S]*?存活[\s\S]*?胜/)
  assert.match(html, /无词语/)
  assert.match(html, /逐轮投票/)
  assert.equal((html.match(/class="history-item"/g) ?? []).length, 1)
  assert.match(html, /第 1 轮：<strong>2 号 小明 出局 · 卧底<\/strong>/)
  // 房主：下一局可用，返回大厅可用
  assert.match(html, /data-action="nextGame"/)
  assert.doesNotMatch(html, /data-action="nextGame"[^>]*disabled/)
  assert.match(html, /data-action="abortGame"/)
  assert.equal(html.includes('等待房主开始下一局'), false)

  // 普通玩家：没有下一局按钮，只看到等待房主
  const guestHtml = renderGame(makeRoom(game, { viewerSeat: 3 }), UI_IDLE)
  assert.equal(guestHtml.includes('data-action="nextGame"'), false)
  assert.equal(guestHtml.includes('data-action="abortGame"'), false)
  assert.match(guestHtml, /等待房主开始下一局/)
  assert.match(guestHtml, /你赢了/)
})

test('结算：卧底胜且白板存活——白板通过附加胜利获胜，平民失败；历史多轮渲染', () => {
  const history = [
    makeRecord(1, {
      outSeat: 1,
      outRoleId: 'civilian',
      outRoleName: '平民',
      ballots: [
        { voter: 1, target: 2 },
        { voter: 2, target: 1 },
        { voter: 3, target: 1 },
        { voter: 4, target: 1 },
        { voter: 5, target: 1 },
      ],
      tally: [
        { seat: 1, votes: 4 },
        { seat: 2, votes: 1 },
        { seat: 3, votes: 0 },
        { seat: 4, votes: 0 },
        { seat: 5, votes: 0 },
      ],
      topSeats: [1],
    }),
    makeRecord(2, { outSeat: 3, outRoleId: 'civilian', outRoleName: '平民' }),
    makeRecord(3, { outSeat: 4, outRoleId: 'civilian', outRoleName: '平民' }),
  ]
  const game = makeResultView(5, {
    camp: 'undercover',
    undercoverSeats: [2],
    blankSeats: [5],
    deadSeats: [1, 3, 4],
    history,
  })
  const html = renderGame(makeRoom(game), UI_IDLE)
  assert.match(html, /本局胜利/)
  assert.match(html, /你赢了/)
  assert.match(html, /你是 5 号 · 白板 · 达成「白板存活到终局」/)
  assert.match(html, /卧底阵营胜利/)
  assert.match(html, /存活卧底人数已达到其余存活玩家数/)
  assert.match(html, /白板存活到终局：5 号 小美/)
  assert.doesNotMatch(html, /data-action="nextGame"/)
  assert.match(html, /等待房主开始下一局/)
  assert.equal((html.match(/class="history-item"/g) ?? []).length, 3)
  assert.match(html, /第 1 轮：<strong>1 号 房主 出局 · 平民<\/strong>/)
  assert.match(html, /第 3 轮：<strong>4 号 小刚 出局 · 平民<\/strong>/)
  assert.match(html, /4 票/)
  // 2 号（卧底）胜、1 号（平民，已出局）负、5 号（白板）胜
  assert.match(html, /reveal-row is-winner[^>]*>[\s\S]*?2 号[\s\S]*?小明[\s\S]*?卧底[\s\S]*?存活[\s\S]*?胜/)
  assert.match(html, /reveal-row is-loser[^>]*>[\s\S]*?1 号[\s\S]*?房主[\s\S]*?平民[\s\S]*?出局[\s\S]*?负/)
  assert.match(html, /reveal-row is-winner[^>]*>[\s\S]*?5 号[\s\S]*?小美[\s\S]*?白板[\s\S]*?存活[\s\S]*?胜/)

  // 平民玩家视角：失败，没有附加胜利（每个座位都会收到以自己为视角的结算视图）
  const civilianGame = makeResultView(3, {
    camp: 'undercover',
    undercoverSeats: [2],
    blankSeats: [5],
    deadSeats: [1, 3, 4],
    history,
  })
  const civilianHtml = renderGame(makeRoom(civilianGame), UI_IDLE)
  assert.match(civilianHtml, /本局失败/)
  assert.match(civilianHtml, /你输了/)
  assert.match(civilianHtml, /你是 3 号 · 平民 · 你的阵营没有获胜/)
  assert.equal(civilianHtml.includes('达成「白板存活到终局」'), false)
})

test('结算：白板出局则白板失败，没有白板附加胜利；有人离线时房主不能开下一局', () => {
  const history = [makeRecord(1, { outSeat: 1, outRoleId: 'civilian', outRoleName: '平民' })]
  const game = makeResultView(5, {
    camp: 'undercover',
    undercoverSeats: [2],
    blankSeats: [5],
    deadSeats: [1, 3, 4, 5],
    history,
  })
  const html = renderGame(makeRoom(game), UI_IDLE)
  assert.match(html, /本局失败/)
  assert.match(html, /你输了/)
  assert.match(html, /你是 5 号 · 白板 · 你的阵营没有获胜/)
  assert.equal(html.includes('白板存活到终局'), false)
  assert.match(html, /reveal-row is-loser[^>]*>[\s\S]*?5 号[\s\S]*?小美[\s\S]*?白板[\s\S]*?出局[\s\S]*?负/)

  // 房主视角 + 3 号离线：下一局禁用并给出提示，返回大厅仍可用
  const players = [1, 2, 3, 4, 5].map((seat) =>
    makePlayer(seat, seat === 3 ? { online: false } : {}),
  )
  const offlineHtml = renderGame(makeRoom(game, { viewerSeat: 1, players }), UI_IDLE)
  assert.match(offlineHtml, /data-action="nextGame"[^>]*disabled/)
  assert.match(offlineHtml, /3 号离线，等待重连后才能开始下一局；也可以先返回大厅处理。/)
  assert.match(offlineHtml, /data-action="abortGame"/)
})

test('结算页：昵称与词语会转义；对局尚未同步时显示加载占位', () => {
  const history = [makeRecord(1, { outSeat: 2 })]
  const game = makeResultView(1, {
    camp: 'good',
    undercoverSeats: [2],
    blankSeats: [5],
    deadSeats: [2],
    history,
  })
  const players = [1, 2, 3, 4, 5].map((seat) =>
    makePlayer(seat, seat === 2 ? { nickname: '<img src=x onerror=alert(1)>' } : {}),
  )
  const html = renderGame(makeRoom(game, { players }), UI_IDLE)
  assert.equal(html.includes('<img src=x'), false)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)

  const startingRoom: RoomView = { ...makeRoom(makeReveal(1)), game: null }
  const starting = renderGame(startingRoom, UI_IDLE)
  assert.match(starting, /正在进入对局…/)
  assert.match(starting, /房间 AB2CD6/)
})
