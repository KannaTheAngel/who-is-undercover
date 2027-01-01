# Who is Undercover

[简体中文](./README.md) · **English**

A mobile-first H5 multiplayer game: every player joins the same room on their own phone, views their word privately, and votes from their own device — no host who knows both words.

> Current stage: Step 3 (complete online game flow and UI) is complete, with follow-up adjustments applied: the speaking phase now only shows "Seat X starts, clockwise or counterclockwise" without a full order list, and Start voting / Continue / View result are all controlled by the host (even after the host is eliminated). On the same Wi-Fi, a group can play from creating a room all the way through the result and into the next game. Next is Step 4 (polish and public deployment guide).

## Rules (First Version)

- **Players and devices**: 3–12 players, one phone each. The player who creates the room is Seat 1 and the host; others join with a room code or link and take seats in join order. The host picks the player count, starts the game, taps Start voting, taps Continue / View result, starts the next game, and can end a stuck game — with no extra knowledge of the words. The host can still operate these flow buttons after being eliminated.
- **Role setup**: Undercover count = floor(players ÷ 3); one Blank by default for 5+ players (the host can turn this off), none for 3–4 players; everyone else is a Civilian.

| Players | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Undercover | 1 | 1 | 1 | 2 | 2 | 2 | 3 | 3 | 3 | 4 |
| Blank | 0 | 0 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| Civilian | 2 | 3 | 3 | 3 | 4 | 5 | 5 | 6 | 7 | 7 |

- **Dealing**: the server picks a related word pair at random, randomly decides which word is the civilian word and which is the undercover word, then randomly assigns roles and words to players.
  - Civilians and Undercover players each see only their own word on their own phone, with an identical UI; Undercover players are not told they are Undercover.
  - Blank sees "Blank" and their winning objective.
  - Each player confirms on their own page; once everyone has confirmed, the first speaking round begins.
- **Speaking**: each round a random surviving player starts, with a random clockwise or counterclockwise direction; the page only shows "Seat X starts, speaking clockwise / counterclockwise" and never lists the full order (actual seats around the table may not follow seat numbers — just speak in physical order). The random start skips eliminated players. Discussion happens in person; there is no timer on the page. During the game you can expand your own word card at any time (when collapsed, the word does not appear in the page HTML at all).
- **Starting the vote**: after everyone has spoken, the host taps "Start voting"; the host can still tap it after being eliminated. If the host leaves or goes offline after the game starts, the new host takes over under the host-succession rules.
- **Voting**: all surviving players vote at the same time on their own phones; no self-votes, no abstentions, and no changing a confirmed vote; until every ballot is in, the UI only shows "x / n voted" and never reveals any choice. A unique highest vote is eliminated and their role is revealed (Civilian / Undercover / Blank, not their word); a tie eliminates nobody. Eliminated players spectate for the rest of the game.
- **Rounds**: after the vote result is shown, the host taps continue — if no winner yet, the next speaking round starts with a new random start and direction; if the game is decided, the host taps "View result". A tie also moves on to the next speaking round.
- **Winning**:
  - All Undercover players are out: Good wins.
  - Surviving Undercover players ≥ all other surviving players (Civilians + Blank): Undercover wins.
  - Blank is a neutral faction: Blank wins by surviving to the end of the game (this can happen alongside either faction's win); if voted out, Blank loses.
  - Being eliminated is not losing: if your faction wins, eliminated members of that faction win too.
- **Result**: faction winner and reason, whether Blank survived to win, every player's role and both words, every round's tally and ballots, and each player's personal win/loss (Blank is judged separately by survival). When everyone is online, the host can start "Next game" in the same room with the same settings (avoiding recently used word pairs) or go back to the lobby.

## Planned Extensions (Not in First Version, Interfaces Reserved)

- **Blank word guess**: instead of winning automatically by surviving, Blank may have to guess the civilian word.
- **Post-vote kill**: after each vote, add a simultaneous action step where every surviving player may choose a player to kill or skip; an Undercover player's choice succeeds, while a good player's choice kills themself. Because Undercover players do not know their identity, this is a risky decision for everyone.
- **Angel**: sees both words at once but does not know which one is the undercover word.

Extension points already in place:

- **Role registry** (`roles.ts`): each role is a `RoleDefinition` carrying its name, camp, and word visibility `wordAccess` (`civilian` / `undercover` / `both` / `none`). `createGame` accepts custom `roles` and `roleComposition`, and dealing, private views, and faction outcomes all follow the role definition automatically. A test-only "Angel" role (`wordAccess: 'both'`, with the two words shown in random order) already proves this works without engine changes.
- **Side-award rules** (`outcome.ts`): faction win (all Undercovers out → Good wins; surviving Undercovers ≥ all other survivors → Undercover wins) and side awards are evaluated separately. The only default rule is `BLANK_SURVIVAL_RULE` (Blank survives to the end). `createGame` accepts `sideAwardRules` to replace or add rules, so a future Blank word guess can simply replace this rule.
- **Centralized phase entry points** (`engine.ts`): the complete flow is `createGame → confirmWord → beginVoting → castVote → continueAfterVote`; every transition is a pure function returning new state. Speaking start/direction (`buildSpeechOrder`; internal order is not sent to clients), vote resolution (`resolveVoteRound`), and outcome evaluation (`evaluateOutcome`) are standalone functions. A future post-vote kill or guess phase can be attached around `continueAfterVote` without changing existing phase rules, and simultaneous actions keep using the same "public progress, private choices, resolve after everyone submits" pattern.

## Tech Stack

- **Frontend**: Vite 8 + TypeScript 7, mobile-first vanilla HTML/CSS (HTML string rendering), no UI framework
- **Tests**: Node.js built-in test runner (runs `.test.ts` directly)
- **Server**: Node.js native `http` + [`ws`](https://github.com/websockets/ws); one process serves static files, `/api/health`, and `/ws`; room state lives in memory with no database

## What You Can Do Now (Step 3 Acceptance)

- **Home and lobby**:
  - Create a room (optional nickname, default "Player N", max 12 characters; choose 3–12 players; Blank toggle for 5+) or join with a 6-character room code. Opening an invite link (`?room=CODE`) puts "Join room" first with the code filled in. The host can copy the invite link.
  - The lobby shows seats, nicknames, host/you tags, ready/not-ready/offline, and empty seats live. The host can change the player count (never below the number joined) and the Blank toggle. Everyone, including the host, must ready up; the host can start only when the room is full and everyone is online and ready.
  - Leaving or being removed in the lobby shifts later seats down; if the host leaves, goes offline, or is the only one left offline, host passes to the lowest-numbered online player. The host can remove offline players.
- **Deal confirmation**: after the host starts, each phone shows only its own word or "Blank", with no role name. Tapping "Got it, confirm word" ("Got it, confirm identity" for Blank) hides the card and shows "Waiting for other players (x / n)" with a progress bar; while waiting you can expand "View word / View identity" and collapse it again.
- **Speaking**: only shows "Seat X starts, speaking clockwise / counterclockwise" and a hint to follow the physical direction around the table; no full order list and no list of other players' seats. The host's page has the "Start voting" button (still shown after the host is eliminated); others see "Waiting for the host to tap Start voting". Eliminated non-host players see "You are out" and spectate.
- **Voting**: shows "x / n voted" and a progress bar. Surviving players who have not voted see the candidate list (alive and not yourself), select a candidate, then tap "Confirm vote for Seat X". After confirming it becomes "Voted, waiting for others (x / n)" and cannot be changed; other players' votes do not reset a candidate you have already selected. Eliminated players see "You cannot vote this round".
- **Vote result**: shows tally bars, every ballot as voter → target, the eliminated player's role (role only, never their word) or "Tie, nobody is out"; when the game is decided it shows a "Game over" banner and any side awards. The host sees "Go to round N+1" or "View result" (still shown after the host is eliminated); others see "Waiting for the host to tap …".
- **Result**: each player sees a personal banner ("You win / You lose" with reasons; Blank is judged by survival), the faction winner and reason, Blank side win, the civilian word and undercover word, all players' roles/words/alive status/win-lose badges, and every round's tally and ballots. The host sees "Next game" and "Back to lobby": if anyone is offline "Next game" is disabled with a hint to wait or go back to the lobby; non-hosts see "Waiting for the host to start the next game".
- **Next game and back to lobby**: Next game keeps the room and settings, deals again, and avoids recently used word pairs. Back to lobby resets everyone to not ready so the host can change the player count or Blank toggle. The host can go back to the lobby at any point during a game to recover a stuck round.
- **Reconnect**: the token lives in `localStorage`; refreshing or reopening the same address restores the same seat, phase, and current view (deal, speaking, voting, vote result, or result). Reconnecting with the same token from a new page kicks the old page; removed/replaced players return home with a message.
- **Leaving**: every game phase has "Leave room". Leaving in the lobby frees the seat; leaving during a game only marks the seat offline and keeps it, so the host can go back to the lobby and remove offline players.
- **Not included yet**: public deployment docs (Step 4), Blank word guess / post-vote kill / Angel, spectators, accounts.

## Quick Start

Requirements: Node.js >= 22.18.0 and npm.

```bash
npm install
npm run build
npm start
```

On startup the terminal prints the local and LAN addresses, for example:

```text
谁是卧底服务已启动
本机访问：http://localhost:8787
局域网访问（手机和电脑连同一个 Wi-Fi 时使用）：
  http://192.168.1.23:8787
```

On the same Wi-Fi, open the LAN address in a phone browser (allow "Private networks" if Windows Firewall asks on first run). If a player cannot open it, the router or office Wi-Fi is usually blocking device-to-device traffic; Step 4 will document deploying to a small public server.

For development, use two terminals:

```bash
# Terminal 1: server with --watch on port 8787
npm run dev:server

# Terminal 2: Vite dev server on port 5173, proxying /api and /ws to 8787
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the frontend dev server (hot reload on save) |
| `npm run dev:server` | Start the server with auto-restart |
| `npm run build` | Type-check and build the frontend to `dist/` |
| `npm start` | Start the server, serving both `dist/` pages and WebSocket |
| `npm run preview` | Preview the production build locally (also proxies to 8787) |
| `npm run typecheck` | TypeScript type-check only |
| `npm test` | Run automated tests for the rules core, server, and UI rendering |

Environment variables: `PORT` (default `8787`), `HOST` (default `0.0.0.0`), `DIST_DIR` (default `dist` under the current directory), `HEARTBEAT_MS` (WebSocket heartbeat interval, default 30000, `0` disables), `SWEEP_MS` (cleanup timer interval, default 60000), `EMPTY_ROOM_TTL_MS` (how long a fully offline room is kept, default 600000).

## Rules Core (Step 1 Complete)

`src/game/` is a pure TypeScript rules layer with no dependency on the page, DOM, network, or clock:

```text
src/game/
├─ roles.ts        # Role definitions (name, camp, word visibility) and role count table
├─ random.ts       # Injectable random source, seeded RNG, shuffle
├─ wordPairs.ts    # 120 word pairs, bank validation, pair selection and random orientation
├─ errors.ts       # Rule errors with error codes
├─ state.ts        # Players, phases, vote records, complete game state
├─ setup.ts        # Role composition validation, dealing, per-role private words
├─ speech.ts       # Random speaking start, direction and internal order (clients receive only start/direction)
├─ voting.ts       # Legal candidates, tally, ties, elimination
├─ outcome.ts      # Faction outcome, side-award rules, Blank survival rule
├─ engine.ts       # State machine: confirm → speech → voting → vote result → next round or result
├─ view.ts         # getPlayerView: per-seat, per-phase trimmed player view
├─ index.ts        # Public exports
└─ __tests__/      # Node.js automated tests
```

State flow:

```text
createGame
   │
   ▼
reveal ──confirmWord × players──► speech ──beginVoting (host)──► voting
                                                                      │
                                                    castVote × alive players
                                                                      ▼
                speech (next round, new random order) ◄── continueAfterVote ── voteResult
                               │
                               └─ winner decided → continueAfterVote → result
```

Key design:

- **Full truth vs player view**: `GameState` holds every role, both words, all ballots, and the full history; `getPlayerView(state, seat)` builds a fresh object containing only what that seat may see in the current phase. Civilian and Undercover cards have exactly the same shape (only `kind` and `words`) with no role name; Blank is `kind: 'empty'`. The speaking phase only exposes the start seat and direction, not a full order; speaking and voting phases contain no other words, roles, or unsubmitted votes; the vote-result phase reveals that round's tally, every ballot, and the eliminated player's role (but not their word); only the result phase reveals all roles, both words, side awards, and every round's ballots. Who may tap flow buttons (Start voting, Continue, View result, Next game) is determined by the room's host role and is not part of the game state.
- **Reproducible randomness**: `createSeededRng(seed)` drives word-pair selection, role dealing, speaking order, and the display order of both words for extended roles; tests always use fixed seeds.
- **Word bank**: `wordPairs.ts` contains 120 common word pairs and randomly swaps which side gets which word each game; `excludeWordPairIds` skips recently used pairs and falls back to the full bank if everything is excluded.
- **Strict validation and immutable state**: invalid player counts, bad role compositions, duplicate confirmations, self-votes, votes for eliminated players, duplicate votes, and wrong-phase actions all throw `GameRuleError` with an error code. Every action returns new state; tests deep-freeze input state to prove the engine never mutates it. Flow-button permission (host only) is enforced by the server before calling the rules core.
- **Extension points**: see "Planned Extensions" above.

## Online Server and Rooms (Step 2 Complete, Step 3 Wired Up)

```text
src/server/
├─ protocol.ts     # Message types, RoomView, error codes, parsing and normalization helpers
├─ rooms.ts        # In-memory room manager: lobby, seats, host succession, reconnect, game actions, next game
├─ server.ts       # HTTP static files + /api/health + /ws upgrade + heartbeat + room cleanup
├─ main.ts         # Entry point: env vars, prints local and LAN addresses
└─ __tests__/      # Real HTTP / WebSocket integration tests (lobby + full game flow)
```

**Protocol** (JSON text only, 16 KB per message max):

- Client → server commands:
  - Lobby: `createRoom`, `joinRoom`, `rejoinRoom`, `leaveRoom`, `setReady`, `setSettings`, `kickPlayer`, `startGame`, `abortGame`;
  - Game: `confirmWord`, `beginVoting`, `castVote { target }`, `continueGame`, `nextGame`;
  - Commands may carry a `requestId`, echoed back on errors.
- Server → client messages:
  - `{ type: 'room', room: RoomView }`: after every state change the server builds a snapshot per seat — only that player's own token (`you.token`), the public seat list, and that seat's rules-core `PlayerView` (`room.game`). The full game state is never sent to clients.
  - `{ type: 'error', code, message, requestId? }`: failures with error codes. Besides lobby errors, rules-core codes `WRONG_PHASE`, `ALREADY_CONFIRMED`, `SEAT_ELIMINATED`, `INVALID_VOTE_TARGET`, `SELF_VOTE`, and `ALREADY_VOTED` are returned verbatim to the acting client; non-host flow-button actions return `NOT_HOST`.
- When a newer page takes over the same token, the old connection gets `REPLACED` and closes with 4001; when kicked by the host it gets `KICKED` and closes with 4002. Neither case auto-reconnects into the old room.

**Game flow (server-authoritative)**:

- Start: the host triggers `startGame` once start conditions hold; the server calls rules-core `createGame` and keeps the game's RNG in room memory. Each game / next game avoids word pairs already used in this room.
- Deal: `confirmWord` only acts on behalf of the caller; after everyone confirms, the engine builds the first speaking round's start seat and direction and enters `speech`.
- Speaking and voting: `beginVoting` is allowed only for the host (even if the host is already eliminated); `castVote` only allows an alive, not-yet-voted player to target another alive player; the last ballot makes the engine tally and enter `voteResult`. Every step is validated by the rules core, and error codes are mapped back to the client; non-host flow-button actions return `NOT_HOST`.
- Continue: `continueGame` is allowed only for the host in `voteResult` (even if the host is eliminated); with no winner it enters the next `speech`, otherwise `result`.
- Next game: `nextGame` is allowed only for the host in `result` when every player is online; it creates a new game and broadcasts the new deal views. `abortGame` lets the host return to the lobby from any game phase (resetting ready), to recover a stuck game.
- Reconnect: tokens are bound to seats; disconnecting during a game only marks offline, and `rejoinRoom` restores the current phase, speaking start seat and direction, voting progress, or result view.

**Room rules**:

- Room codes are 6 characters from an alphabet without `0/O/1/I`; rooms live in memory only.
- The creator is Seat 1 and the host; join order is seat order; when someone leaves or is removed in the lobby, later seats shift down.
- Start voting, Continue / View result, Next game, and Back to lobby are all operated by the current host; being eliminated does not remove host status, so the host can keep controlling the flow.
- If the host leaves, goes offline, or is the only one left offline, host passes to the lowest-numbered online player; when the original host reconnects they become a regular player and flow buttons move to the new host.
- Disconnecting does not free a seat immediately: in the lobby the host can remove offline players; during a game the seat waits for reconnect. Rooms where everyone has been offline past the TTL are cleaned up.
- WebSocket heartbeats detect dead connections every 30 seconds; reconnect uses a random token of 128+ bits stored in `localStorage`.

## Automated Tests and Client Structure

```text
src/app/
└─ roomSocket.ts   # Browser WebSocket wrapper: connect, auto-reconnect, no reconnect on 4001/4002
src/ui/
├─ html.ts             # HTML escaping
├─ renderHome.ts       # Home page (create/join, player count stepper, Blank toggle)
├─ renderLobby.ts      # Lobby (seats, empty seats, ready, host settings, start conditions)
├─ renderGame.ts       # Full game UI (deal confirm, speaking start/direction, voting, vote result, result, word card, host flow buttons)
├─ renderApp.ts        # Picks the screen from connection and room state, shows banners/toasts
└─ __tests__/
src/main.ts            # Event delegation, session storage, auto-reconnect, game actions, local UI state
```

Automated test coverage:

- Rules core: role setup, Blank toggle, randomness, custom word banks/roles, speaking start/direction (and internal order), voting and ties, every outcome and Blank boundary, per-seat view secrecy, full random games for 3–12 players with record replay;
- Server lobby: HTTP health/static caching/SPA fallback/path traversal/unbuilt-dist message, create/join/full/invalid params, nickname normalization, host settings, ready and start conditions, deal-view isolation (each player sees only their own word or Blank, tokens never leak), reconnect and old-connection replacement, host succession, seat compaction and last-player room deletion, kicking players, leaving/reconnecting during a game, offline-room TTL cleanup, protocol robustness and oversized-message close;
- Server game flow: a full 3-player game from confirm to voting out the Undercover, result, and next game; tie re-round; a 5-player Undercover parity win with Blank surviving alongside; round-by-round civilian eliminations; next-game word pair change; phase/permission/self-vote/invalid-target/duplicate-vote validation for every game action; an eliminated host can still start voting and continue; after host succession the new host controls the flow while the reconnected original host loses those permissions; no next game while someone is offline; reconnect mid-game restores the phase and speaking start/direction and voting continues;
- UI rendering: home, lobby, deal confirm (unconfirmed/confirmed/word card expand-collapse), speaking (only start seat + direction, no full order list; host / regular player / eliminated host / eliminated regular player), voting (fresh/selected/voted/eliminated), vote result (out/tie/decided/host vs non-host buttons/eliminated host can still continue), result (faction win/personal win/Blank outcome/offline-disabled next game/multi-round history/escaping), plus connection states, restoring, and toast messages.

## Project Structure

```text
who-is-undercover/
├─ public/favicon.svg
├─ src/
│  ├─ game/                  # Rules core and tests
│  ├─ server/                # Room/WebSocket server and integration tests
│  ├─ app/roomSocket.ts      # Browser WebSocket wrapper
│  ├─ ui/                    # HTML string renderers and tests
│  ├─ main.ts                # Browser entry: connection, events, state
│  └─ style.css              # Mobile-first UI styles
├─ .github/CODEOWNERS
├─ index.html
├─ vite.config.ts            # Dev/preview proxy for /api and /ws to 8787
├─ package.json
├─ package-lock.json
├─ tsconfig.json
├─ README.md
└─ README.en.md
```

## Roadmap

- [x] Step 0: repository setup; rules and online architecture settled
- [x] Step 1: rules core and extension interfaces
- [x] Step 2: online server and room system (lobby, reconnect, deal preview)
- [x] Step 3: complete online game flow and UI (confirm word, speaking, voting, tally, result, next game)
- [ ] Step 4: polish and public deployment guide
- [ ] Later: Blank word guess, post-vote kill, Angel, and other extensions

## Version Management

- The `main` branch is protected: every change goes through a PR, force pushes and deletion are blocked, and admins are not exempt.
- As the sole maintainer, the owner self-reviews and merges their own PRs.
- `node_modules/` and `dist/` are generated locally, ignored by `.gitignore`, and never committed.
- `package.json` and `package-lock.json` are committed together so dependency versions stay reproducible.
- Keep commit messages short and clear, e.g. `feat: add player card`, `docs: update rules`, `fix: fix vote error`.
