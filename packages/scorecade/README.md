# Scorecade

Scoreboards for browser games. One tag gives you the whole results screen: your own "Game over", a form for the player's name, and the board. Scores stay in the browser until you give it the address of a service, so there is no server to set up first.

- Works with any framework, or none. The parts are web components.
- No dependencies. About 17 KB to load, or 45 KB inside a game that is one file.
- Your game never waits more than 0.8 seconds for it, and never breaks because of it.

> **This is a beta.** Details can still change before 0.1.0. The [changelog](https://github.com/dills122/scorecade/blob/main/CHANGELOG.md) says what did.

## Quick start

```bash
npm install scorecade
```

Put your results inside `<score-panel>`. Here they are in a dialog, but any element will do.

```html
<dialog>
  <score-panel>
    <h1>Game over</h1>
    <button autofocus>Play again</button>
  </score-panel>
</dialog>
```

```css
/* Only needed if you show the dialog before finish() is done. */
dialog:has(score-panel[waiting]) { visibility: hidden }
```

Then tell it when a round begins and how it ended.

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'High score' } }
})

let run = scores.start()               // when play begins

await run.finish({ score: points })    // when it ends
showResults()                          // your own function, such as dialog.showModal()
```

Call `scores.start()` again for each new round. That's all of it.

- **A round without a score,** such as a lost race, ends with `run.finish({})`. Then the panel doesn't show the last result again.
- **A round that goes on another day,** because your game saves it, can call `scores.start().finish(…)` when it is over. Only a [service](#share-scores-between-players) needs to know when play began.
- **A round nobody gave a name to** isn't lost. It waits in the browser, also after the page is closed, and goes on the board once the player chooses a name after a later one. "Skip" drops only the newest.

**Pick a `game` id nobody else would,** such as your name and the game's. On a site that hosts many games, two with the same id would share their players and scores.

### Without a build step

The plain script does the same, and defines `Scorecade`.

```html
<script src="https://cdn.jsdelivr.net/npm/scorecade@0.1.0-beta.6/dist/scorecade.js"></script>
<script>
  const scores = Scorecade.createScores({
    game: 'ann-space-race',
    boards: { score: { name: 'High score' } }
  })
  …
</script>
```

**A game that is one file,** to download or play without a connection, can hold the script itself. Paste `dist/scorecade.js` from the package into a `<script>` of its own, or let your build do it. Nothing in it ends the script early.

[examples/plain](https://github.com/dills122/scorecade/blob/main/examples/plain/index.html) is a whole game in one file.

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

Each player has one row on a board: their best. Boards show today, this week and all time. Days follow the player's own clock, or UTC with a [service](#share-scores-between-players).

## The results screen

If you wait for `finish`, as above, the panel is complete the moment you show it. If you show it sooner, it keeps its place but stays unseen until it is ready.

**Hide it during play** with a closed `<dialog>`, `hidden` or `display: none`. The panel can't tell when it is hidden with `opacity` or `visibility`, so it could appear in parts, or take the keyboard while nobody sees it.

| Attribute | |
|---|---|
| `board` | Shows only this board. Otherwise there is a tab for each, and it opens on the first one you named in `finish` |
| `period` | `today`, `week` or `all` |
| `rows` | How many players to show. 5 unless you say so. A player further down gets a row of their own below them |
| `layout` | Where the scores go: `side` puts them beside your content, `stack` below it. Otherwise beside it when the panel is at least 560 pixels wide, or more if the letters are bigger than usual. Beside the scores, your content stays in view while they scroll, so a close button in the corner above your content needs `z-index: 1` |
| `compact` | A shorter name form, with Save and Skip next to the name. Room is kept for the form only when it will ask for a name, so otherwise the panel is only as tall as what it shows. It grows if a player wants to change their name |
| `no-scores` | Shows only your own content, for a dialog that is also your pause or help screen, or comes between two levels. Add and remove it as you like |
| `game` | Which game, if the page has more than one |

**A game that draws its results on a canvas** can leave the panel empty, and the scores get all of it. The name box doesn't take the keyboard until somebody clicks it. Draw your results once `finish` is done, along with showing the panel. If the game draws every frame, do both in the same one:

```js
let ready = true

function roundEnds() {
  ready = false
  run.finish({ score: 18450 }).then(() => { ready = true })
}

function frame() {
  if (ready) { // until then, the last picture of the game stays
    draw()
    panel.hidden = !over
  }
  requestAnimationFrame(frame)
}
```

**What you want below the scores,** such as "Play again" at the bottom of the screen, gets `slot="after"`:

```html
<score-panel compact>
  <h1>Game over</h1>
  <button slot="after" autofocus>Play again</button>
</score-panel>
```

**Nothing in it moves** while a name is typed, refused or saved, or while the boards change. So there is always room for the name form, unless it is `compact`, and for as many players as `rows` says. If something needs more, such as the names of a whole family, it grows and stays that way until it is closed.

**On a low screen,** such as a phone held sideways, ask for fewer `rows`, or put the name form beside the board:

```css
@media (max-height: 480px) {
  score-panel::part(scores) { flex-direction: row }
}
```

**Enter still means "Play again".** If something in your content has `autofocus`, the first one that can be seen gets the keyboard when the panel appears, and gets it back when the player is done with the name form. The key that ended the round doesn't press it, even if it is still down.

**Typing a name doesn't play the game.** Keys and taps on the scores don't reach listeners on `window` or `document`. Those on your own content do, and so does letting go of a key that was pressed during play. The one exception is a listener added with `capture: true`, which hears everything first. Skip what isn't meant for it:

```js
addEventListener('keydown', (event) => {
  if (event.composedPath().some((element) => element instanceof Element && element.matches('score-entry, score-board'))) return
  // your keys
}, { capture: true })
```

**Escape** in the name box never closes the dialog around it.

**If a tap anywhere starts the next round,** skip the one that only puts a phone's keyboard away, or the name is gone: `if (document.activeElement === panel) return panel.blur()`.

Two smaller tags are there for your own layouts: `<score-board>` is just the board, for a page of high scores, and shows 10 rows. `<score-entry>` is just the result and the name form. The board takes the same `board`, `period`, `rows` and `game`, and the form takes `compact` and `game`. On their own they don't wait for each other, keep their height or give the keyboard back. Only the panel does that.

## Make it yours

### Variables

Set them on the tag. These are the usual values:

```css
score-panel {
  --score-font: system-ui, sans-serif;
  --score-size: 16px;
  --score-text: #1c1c1f;
  --score-muted: #5b5b66;       /* less important text */
  --score-surface: #fff;
  --score-line: #d8d8df;
  --score-accent: #1a56c4;      /* buttons and links */
  --score-on-accent: #fff;
  --score-radius: 8px;
  --score-gap: 12px;
}
```

Three themes come with it, to use or to copy: `scorecade/themes/plain.css`, `neon.css` and `pixel.css`.

### Parts

Restyle one piece with `::part()`, as in `score-panel::part(title) { color: tomato }`.

- The panel: `content`, `scores`, `after`, and `box` for the frame around the form and the board. For only one of them, use `form-box` or `board-box`.
- The board: `head` (the line with the title and the tabs), `title`, `tabs`, `tab`, `selected` (the tab that is on), `row`, `me` (the player's own row), `rank`, `name`, `you`, `value`, `message`. For taller rows, give `rank`, `name` and `value` some padding.
- Every other row is `even`, as in `score-panel::part(even) { background: #eef }`. Rows that nobody has taken yet are `blank` and can't be seen. With `score-panel::part(blank) { visibility: inherit }` the stripes go all the way down. Put your rule for `me` after the one for `even`, or the player's own row loses its look in every other place.
- The name form: `form`, `label`, `input`, `button`, `link`, `hint` (the small line below the name), `player` ("Playing as Ann"), `message`. For only one kind of message, use `result` or `problem`.

**One frame around everything** looks calmer than a frame in a frame. If the panel is in a box of its own, take away the others: `score-panel::part(box) { padding: 0; border: 0; background: none }`.

Small text in a row, such as the rank, has the color `--score-muted`. If you give the player's own row a dark background, set that as well: `score-panel::part(me) { background: #121833; --score-muted: #fff }`.

**A font inside your page's own CSS** only starts loading when something uses it, which would be the results. Load it earlier, so that the letters don't change in front of the player: `document.fonts.load('16px "My Font"')`.

**A picture in the panel's CSS,** such as a frame, can come a moment after the letters for the same reason, even if it is part of the file. Use it somewhere on the page from the start, where nobody sees it: `canvas { background: url(frame.svg) 0 0 / 0 }`.

### Words

Change any wording, or translate all of it. Keep the gaps, such as `{rank}`.

```js
import { createScores } from 'scorecade'

createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'Punkte' } },
  text: { today: 'Heute', empty: 'Noch keine Punkte.', rankToday: 'Heute auf Platz {rank}.' }
})
```

<details>
<summary>All of them, with the usual wording</summary>

```text
today:          Today
week:           Week
all:            All time
periods:        Period
boards:         Board
rank:           Rank
player:         Player
score:          Score
you:            you
loading:        Loading scores…
empty:          No scores yet. Be the first!
offline:        Scores are napping. Your best still counts here.
yourBest:       Your best: {score}
sending:        Sending your score…
askName:        Nice run! Want it on the board?
rankToday:      You're #{rank} today.
boardRankToday: {board}: #{rank} today.
onBoard:        You're on the board.
newBest:        New best!
sentLater:      Saved on this device. It will be sent later.
kept:           This score isn't on the board.
staysWith:      That score stays with {name}.
nameLabel:      Your name on the board
nameHere:       Your name
namePublic:     Everyone can see this. Don't use your full name.
nameOnDevice:   Names stay on this device.
nameFormat:     Use 2 to 16 letters from A to Z.
nameRefused:    Try a different name.
nameSlowDown:   Wait a moment, then try again.
save:           Save
skip:           Skip
cancel:         Cancel
playingAs:      Playing as {name}
changeName:     Change name
someoneElse:    Someone else playing?
orPlayAs:       Or play as
remove:         Remove my scores
removeSure:     Remove your name and all your scores?
removeYes:      Remove
removeNo:       Keep them
removed:        Your scores are removed.
notRemoved:     Scores are napping, so nothing was removed. Try again later.
unlinked:       This device is unlinked. The scores stay where the name was first used.
```

</details>

### Draw your own

```js
const stop = scores.watch('score', { period: 'week', limit: 5 }, ({ rows, me, offline }) => {
  drawRows(rows) // each has rank, name, value, id and tag
})
```

It draws now and whenever something changes, until you call `stop()`.

## In code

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

## Share scores between players

By default everyone who plays on one browser shares its boards, like an arcade cabinet. To share them between all your players, run [`@scorecade/service`](https://github.com/dills122/scorecade/tree/main/packages/service) and add its address:

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'High score' } },
  url: 'https://scores.example.com'
})
```

- **Give the service the same boards,** and the address your game is on. If something doesn't match, the console says what to add. A new board goes into the service first and the game second.
- **It's the whole address,** also if the service is on the same site as your game: `https://example.com/scores`. A game on an `https` page needs a service with `https`.
- **If the service can't be reached,** the game plays as always. Runs that began while it was there are kept on the device and sent on a later visit, for up to a day.
- **All games with the same `url` share their players,** so nobody has to choose a name twice on one site. If the service moves, add `savedAs: 'scorecade:v1:https://scores.example.com'` with its old address, and players stay who they are.

Moving from browser scores to a service changes nothing else in your game. Scores that are already on a device stay there and stop showing. Players are asked for a name again, because the first one was given for their device only.

### With a server of your own

Instead of `url`, give it a `storage`: two functions that talk to your own server.

```js
import { createScores, ScoreError } from 'scorecade'

const SERVER = 'https://example.com/scores'

const scores = createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'High score' } },
  storage: {
    async save({ game, run, player, scores }) {
      const response = await fetch(`${SERVER}/${game}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Player ${player.key}` },
        body: JSON.stringify({ run: run.id, player: player.id, name: player.name, scores })
      })
      if (response.status === 422) throw new ScoreError('refused')
      if (!response.ok) throw new Error(`The server said ${response.status}`)
    },
    // [{ id, name, value }], best first, with one row for each player
    async top({ game, board, period, limit }) {
      const response = await fetch(`${SERVER}/${game}/${board.id}?period=${period}&limit=${limit}`)
      if (!response.ok) throw new Error(`The server said ${response.status}`)
      return response.json()
    }
  }
})
```

- **When one of them fails,** the run is kept on the device and tried again on later visits, for up to a day. `run.id` stays the same, so your server can tell a repeat. `run.at` is when it ended, which can be days ago if the player has only now chosen a name.
- **To say something more exact,** throw a `ScoreError`: `refused` (never try this run again), `name-refused`, `unknown-player` (ask for a name again) or `slow-down`.
- **`player.id` is public** and shows on boards. **`player.key` is a secret** that proves it is the same browser. Send it only to your own server, never in an address, and store only a hash of it.
- **Tie the id to the key.** Remember which key an id first came with, and refuse that id with any other key. Otherwise anyone can post as a player they see on a board.
- **Check what arrives.** The score comes from the player's browser, so a determined person can send any number.

You can add more, one at a time:

| | What it adds |
|---|---|
| `save` returns `{ boards: { score: { today: 4, newBest: true } } }` | The exact rank. Otherwise it is only known for players among the top 50 |
| `start({ game })` | Whatever it returns comes back to `save` as `run.ticket`, for servers that want proof of when a round began. If it fails, that round stays on the device |
| `rank({ game, board, period, player })` | The player's own row when they are below the others. Return `{ rank, value }`, or `null` |
| `rename({ game, player, name, separate })` | Checks a name before it is used, and changes it on scores they already have. `separate` means someone else on this browser has that name too. May return `{ id }` if your server chooses it |
| `forget({ game, player })` | "Remove my scores" |
| `onDevice: true` | The form says that names stay on this device |

If your server can answer the same requests as `@scorecade/service`, described in its [API](https://github.com/dills122/scorecade/blob/main/docs/api.md), `url` is all you need.

## Good to know

- **Names** are 2 to 16 letters from A to Z, with spaces, `-`, `_` and up to 6 numbers. The browser's own scores have no filter for rude ones, so `rename` is the place to refuse them.
- **Several of your games can share their players:** give each the same `savedAs`, such as `savedAs: 'my-studio'`. Without that or a `url`, games with different ids keep to themselves. If those games had only browser scores and now get a server, choose a new `savedAs`: the names so far were given for the device only.
- **On hosts where many people's games share one address,** such as itch.io, those games can read each other's saved data, including `player.key`.
- **If the browser blocks saving,** scores last until the page closes.
- **Browsers** from 2023 on.

## License

MIT
