# Styling and words

The parts of Scorecade are web components, so your page's CSS doesn't reach into them by accident. There are two ways in: variables for the whole look, and `::part()` for one piece of it.

## Variables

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

## Themes

Three come with it, to use or to copy: `scorecade/themes/plain.css`, `neon.css` and `pixel.css`.

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/scorecade@0.1.0-beta.7/themes/neon.css">
```

With a bundler, import it instead: `import 'scorecade/themes/neon.css'`.

## Parts

Restyle one piece with `::part()`, as in `score-panel::part(title) { color: tomato }`.

- The panel: `content`, `scores`, `after`, and `box` for the frame around the form and the board. For only one of them, use `form-box` or `board-box`.
- The board: `head` (the line with the title and the tabs), `title`, `tabs`, `tab`, `selected` (the tab that is on), `row`, `me` (the player's own row), `rank`, `name`, `you`, `value`, `message`. For taller rows, give `rank`, `name` and `value` some padding.
- Every other row is `even`, as in `score-panel::part(even) { background: #eef }`. Rows that nobody has taken yet are `blank` and can't be seen. With `score-panel::part(blank) { visibility: inherit }` the stripes go all the way down. Put your rule for `me` after the one for `even`, or the player's own row loses its look in every other place.
- The name form: `form`, `label`, `input`, `button`, `link`, `hint` (the small line below the name), `player` ("Playing as Ann"), `message`. For only one kind of message, use `result` or `problem`.

## Tips

**One frame around everything** looks calmer than a frame in a frame. If the panel is in a box of its own, take away the others: `score-panel::part(box) { padding: 0; border: 0; background: none }`.

Small text in a row, such as the rank, has the color `--score-muted`. If you give the player's own row a dark background, set that as well: `score-panel::part(me) { background: #121833; --score-muted: #fff }`.

**A font inside your page's own CSS** only starts loading when something uses it, which would be the results. Load it earlier, so that the letters don't change in front of the player: `document.fonts.load('16px "My Font"')`.

**A picture in the panel's CSS,** such as a frame, can come a moment after the letters for the same reason, even if it is part of the file. Use it somewhere on the page from the start, where nobody sees it: `canvas { background: url(frame.svg) 0 0 / 0 }`.

## Words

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

## Draw your own

If CSS isn't enough, or your board is part of a canvas, take only the scores:

```js
const stop = scores.watch('score', { period: 'week', limit: 5 }, ({ rows, me, offline }) => {
  drawRows(rows) // each has rank, name, value, id and tag
})
```

It draws now and whenever something changes, until you call `stop()`.
