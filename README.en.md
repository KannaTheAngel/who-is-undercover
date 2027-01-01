# Who is Undercover

[简体中文](./README.md) · **English**

A mobile-first H5 multiplayer game: every player joins the same room on their own phone, views their word privately, and votes from their own device — no host who knows both words.

> Current stage: Step 0 (repository setup) is complete. The rules and online architecture are settled; implementation starts with Step 1 (rules core and extension interfaces).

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

The rules core is therefore designed for extension from Step 1:

- Role registry: each role carries its own faction, word visibility, private view, optional actions, and winning rules.
- Phase pipeline: phases are ordered handlers, so a kill phase can be inserted after vote resolution or a guess phase before the result.
- Simultaneous actions: reuse the "public progress, private choices, resolve after everyone submits" pattern.
- Split outcome evaluation: faction wins and personal side wins are computed separately; Blank surviving is one of the latter.

## Tech Stack

- Vite 8 + TypeScript 7, mobile-first vanilla HTML/CSS (HTML string rendering)
- Node.js built-in test runner (runs `.test.ts` directly)
- Planned server: Node.js native HTTP + `ws`, room state kept in memory, one process serving both static files and WebSocket; the rules core runs on the server, so each client only receives data it is allowed to see

## Quick Start (Project Skeleton)

Requirements: Node.js >= 22.18.0 and npm.

```bash
npm install
npm run dev
```

Open the address printed in the terminal (default: <http://localhost:5173>). In the browser, press `F12` and switch to the mobile device view to preview the mobile layout.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the dev server (hot reload on save) |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run typecheck` | TypeScript type-check only |

## Project Structure

```text
who-is-undercover/
├─ public/
│  └─ favicon.svg            # Site icon
├─ src/
│  ├─ main.ts                # Placeholder landing page until Step 1 wires in the real UI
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

Upcoming folders: `src/game/` (rules core), `src/server/` (room and WebSocket server), `src/app/` and `src/ui/` (client UI).

## Roadmap

- [x] Step 0: repository setup; rules and online architecture settled
- [ ] Step 1: rules core and extension interfaces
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
