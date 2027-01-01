# Who is Undercover

[简体中文](./README.md) · **English**

A mobile-first H5 multiplayer game: every player joins the same room on their own phone, views their word privately, and votes from their own device — no host who knows both words.

> Current stage: Step 2 (online server and room system) is complete. On the same Wi-Fi, multiple phones can now create/join a room, ready up, let the host start the game, and see their own dealt card. Reconnect, host succession, and empty-room cleanup all work. The full confirm, speaking, voting, and result screens arrive in Step 3.

## Rules (First Version)

- **Players and devices**: 3–12 players, one phone each. The player who creates the room is Seat 1 and the host; others join with a room code or link and take seats in join order. The host only picks the player count, starts the game, and starts the next game — with no extra knowledge of the words.
- **Role setup**: Undercover count = floor(players ÷ 3); one Blank by default for 5+ players (the host can turn this off), none for 3–4 players; everyone else is a Civilian.

| Players | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Undercover | 1 | 1 | 1 | 2 | 2 | 2 | 3 | 3 | 3 | 4 |
| Blank | 0 | 0 | 1 | 1 | 1 | 1 | 1 | 1 | 1 | 1 |
| Civilian | 2 | 3 | 3 | 3 | 4 | 5 | 5 | 6 | 7 | 7 |

- **Dealing**: the server picks a related word pair at random, randomly decides which word is the civilian word and which is the undercover word, then randomly assigns roles and words to players.
  - Civilians and Undercover players each see only their own word on their own phone, with an identical UI; Undercover players are not told they are Undercover.
  - Blank sees "Blank" and their winning objective.
  - Each player confirms on their own page; once everyone has confirmed, the speaking order is shown.
- **Speaking**: each round a random surviving player starts, with a random clockwise or counterclockwise direction; the page shows the full order, skipping eliminated players. Discussion happens in person; there is no timer on the page.
- **Starting the vote**: Seat 1 taps "Start voting"; if Seat 1 is out, the lowest-numbered surviving player does.
- **Voting**: all surviving players vote at the same time on their own phones; no self-votes, no abstentions, and no changing a confirmed vote; no choices are revealed until every ballot is in. A unique highest vote is eliminated and their role is revealed (Civilian / Undercover / Blank, not their word); a tie eliminates nobody.
- **Rounds**: after each elimination and role reveal, the server checks for a winner; if the game continues, the next speaking round starts with a new random start and direction.
- **Winning**:
  - All Undercover players are out: Good wins.
  - Surviving Undercover players ≥ all other surviving players (Civilians + Blank): Undercover wins.
  - Blank is a neutral faction: Blank wins by surviving to the end of the game (this can happen alongside either faction's win); if voted out, Blank loses.
- **Result**: all roles, both words, whether Blank survived to win, and every round's ballots are revealed. "Next game" deals again in the same room with the same settings.

## Planned Extensions (Not in First Version, Interfaces Reserved)

- **Blank word guess**: instead of winning automatically by surviving, Blank may have to guess the civilian word.
- **Post-vote kill**: after each vote, add a simultaneous action step where every surviving player may choose a player to kill or skip; an Undercover player's choice succeeds, while a good player's choice kills themself. Because Undercover players do not know their identity, this is a risky decision for everyone.
- **Angel**: sees both words at once but does not know which one is the undercover word.

Extension points already in place:

- **Role registry** (`roles.ts`): each role is a `RoleDefinition` carrying its name, camp, and word visibility `wordAccess` (`civilian` / `undercover` / `both` / `none`). `createGame` accepts custom `roles` and `roleComposition`, and dealing, private views, and faction outcomes all follow the role definition automatically. A test-only "Angel" role (`wordAccess: 'both'`, with the two words shown in random order) already proves this works without engine changes.
- **Side-award rules** (`outcome.ts`): faction win (all Undercovers out → Good wins; surviving Undercovers ≥ all other survivors → Undercover wins) and side awards are evaluated separately. The only default rule is `BLANK_SURVIVAL_RULE` (Blank survives to the end). `createGame` accepts `sideAwardRules` to replace or add rules, so a future Blank word guess can simply replace this rule.
- **Centralized phase entry points** (`engine.ts`): the complete flow is `createGame → confirmWord → beginVoting → castVote → continueAfterVote`; every transition is a pure function returning new state. Speaking order (`buildSpeechOrder`), vote resolution (`resolveVoteRound`), and outcome evaluation (`evaluateOutcome`) are standalone functions. A future post-vote kill or guess phase can be attached around `continueAfterVote` without changing existing phase rules, and simultaneous actions keep using the same "public progress, private choices, resolve after everyone submits" pattern.

## Tech Stack

- **Frontend**: Vite 8 + TypeScript 7, mobile-first vanilla HTML/CSS (HTML string rendering), no UI framework
- **Tests**: Node.js built-in test runner (runs `.test.ts` directly)
- **Server**: Node.js native `http` + [`ws`](https://github.com/websockets/ws); one process serves static files, `/api/health`, and `/ws`; room state lives in memory with no database

## What You Can Do Now (Step 2 Acceptance)

- **Create / join a room**: enter an optional nickname (default "Player N", max 12 characters), choose 3–12 players, and set the Blank toggle (effective from 5 players). Or join with a 6-character room code. A new room gives you a room code and an invite link (`?room=CODE`); the host can copy the invite link.
- **Lobby**:
  - See every seat live — who is in it, ready or not, online or offline — plus empty seats.
  - The host can adjust the player count (never below the number of joined players) and the Blank toggle; turning Blank off gives the extra seat to Civilians.
  - Everyone, including the host, must ready up; only when the room is full and everyone is online and ready does the host's "Start game" button enable.
  - The host can remove offline players; anyone can leave the room.
- **Seats and host**:
  - When someone leaves or is removed in the lobby, later seat numbers shift down to stay contiguous 1→N; if the host leaves or goes offline, host passes to the lowest-numbered online player.
  - Leaving or disconnecting during a game does not compact seats; the player is just marked offline and the token can still reconnect.
- **Deal preview**: when the host starts, the server deals using the rules core; each phone shows only its own word or "Blank", with Civilians and Undercover players seeing identical card structure. The host can tap "End game and return to lobby" to reset the round (after Step 3 this entry remains as "host ends a stuck game").
- **Reconnect**: the player token is stored in browser `localStorage`; refreshing or reopening the same address returns to the same seat with ready state and current screen restored. Reconnecting with the same token from a new page kicks the old page; removed/replaced players return to the home page with a message.
- **Room cleanup**: rooms where every player has been offline for more than 10 minutes (configurable) are removed; server restarts also clear in-memory rooms.
- **Not included yet**: confirm word, speaking order, voting, tally, result, next game, and public deployment docs — those come in Steps 3 and 4.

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
├─ speech.ts       # Random speaking start/direction/order, voting starter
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
reveal ──confirmWord × players──► speech ──beginVoting (voting starter)──► voting
                                                                            │
                                                        castVote × alive players
                                                                            ▼
                      speech (next round, new random order) ◄── continueAfterVote ── voteResult
                                         │
                                         └─ winner decided → continueAfterVote → result
```

Key design:

- **Full truth vs player view**: `GameState` holds every role, both words, all ballots, and the full history; `getPlayerView(state, seat)` builds a fresh object containing only what that seat may see in the current phase. Civilian and Undercover cards have exactly the same shape (only `kind` and `words`) with no role name; Blank is `kind: 'empty'`. Speaking and voting phases contain no other words, roles, or unsubmitted votes; the vote-result phase reveals that round's tally, every ballot, and the eliminated player's role (but not their word); only the result phase reveals all roles, both words, side awards, and every round's ballots.
- **Reproducible randomness**: `createSeededRng(seed)` drives word-pair selection, role dealing, speaking order, and the display order of both words for extended roles; tests always use fixed seeds.
- **Word bank**: `wordPairs.ts` contains 120 common word pairs and randomly swaps which side gets which word each game; `excludeWordPairIds` skips recently used pairs and falls back to the full bank if everything is excluded.
- **Strict validation and immutable state**: invalid player counts, bad role compositions, duplicate confirmations, voting started by the wrong seat, self-votes, votes for eliminated players, duplicate votes, and wrong-phase actions all throw `GameRuleError` with an error code. Every action returns new state; tests deep-freeze input state to prove the engine never mutates it.
- **Extension points**: see "Planned Extensions" above.

## Online Server and Rooms (Step 2 Complete)

```text
src/server/
├─ protocol.ts     # Message types, RoomView, error codes, parsing and normalization helpers
├─ rooms.ts        # In-memory room manager: lobby, seats, host succession, ready/start/abort, reconnect
├─ server.ts       # HTTP static files + /api/health + /ws upgrade + heartbeat + room cleanup
├─ main.ts         # Entry point: env vars, prints local and LAN addresses
└─ __tests__/      # Real HTTP / WebSocket integration tests
```

**Protocol** (JSON text only, 16 KB per message max):

- Client → server commands: `createRoom`, `joinRoom`, `rejoinRoom`, `leaveRoom`, `setReady`, `setSettings`, `kickPlayer`, `startGame`, `abortGame`. Commands may carry a `requestId`, echoed back on errors.
- Server → client messages:
  - `{ type: 'room', room: RoomView }`: after every room change, the server builds a snapshot per seat — containing only that player's own token (`you.token`), the public seat list, and, once the game has started, that seat's rules-core `PlayerView` (`room.game`). The full game state is never sent to clients.
  - `{ type: 'error', code, message, requestId? }`: failures with error codes such as `ROOM_NOT_FOUND`, `ROOM_FULL`, `GAME_IN_PROGRESS`, `NOT_HOST`, `NOT_ALL_READY`, `PLAYER_OFFLINE`, `ROOM_NOT_FULL`, `KICKED`, `REPLACED`.
- When a newer page takes over the same token, the old connection gets `REPLACED` and closes with 4001; when kicked by the host it gets `KICKED` and closes with 4002. Neither case auto-reconnects into the old room.

**Room rules**:

- Room codes are 6 characters from an alphabet without `0/O/1/I`; rooms live in memory only.
- The creator is Seat 1 and the host; join order is seat order; when someone leaves or is removed in the lobby, later seats shift down.
- Disconnecting does not free a seat immediately: in the lobby the host can remove offline players; during a game the seat waits for reconnect. Rooms where everyone has been offline past the TTL are cleaned up.
- WebSocket heartbeats detect dead connections every 30 seconds; reconnect uses a random token of 128+ bits stored in `localStorage`.
- Start conditions: host, full room, all players online, and everyone ready. Starting calls the rules core's `createGame` and avoids word pairs already used in this room.
- For now, "End game and return to lobby" is triggered by the host during a game; it clears the current game and resets everyone to not ready.

Client side:

```text
src/app/
└─ roomSocket.ts   # Browser WebSocket wrapper: connect, auto-reconnect, no reconnect on 4001/4002
src/ui/
├─ html.ts             # HTML escaping
├─ renderHome.ts       # Home page (create/join, player count stepper, Blank toggle)
├─ renderLobby.ts      # Lobby (seats, empty seats, ready, host settings, start conditions)
├─ renderGamePreview.ts# Deal preview (only your own word or "Blank")
├─ renderApp.ts        # Picks the screen from connection and room state, shows banners/toasts
└─ __tests__/
src/main.ts            # Event delegation, session storage, auto-reconnect and join flows
```

Automated test coverage:

- Rules core: role setup, Blank toggle, randomness, custom word banks/roles, speaking order, voting and ties, every outcome and Blank boundary, per-seat view secrecy, full random games for 3–12 players with record replay;
- Server: HTTP health/static caching/SPA fallback/path traversal/unbuilt-dist message, create/join/full/invalid params, nickname normalization, host settings, ready and start conditions, deal-view isolation (each player sees only their own word or Blank, tokens never leak), new word pair for the next game, reconnect and old-connection replacement, host succession, lobby seat compaction and last-player room deletion, kicking players, leaving/reconnecting during a game and new-host abort, offline-room TTL cleanup, protocol robustness and oversized-message close;
- UI: home/lobby/deal-preview/connection-banner rendering, start-button conditions, boundary buttons disabled, HTML escaping.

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
- [ ] Step 3: complete online game UI (confirm word, speaking order, voting, tally, result, next game)
- [ ] Step 4: polish and public deployment guide
- [ ] Later: Blank word guess, post-vote kill, Angel, and other extensions

## Version Management

- The `main` branch is protected: every change goes through a PR, force pushes and deletion are blocked, and admins are not exempt.
- As the sole maintainer, the owner self-reviews and merges their own PRs.
- `node_modules/` and `dist/` are generated locally, ignored by `.gitignore`, and never committed.
- `package.json` and `package-lock.json` are committed together so dependency versions stay reproducible.
- Keep commit messages short and clear, e.g. `feat: add player card`, `docs: update rules`, `fix: fix vote error`.
