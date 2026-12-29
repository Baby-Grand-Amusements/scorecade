# Reference

Every setting and function of the library. For the attributes of the tags, see [the results screen](results-screen.md#settings).

## Rounds

`scores.start()` begins a round and gives you the `run`. `run.finish()` ends it. Call `scores.start()` again for each new one.

- **A round without a score,** such as a lost race, ends with `run.finish({})`. Then the panel doesn't show the last result again.
- **A round that goes on another day,** because your game saves it, can call `scores.start().finish(…)` when it is over. Only a [service](sharing.md) needs to know when play began.
- **A round nobody gave a name to** isn't lost. It waits in the browser, also after the page is closed, and goes on the board once the player chooses a name after a later one. "Skip" drops only the newest.

**Pick a `game` id nobody else would,** such as your name and the game's. On a site that hosts many games, two with the same id would share their players and scores.

## Boards

A score is one whole number, so a time of 32.45 seconds is `32450`. A game can have several boards, and one round can count for any of them.

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: {
    score: { name: 'High score' },
    lap: { name: 'Fastest lap', format: 'time' },
    rounds: { name: 'Rounds', format: 'count', unit: 'cleared' },
    level: { name: 'Furthest level', format: 'stage', labels: ['Beach', 'Reef', 'Trench'] }
  }
})
scores.start().finish({ score: 18450, lap: 93400 })
```

| Setting | Usually | |
|---|---|---|
| `name` | | What players see. The only one you need |
| `format` | `points` | `points`, `time` (milliseconds), `cash` (whole dollars), `count` or `stage` |
| `better` | `high`, or `low` for `time` | Which way is better |
| `min` | 1, or 0 for `stage`, or none for `cash` | Lower scores aren't put on the board |
| `unit` | | For `count`: what is being counted |
| `labels` | | For `stage`: the name of each stage, starting with 0 |
| `season` | 1 | Raise it to start the board afresh |
| `best` | | The best score your game already kept, if it did before it had a board. A lower one isn't called a new best then. Nothing or 0 is fine too |

Each player has one row on a board: their best. Boards show today, this week and all time. Days follow the player's own clock, or UTC with a [service](sharing.md).

## Functions

| | |
|---|---|
| `scores.start()` | A round begins. Returns the `run` |
| `run.finish({ score: 18450 })` | It ended. Always resolves, within 0.8 seconds |
| `scores.latest` | The newest result. A `change` event says when it moves on |
| `scores.top(board, { period, limit })` | Loads a board once |
| `scores.best(board)` | The best on this device, or `null`. Whoever played it, with or without a name, and also after "Remove my scores" |
| `scores.format(board, value)` | A score the way the board shows it, such as `1:33.40`. A dash for `null` |
| `scores.player`, `scores.players` | Who is playing, or `null` until they have a name, and everyone on this browser |
| `await scores.setName('Ann')` | Saves the name and the scores that wait for it. Gives `{ ok: true }`, or `{ ok: false, reason }` |
| `scores.newPlayer()` | Someone else plays now. They choose their name after a round |
| `scores.switchPlayer(index)` | One of `scores.players` plays now |
| `scores.skip()`, `await scores.forgetPlayer()` | Keeps the last score off the board, or removes the player and all their scores |

What `finish` gives you:

| `status` | |
|---|---|
| `saved` | It is on the board. `boards.score` has `today`, `week`, `all` (the ranks) and `newBest` |
| `needs-name` | It waits for the player to choose a name |
| `waiting` | It is kept on the device and sent when possible |
| `kept` | It only counts as a best on this device. `reason` says why |

Mistakes in `createScores` throw an error that says what to change. After that nothing throws. Mistakes in a score are pointed out in the console.

## Good to know

- **Names** are 2 to 16 letters from A to Z, with spaces, `-`, `_` and up to 6 numbers. The browser's own scores have no filter for rude ones, so `rename` is the place to refuse them.
- **Several of your games can share their players:** give each the same `savedAs`, such as `savedAs: 'my-studio'`. Without that or a `url`, games with different ids keep to themselves. If those games had only browser scores and now get a server, choose a new `savedAs`: the names so far were given for the device only.
- **On hosts where many people's games share one address,** such as itch.io, those games can read each other's saved data, including `player.key`.
- **If the browser blocks saving,** scores last until the page closes.
- **Browsers** from 2023 on.
