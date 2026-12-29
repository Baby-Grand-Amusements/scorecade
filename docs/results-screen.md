# The results screen

`<score-panel>` holds your own results, a form for the player's name, and the board. It is complete the moment you show it, if you wait for `finish` first:

```js
await run.finish({ score: points })
showResults()
```

If you show it sooner, it keeps its place but stays unseen until it is ready. With a dialog, hide the whole thing for that moment:

```css
dialog:has(score-panel[waiting]) { visibility: hidden }
```

**Hide it during play** with a closed `<dialog>`, `hidden` or `display: none`. The panel can't tell when it is hidden with `opacity` or `visibility`, so it could appear in parts, or take the keyboard while nobody sees it.

## Settings

| Attribute | |
|---|---|
| `board` | Shows only this board. Otherwise there is a tab for each, and it opens on the first one you named in `finish` |
| `period` | `today`, `week` or `all` |
| `rows` | How many players to show. 5 unless you say so. A player further down gets a row of their own below them |
| `layout` | Where the scores go: `side` puts them beside your content, `stack` below it. Otherwise beside it when the panel is at least 560 pixels wide, or more if the letters are bigger than usual. Beside the scores, your content stays in view while they scroll, so a close button in the corner above your content needs `z-index: 1` |
| `compact` | A shorter name form, with Save and Skip next to the name. Room is kept for the form only when it will ask for a name, so otherwise the panel is only as tall as what it shows. It grows if a player wants to change their name |
| `no-scores` | Shows only your own content, for a dialog that is also your pause or help screen, or comes between two levels. Add and remove it as you like |
| `game` | Which game, if the page has more than one |

## Room for everything

Nothing in the panel moves while a name is typed, refused or saved, or while the boards change. So there is always room for the name form, unless it is `compact`, and for as many players as `rows` says. If something needs more, such as the names of a whole family, it grows and stays that way until it is closed.

## Something below the scores

"Play again" at the bottom of the screen, for example, gets `slot="after"`:

```html
<score-panel compact>
  <h1>Game over</h1>
  <button slot="after" autofocus>Play again</button>
</score-panel>
```

## Small screens

On a low screen, such as a phone held sideways, ask for fewer `rows`, or put the name form beside the board:

```css
@media (max-height: 480px) {
  score-panel::part(scores) { flex-direction: row }
}
```

`compact` helps there too.

## Keys and taps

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

## Games that draw on a canvas

A game that draws its results on a canvas can leave the panel empty, and the scores get all of it. The name box doesn't take the keyboard until somebody clicks it. Draw your results once `finish` is done, along with showing the panel. If the game draws every frame, do both in the same one:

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

## Only the board, or only the form

Two smaller tags are there for your own layouts: `<score-board>` is just the board, for a page of high scores, and shows 10 rows. `<score-entry>` is just the result and the name form. The board takes the same `board`, `period`, `rows` and `game`, and the form takes `compact` and `game`. On their own they don't wait for each other, keep their height or give the keyboard back. Only the panel does that.
