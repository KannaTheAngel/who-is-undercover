# Who is Undercover

[简体中文](./README.md) · **English**

A mobile-first H5 multiplayer game: every player joins the same room on their own phone, views their word privately, and votes from their own device — no host who knows both words.

> Current stage: Step 1 (rules core and extension interfaces) is complete. The full round flow for the three launch roles, per-seat view trimming, and the extension interfaces are implemented and covered by automated tests. The page is still a placeholder; Step 2 (online server and room system) is next.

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

- Vite 8 + TypeScript 7, mobile-first vanilla HTML/CSS (HTML string rendering)
- Node.js built-in test runner (runs `.test.ts` directly)
- Planned server: Node.js native HTTP + `ws`, room state kept in memory, one process serving both static files and WebSocket; the rules core runs on the server, so each client only receives data it is allowed to see

## Quick Start

Requirements: Node.js >= 22.18.0 and npm.

```bash
npm install
npm run dev
```

Open the address printed in the terminal (default: <http://localhost:5173>). The page is still a placeholder for now; press `F12` and switch to the mobile device view to preview the mobile layout.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the dev server (hot reload on save) |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run typecheck` | TypeScript type-check only |
| `npm test` | Run the automated tests for the rules core |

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

Test coverage:

- Role setup for 3–12 players, Blank toggle, randomness of roles/Blank seat/word orientation, word bank integrity, custom word banks, excluded pairs;
- Speaking order (including skipping eliminated seats, random start/direction, starter fallback);
- Vote candidates, unique highest vote, two-way and multi-way ties, eliminated players excluded;
- Faction outcomes, Blank counted among "other surviving players", Blank surviving/eliminated, Blank co-winning, replacing side-award rules, a custom "Angel" role;
- View fields and secrecy per phase (per-seat JSON checks that no other player's word or role leaks);
- Full automated games for 3–12 players across many seeds, with a replay check of every vote record.

## Project Structure

```text
who-is-undercover/
├─ public/
│  └─ favicon.svg            # Site icon
├─ src/
│  ├─ game/                  # Rules core, player views, automated tests (see above)
│  ├─ main.ts                # Placeholder page; real UI arrives from Step 2 onward
│  └─ style.css
├─ .github/
│  └─ CODEOWNERS
├─ index.html                # Page shell
├─ package.json              # Project info and scripts
├─ package-lock.json         # Locked dependency versions (committed to Git)
├─ tsconfig.json             # TypeScript config
├─ README.md                 # Chinese README
└─ README.en.md              # English README
```

Upcoming folders: `src/server/` (room and WebSocket server), `src/app/` and `src/ui/` (client UI).

## Roadmap

- [x] Step 0: repository setup; rules and online architecture settled
- [x] Step 1: rules core and extension interfaces
- [ ] Step 2: online server and room system
- [ ] Step 3: complete online game UI
- [ ] Step 4: polish
- [ ] Later: Blank word guess, post-vote kill, Angel, and other extensions

## Version Management

- The `main` branch is protected: every change goes through a PR, force pushes and deletion are blocked, and admins are not exempt.
- As the sole maintainer, the owner self-reviews and merges their own PRs.
- `node_modules/` and `dist/` are generated locally, ignored by `.gitignore`, and never committed.
- `package.json` and `package-lock.json` are committed together so dependency versions stay reproducible.
- Keep commit messages short and clear, e.g. `feat: add player card`, `docs: update rules`, `fix: fix vote error`.
