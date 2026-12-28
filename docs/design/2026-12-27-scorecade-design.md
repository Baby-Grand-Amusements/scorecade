# Scorecade: design

Date: 2026-12-27 · Status: approved 2026-12-27

Items marked **(my call)** were chosen while writing this, not by the owner. They are the ones to check.

## Why

`shwimp-scores` gives five browser games shared scoreboards. It works, but only for its owner: the boards, the allowed sites and the service's address are built in. The owner always meant it to be a library other people could use.

Adding it to those five games also showed where the work goes. Sending a score took about 5 lines per game. The other 70 to 190 went on the results screen: laying it out, hiding it until the scores were in, keeping Enter and Escape sensible, and stopping phones from zooming. Every game solved the same problems again.

Scorecade is a new SDK built from what was learned. A developer who has never met us should be able to add scoreboards to a game in an afternoon, using only the README.

## What the owner decided

- A fresh public repository called `scorecade`, set up as a pnpm workspace with several packages.
- A base package that ships web components, so it works with any framework or none.
- A service to go with it that isn't tied to a framework.
- Adapters for where scores are kept. Browser storage is the default. Developers can write their own, or use the Cloudflare one we ship with its OpenTofu files.
- Whoever uses the Cloudflare adapter owns the account and the infrastructure. We don't host anyone.
- A ready-made component that is easy to configure, override and style.
- `shwimp-scores` stays, as the owner's own setup and a real example.

## Goals

1. With no backend, a game has a working scoreboard after one install, one tag and about 10 lines of code.
2. Moving from browser storage to a real service changes one option. The game's own code and its results screen stay the same.
3. The results screen needs no custom layout, loading, focus or keyboard code.
4. A game never breaks or loses a personal best because scores are slow, down or blocked, and never waits more than 0.8 seconds for them.
5. The live `shwimp-scores` service and its five games can move over without losing a player, a name or a score.

## Non-goals

- Hosting scores for other people.
- Cheat-proof scores. The browser works out the score, so a determined person can fake one. The service makes it tedious and easy to undo.
- Accounts, email, friends, chat, achievements, cloud saves or live push updates.
- An admin website. Moderation is by command, as today.
- Uploading scores that were made on a device before a service was added. Nothing proves they are real.

## Anti-goals

These would make it a failure even if it works:

- Someone else's game sends its players' scores to `scores.shwimp.dev`, or anywhere they didn't choose. There is no default address.
- A small game that only wants browser storage downloads or installs anything to do with Cloudflare.
- Our own service gets special access to the library that a custom storage can't have.
- A results screen appears in halves, jumps, or flashes.

## Approaches considered

| | Trade-off | |
|---|---|---|
| **One package with everything inside** | One install, but the Cloudflare parts reach people who don't want them, and it gets crowded as adapters are added | My first pick |
| **A pnpm workspace with a package per part** | More to publish and keep in step. Each developer installs only what they use, and a new adapter is a new package | **Chosen by the owner** |
| **A template repository to copy** | Quickest to make, but nobody who copied it gets fixes | Rejected. `init` copies only the files a developer is meant to edit |

## The parts

```
packages/
  scorecade/     the base: components, runs, players, browser storage
  service/       @scorecade/service: the scoring API, for any platform
  cloudflare/    @scorecade/cloudflare: database, rate limits, OpenTofu, commands
examples/
  plain/         one HTML file, no build step
  react/         a small Vite app with its own storage adapter
docs/
```

```
  the game ── scorecade ──┬── browser storage          (default)
                          ├── your own storage         (save and top)
                          └── a service, by its URL
                                 │
                        @scorecade/service
                                 │
                       a store: SQLite, @scorecade/cloudflare (D1), or your own
```

There are two places to plug something in, and the words are kept apart everywhere:

- A **storage** is on the game's side. It says where this game's scores go.
- A **store** is on the service's side. It is the database behind the service.

All three packages carry the same version number and are released together. **(my call)**

## Using it

This is the whole job for a small game:

```html
<score-panel>
  <h1>Game over</h1>
  <button autofocus>Play again</button>
</score-panel>
```

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'my-game',
  boards: { score: { name: 'High score' } }
})

let run = scores.start()              // when play begins
await run.finish({ score: 18450 })    // when it ends
showResults()                         // the panel is ready, so it opens complete
```

Three ways to choose where scores go:

```js
createScores({ game, boards })                                     // this browser
createScores({ game, boards, url: 'https://scores.example.com' })  // a Scorecade service
createScores({ game, boards, storage: myStorage })                 // your own code
```

Passing both `url` and `storage` throws. Mistakes in the setup throw or warn at once, with a message that says what to change. Nothing after setup ever throws or rejects because of the network or a server.

Without a build step, the same thing works from a plain script that defines `Scorecade`:

```html
<script src="https://cdn.jsdelivr.net/npm/scorecade@0.1.0/dist/scorecade.js"></script>
```

## Boards

A score is one whole number. Only `name` is required.

| Field | Default | Meaning |
|---|---|---|
| `name` | | What players see |
| `format` | `points` | `points`, `time` (milliseconds), `cash` (whole dollars), `count` or `stage` |
| `better` | `low` for `time`, otherwise `high` | Which way is better |
| `min` | 1 for `points`, `time` and `count`, 0 for `stage`, none for `cash` | Anything lower stays on the device |
| `unit`, `labels` | | For `count` and `stage` |
| `season` | 1 | Raising it starts the board afresh |

The limits that catch fakes are optional and belong to the service's own settings, so a game never carries them: `max`, `minSeconds` and `maxPerSecond`. With none set, a score only has to be a whole number, come from a real run, and, on a time board, not claim more time than passed. `deploy` points out boards without a `max`, but doesn't refuse them. A refused real score is worse than an accepted fake one.

## Runs

`scores.start()` returns at once. `run.finish(values)` always resolves, as soon as the panel is ready to show and after 0.8 seconds at most. With browser storage, or when requests fail outright, that is immediate. A game that would rather not wait at all can leave out the `await`. It gives one of:

| `status` | Meaning |
|---|---|
| `saved` | On the board. `boards` holds the ranks: `{ score: { today: 4, week: 9, all: 31, newBest: true } }` |
| `needs-name` | Waiting for the player to choose a name |
| `waiting` | Not confirmed yet. It is saved on the device and sent when possible |
| `kept` | Only counts as a personal best on this device. `reason` says why: below the minimum, skipped, started offline, or refused |

After that, `scores.latest` holds the newest state and a `change` event says when it moves on. The rest of the library:

- `scores.top(board, { period, limit })` and `scores.watch(board, { period, limit }, draw)`, for games that draw their own board.
- `scores.best(board)` and `scores.format(board, value)`, which work offline.
- `scores.player`, `scores.players`, `setName`, `newPlayer`, `switchPlayer` and `forgetPlayer`, for games with their own name form.

Periods are today, this week and all time. A service uses its own clock in UTC. Browser storage uses the device's clock and time zone. **(my call)**

Calling `createScores` twice for one game returns the first object, and warns if the options differ. Importing the package on a server does nothing and doesn't fail.

## The components

| Tag | What it is |
|---|---|
| `<score-panel>` | The whole results screen: the game's own content, name entry and the board |
| `<score-board>` | Just the board, for a high scores page |
| `<score-entry>` | Just the result and name entry, for people who lay things out themselves |

The last two are today's components. The panel is new, and is made from them.

```
wide                                          narrow
┌───────────────────┬──────────────────────┐  ┌──────────────────────┐
│                   │ Nice run! Want it on │  │ GAME OVER            │
│  GAME OVER        │ the board? [____] OK │  │ 18,450               │
│  18,450           ├──────────────────────┤  │ [ Play again ]       │
│                   │ High score           │  ├──────────────────────┤
│  [ Play again ]   │ Today | Week | All   │  │ Nice run! …  [____]  │
│                   │ 1  noodle    24,150  │  │ High score           │
│                   │ 2  robin     21,900  │  │ 1  noodle    24,150  │
└───────────────────┴──────────────────────┘  └──────────────────────┘
```

**What the panel takes care of.** Each of these was custom code in our games.

- **Opening complete.** A game that waits for `finish` before showing its results gets everything at once. If it shows the panel sooner, the panel keeps its space but stays unseen, for 0.8 seconds at most, and nothing in it can be pressed. The panel can't hide a frame the game draws around it, so it has a `waiting` attribute meanwhile, and one line of CSS hides the rest: `dialog:has(score-panel[waiting]) { visibility: hidden }`.
- **Layout.** Side by side when the panel itself is wide enough, stacked when it isn't. It goes by the panel's width, not the screen's, because games put it in dialogs. When it is too tall, side by side, the board scrolls and the game's own content stays put. Stacked, the whole panel scrolls, with the game's content first.
- **Steady size.** It is as tall from the start as it will be with the name form open, so nothing moves when that closes.
- **Focus.** It never takes focus uninvited. If the game's content has an element with `autofocus`, that gets focus when the panel appears, and gets it back when the name form closes or a tab is clicked. So Enter still means "Play again".
- **Keys.** Typing a name doesn't reach a game that listens in the usual way. As today, listeners added with `capture: true` still hear it, and the docs say what to do then. Escape in the name box never closes the `<dialog>` around it. It cancels a change of name. When the player is choosing their first name it only leaves the box, because closing the form would throw their score away. Keys and clicks on the game's own content reach the game as usual.
- **Phones.** Tapping the name box doesn't zoom the page.
- **Other screens.** Games often use one dialog for pause, help and results. With the `no-scores` attribute, the panel shows only the game's own content.

**Settings** are attributes: `board` (which one, otherwise tabs for all of them, opening on the one just played), `period`, `rows` (5 in the panel, 10 in the board) and `layout` (`auto`, `side` or `stack`). `game` is only needed when a page has more than one. For frameworks there is also a `scores` property. The tags may be on the page before `createScores` runs; they wait for it.

**Making it their own,** from least to most work:

1. Set the `--score-*` variables for font, size, colors, corners and spacing. The names are the same as today.
2. Restyle one piece with `::part()`.
3. Change any wording, or translate it, with the `text` option of `createScores`.
4. Put their own content in the panel, or use `<score-board>` and `<score-entry>` in their own layout.
5. Draw everything themselves with `scores.watch`.

Three themes ship as short CSS files to use or copy: plain, neon and pixel, from today's demo. **(my call)**

## Browser storage

The default. It behaves like one arcade cabinet: everyone who plays on this browser shares its boards.

- The same rules as the service: one row per player, board and period, and the earlier of two equal scores ranks higher.
- The name form says that names stay on this device. There is no word filter.
- Old days and weeks are cleared out, so it can't grow without end.
- If browser storage is blocked, scores last until the page closes.

**Adding a service later.** Scores already on the device stay there and stop showing. The player is asked for a name again before anything is posted, because the first one was given for this device only.

**Keeping services apart.** Some hosts, such as itch.io, serve many developers' games from one address, and those games can read each other's browser storage. So names, keys and waiting runs are kept apart:

| Scores go to | Saved under | |
|---|---|---|
| A service | The service's address | Games that share a service share a player |
| This browser | The game's name | |
| Your own storage | The game's name and `/storage` | A name that was given for the device only never reaches a server |

A `savedAs` option sets the name instead, so that several games can share a player, or a service can move to a new address. That another game on the same host could still read a player's key is a known limit, and the docs say so.

**Side by side with today's library.** The arrangement of saved data stays the same as in `shwimp-scores`, with new fields only added. The owner's games share one set of players and will move over one at a time, so with `savedAs: 'shwimp-scores:v1'` an updated game and an old one can use the same data at once. A test runs both versions together: names, added players and "Remove my scores" done in one must show in the other.

## Writing your own storage

An object with two functions. Both may be `async`.

```js
const myStorage = {
  // run: { id, at }   player: { id, name, key }   scores: { score: 18450 }
  save({ game, run, player, scores, boards }) {},
  // → [{ id, name, value }], best first, one row per player
  top({ game, board, period, limit }) {}
}
```

`board` is the whole board, with its `id`, `better` and `season`, and `boards` holds the ones in `scores`. `run.id` is the same each time a run is retried, so a repeat can be recognized. `run.at` is when it ended, by the device's clock.

Everything else is optional, and adds something when it is there:

| | What it adds |
|---|---|
| `save` returns `{ boards }` | The ranks, in the shape `finish` gives. "You're #4 today" and "New best!" then show straight away. Otherwise the panel works it out from the top rows, when the player is in them |
| `start({ game })` | Whatever it returns comes back to `save` as `run.ticket`, for services that want proof of when a run began |
| `rank({ game, board, period, player })` | The player's own place when they are outside the top rows |
| `rename({ player, name, separate })` | Called before a new name is used. `separate` means someone else on this browser already has that name. It may return `{ id }` when the server chooses the player's id, and `joined` when that player already existed. Without it, the new name goes along with the next score |
| `forget({ player })` | "Remove my scores". Without it, that isn't offered |
| `onDevice: true` | The name form says that names stay on this device, instead of that everyone can see them |

- `player.id` is public and appears on boards. `player.key` is a secret that proves it is the same browser. The docs say to send it only to your own server and to store only a hash of it.
- If a function fails, the library treats the storage as offline: the run is saved on the device and tried again on later visits, for up to a day. To say something more exact, throw a `ScoreError`: `refused` (never try this run again), `name-refused`, `unknown-player` (ask for a name again) or `slow-down`.
- Browser storage and the service are both written through this same interface. If one of them needs something it can't express, the interface grows, for everyone.

**Another way in:** any server that answers the documented requests can be used by its `url`. `docs/api.md` describes them.

## The service

`@scorecade/service` is a function from a web-standard `Request` to a `Response`, so it runs in Workers, Node, Bun, Deno and most web frameworks.

```js
const service = createService({ config, secret, store, limiter, cache })

service.fetch(request, { address, waitUntil })
service.cleanup()   // once a day
```

| Needed from the platform | |
|---|---|
| `secret` | Signs runs. At least 32 characters, or it won't start |
| `store` | The database |
| `address` | The visitor's network address, with every request. There is no safe way to guess it, so without one the service refuses writes and says why in its log |
| `limiter`, `cache`, `waitUntil` | Optional. Without them it counts and caches inside its own process |

- **It keeps today's behavior:** signed one-use tickets, time checks, rate limits, one row per player, the word filter, reconnecting a returning player, and the data it stores and for how long. All of that is described in the [`shwimp-scores` design](https://github.com/dills122/shwimp-scores/blob/main/docs/superpowers/specs/2026-12-27-scoreboards-design.md) and is already tested.
- **It answers at any path,** such as `https://my-site.com/api/scores`, so it can live inside an existing site.
- **`dev: true`** also lets pages on `localhost` use it. Off unless asked for.
- **It keeps today's requests exactly,** including the ticket format, so the five live games work with it before they are updated.
- **The service makes the rules and the store carries them out.** Today the database code also decides when a returning player is recognized, when to flag new players, and how long to keep things. Those numbers move into the service, which passes them along. Each store function is one all-or-nothing step: set a name, save a run, top rows, one player's standing, forget, and clean up.
- **Moderation is part of every store:** finding players and runs, hiding a run, renaming, and blocking. Without it, someone with their own database couldn't take down a rude name. The `mod` commands move into this package, and an adapter only supplies the connection. **(my call)**
- **Stores are built in layers.** `Store` is the one API the service knows. A base, `sqlStore`, does all of it in SQL, written once. An adapter for a database only connects it: "run these statements, all of them or none", and the few things its engine spells differently. A database without SQL implements `Store` itself, which is a real job, and the docs say so.
- **A SQLite adapter is included,** for the SQLite inside Node.js and Bun. It is enough for a server with its own disk, and `:memory:` is enough for tests. It is also the proof that the service doesn't need Cloudflare.
- **One set of store tests** is exported from `@scorecade/service/testing`. Every adapter of ours must pass it, and anyone's can.

**Settings** live in one file:

```js
import { boards } from '../src/boards.js'   // the same list the game uses

export default {
  sites: ['https://me.github.io'],
  games: {
    'my-game': { boards, limits: { score: { max: 100_000, minSeconds: 20 } } }
  }
}
```

It also takes `reservedNames` (added to a built-in list such as "admin"), `allowName` (to replace the word filter) and `offlineCopies` (accept pages opened from disk; off unless asked for, because any website can pretend to be one). One service can serve many games. If a game posts to a board the service doesn't know, the library says so in the console.

## The Cloudflare adapter

```bash
npx @scorecade/cloudflare init
```

This makes a `scores/` folder and never overwrites a file:

```
scores/
  scores.config.js   games, sites and limits
  worker.js          a few lines that join the settings to our code
  infra/             OpenTofu files
  .env.example  .gitignore  README.md  package.json
```

Everything in that folder belongs to the developer. The service code, database tables and commands stay in the package, so fixes arrive by updating it.

| Command | |
|---|---|
| `dev` | Runs the service locally with its own database |
| `plan`, `deploy` | Shows what would change. `deploy` then asks before each step, and checks the live service at the end |
| `check` | Those checks by themselves, because a new address can take half an hour to be found |
| `mod` | The service's moderation commands, on the live database or the local one: `top`, `find`, `recent`, `flagged`, `hide`, `rename`, `block`, `unblock`, `delete` |

- **What they need:** a Cloudflare account, OpenTofu and an API token with the few permissions listed in the README. Everything fits the free plan for a small game.
- **A domain is optional.** Without one, the service uses Cloudflare's free `workers.dev` address. Cloudflare's shared cache isn't promised there, so the top rows are kept in the Worker's own memory and the database is read more often. **(my call)**
- **Wrangler isn't needed.** Miniflare, Cloudflare's own local runtime, runs `dev`. Table changes and moderation go through Cloudflare's web API. **(my call)**
- **The state file** stays on their computer, ignored by git. It holds the signing secret, and the README says to back it up privately.
- **Tables and OpenTofu resource names stay as they are in `shwimp-scores`,** so that project can adopt the package without recreating its database.

## Safety

These rules carry over and apply to every package:

- Names are shown as text, never as HTML.
- A player's key travels only in the `Authorization` header, never in a URL, and services store only a hash of it.
- Network addresses are never stored or logged.
- Error replies carry a short code and nothing internal.
- The plain script contains no `</script`, `@@word@@` or `__WORD__`, because games paste it into their pages.

`docs/privacy.md` lists what a service stores and for how long, written so that a developer can adapt it for their own players.

## How it is built

- **TypeScript,** so the types developers see come from the real code. **(my call)**
- **No runtime dependencies in the base package,** and at most 16 KB gzipped with everything in it. It was 15 until `url` arrived, which adds 0.8. The build fails above the limit.
- Node.js 22.19 or newer for the tools, which Miniflare needs. For players, browsers from 2023 on. **(my call)**
- **GitHub runs** the unit tests, store tests and browser tests in Chromium and WebKit on every push. It holds no credentials.
- **MIT license,** as today.
- `shwimp-scores` is the starting point. Its code and tests are brought over and adapted, not rewritten from nothing:

| From `shwimp-scores` | To |
|---|---|
| `sdk/`, `shared/` | `scorecade`, with the client split into a core and storages |
| `service/src/app.js`, `handle.js`, `identity.js`, `rules.js` | `@scorecade/service` |
| `service/src/store.js`, `migrations/`, `infra/`, `scripts/` | `@scorecade/cloudflare`, apart from the rules and moderation commands, which go to the service |
| `boards/`, the domain, reserved names, the state | Stays there |

## Order of work

Each step is planned and finished before the next one starts.

1. **The base package,** with browser storage, the panel, types, the plain example and the quick start. Useful to people on its own.
2. **The service,** with the base store, SQLite, the store tests, and `url` in the library.
3. **The Cloudflare adapter.** It is tried for real by moving `shwimp-scores` onto it, which the owner chose over a separate, temporary deploy.
4. **Proof.** A test release, `0.1.0-beta.1`, goes to npm, so the README's own commands work. Pulse Drive moves over on a branch. Then someone who has only the README adds scores to The Ninth Life, first in the browser and then with a service running locally through `dev`. Whatever they get stuck on is fixed. The owner then widened this to at least eight of our own games: see the [beta plan](../plans/2026-12-27-beta.md).
5. **Release** `0.1.0`. PostgreSQL is the first adapter to add after it, for Supabase, Neon and most hosts.
6. **`shwimp-scores` moves over:** the service first, then its games one at a time.

The owner creates the `scorecade` organization on npm early, so the name can't be lost, and approves both releases.

## Done means

- The Ninth Life test in step 4 needs no answers beyond the README. The Cloudflare instructions get the same test up to `plan`, and the real deploy is done with the owner.
- Pulse Drive needs 40 lines or fewer, where it needs 119 today.
- Switching an example from browser storage to a service changes one option.
- SQLite and D1 pass the same store tests, and the five live games' current library passes its tests against the new service.
- With the service blocked, every example plays as before, and its results open at most 0.8 seconds later.

## Known limits

- One script can still fill many boards with fakes, and `mod` removes them one player or run at a time. Bulk cleanup is the first thing to add after this.
- Limits by network address are weaker on IPv6.
- Names are limited to A–Z, digits, spaces, `-` and `_`.

## Left to the builder

File layout inside packages, internal names, the exact width at which the panel stacks, how saved data is arranged in the browser, the wording of messages, and test tools.
