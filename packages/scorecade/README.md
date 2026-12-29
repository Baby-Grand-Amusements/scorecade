# Scorecade

Scoreboards for browser games. One tag gives you the whole results screen: your own "Game over", a form for the player's name, and the board.

[![The results of The Ninth Life: a newspaper with the story of the heist on the left, and the scoreboard on the right](https://raw.githubusercontent.com/dills122/scorecade/main/docs/images/the-ninth-life.webp)](https://github.com/dills122/scorecade/blob/main/docs/games.md)

- **No server needed.** Scores stay in the player's browser until you want to share them.
- **It looks like your game, not like ours.** [Eleven games](https://github.com/dills122/scorecade/blob/main/docs/games.md) show how different it can be.
- **It works with any framework, or none.** Web components without dependencies. About 18 KB to load, or 46 KB inside a game that is one file.
- **It never gets in the way.** Your game waits 0.8 seconds for it at most, and never breaks because of it.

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

Then say when a round begins and how it ended.

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race', // an id nobody else would pick, such as your name and the game's
  boards: { score: { name: 'High score' } }
})

let run = scores.start()               // when play begins

await run.finish({ score: points })    // when it ends
showResults()                          // your own function, such as dialog.showModal()
```

Call `scores.start()` again for each new round. That's all of it.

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

## More than one board

A score is one whole number, so a time of 93.4 seconds is `93400`. One round can count for several boards.

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: {
    score: { name: 'High score' },
    lap: { name: 'Fastest lap', format: 'time' }
  }
})
scores.start().finish({ score: 18450, lap: 93400 })
```

There are formats for points, times, money, counts and stages: see [every setting](https://github.com/dills122/scorecade/blob/main/docs/reference.md#boards).

## Make it look like your game

Start with a theme (`plain`, `neon` or `pixel`), or set a few variables:

```css
score-panel {
  --score-font: 'My Font', sans-serif;
  --score-surface: #14122b;
  --score-text: #fff;
  --score-accent: #ff3ea5;
}
```

[Styling and words](https://github.com/dills122/scorecade/blob/main/docs/styling.md) has all of them, every part you can restyle, and how to translate it.

## Share scores between players

By default everyone who plays on one browser shares its boards, like an arcade cabinet. To share them between all your players, run the service [on Cloudflare](https://github.com/dills122/scorecade/tree/main/packages/cloudflare) or [on a server of your own](https://github.com/dills122/scorecade/tree/main/packages/service), and add its address:

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'High score' } },
  url: 'https://scores.example.com'
})
```

Nothing else in your game changes. [Sharing scores](https://github.com/dills122/scorecade/blob/main/docs/sharing.md) has the details, and shows how to use an API you already have instead.

## Guides

- [The results screen](https://github.com/dills122/scorecade/blob/main/docs/results-screen.md): layouts, small phones, games that draw on a canvas
- [Styling and words](https://github.com/dills122/scorecade/blob/main/docs/styling.md): colors, fonts, every part, translations
- [Sharing scores](https://github.com/dills122/scorecade/blob/main/docs/sharing.md): the service, or your own API
- [Reference](https://github.com/dills122/scorecade/blob/main/docs/reference.md): every setting and function
- [Games that use it](https://github.com/dills122/scorecade/blob/main/docs/games.md)

It works in browsers from 2023 on.

## License

MIT
