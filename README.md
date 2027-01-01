# Scorecade

Scoreboards for browser games. One tag gives you the whole results screen: your own "Game over", a form for the player's name, and the board.

[![The results of The Ninth Life: a newspaper with the story of the heist on the left, and the scoreboard on the right](docs/images/the-ninth-life.webp)](https://baby-grand-amusements.github.io/the-ninth-life/)

- **No server needed.** Scores stay in the player's browser until you want to share them.
- **It looks like your game, not like ours.** Colors, fonts, words and every part are yours to change.
- **It works with any framework, or none.** Web components without dependencies, about 18 KB.
- **It never gets in the way.** If something goes wrong with the scores, the game plays on.

> **This is a beta.** Details can still change before 0.1.0. The [changelog](CHANGELOG.md) says what did.

## Quick start

```bash
npm install scorecade
```

Put your results inside `<score-panel>`:

```html
<dialog>
  <score-panel>
    <h1>Game over</h1>
    <button autofocus>Play again</button>
  </score-panel>
</dialog>
```

Say when a round begins and how it ended:

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race', // an id nobody else would pick
  boards: { score: { name: 'High score' } }
})

let run = scores.start()               // when play begins

await run.finish({ score: points })    // when it ends
showResults()                          // your own function, such as dialog.showModal()
```

That's all of it. [No build step?](packages/scorecade#without-a-build-step) There is a plain script too.

## See it in action

Pick a picture to play the game.

| Orbit Pop | Wide Appeal |
|---|---|
| [![Orbit Pop: a dialog from an old Mac, with striped rows and a Try Again button below the scores](docs/images/orbit-pop.webp)](https://baby-grand-amusements.github.io/successmaker-computer-lab/#orbit) | [![Wide Appeal: a pixel art newspaper with a cat as the new mayor, and the top candidates beside it](docs/images/wide-appeal.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/velvet) |
| <div align="center"><b>Pulse Drive</b></div> | <div align="center"><b>Slack Water</b></div> |
| [![Pulse Drive: neon on black, with the name and the scores in two frames beside Play again](docs/images/pulse-drive.webp)](https://baby-grand-amusements.github.io/pulse-drive/) | [![Slack Water: a small board in the side panel, next to the town at night](docs/images/slack-water.webp)](https://baby-grand-amusements.github.io/lunch-break-jam/slack-water/) |

**[All eleven games, and how each one did it](docs/games.md)**

## Where the scores live

| | What to do |
|---|---|
| In the player's browser | Nothing. This is how it starts |
| Shared between all players | Add a `url`. Run the service [on Cloudflare](packages/cloudflare), where a small game fits in the free plan, or [on a server of your own](packages/service) |
| Behind an API you already have | Write [two functions](docs/sharing.md#your-own-api) |

## Learn more

- [The results screen](docs/results-screen.md): layouts, small phones, games that draw on a canvas
- [Styling and words](docs/styling.md): colors, fonts, every part, translations
- [Sharing scores](docs/sharing.md): the service, or your own API
- [Reference](docs/reference.md): every setting and function
- For the curious: [the service's API](docs/api.md), [what it stores about players](docs/privacy.md), and [the design](docs/design/2026-12-27-scorecade-design.md)

Want to change something in Scorecade itself? See [Contributing](CONTRIBUTING.md). To report a security problem privately, see the [security policy](SECURITY.md).

## License

[MIT](LICENSE)
