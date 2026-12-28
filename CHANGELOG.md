# Changelog

All three packages have the same version and are released together. Until 0.1.0, any beta can change how something is used. Whatever you have to change in your game is listed here under **To change**.

## 0.1.0-beta.3

Everything here came from adding Scorecade to three real games.

**To change:** nothing. A game that blanked `newBest` in `text`, because it already kept a best score of its own, can use the new `best` instead.

- **New:** `best` on a board takes the best score that your game kept before it had one. A lower score isn't called a new best any more.
- **Fixed:** someone who took over with "Someone else playing?" saw the rank of whoever played before them.
- **Fixed:** a panel put on the page right before `finish()` was called showed the last round first, from the second round on.
- **Fixed:** a key pressed during play and let go in the name box stayed down for the game.
- **Fixed:** your own content inside `<score-panel>` changed size if it was sized in `cqw` or with `@container`.
- **Fixed:** in a stacked panel that scrolls, as on a short phone held upright, the scores slid under your own content.
- **Fixed:** with `layout="side"` and `no-scores`, your own content only got the left half.
- **Better:** an empty `<score-panel>`, for a game that draws its results on a canvas, leaves no gap where the content would be.
- **Better:** the panel is no taller for five players than for one.
- **Better:** when the scores can't be reached, "Scores are napping" is there once and not twice.
- **Better:** buttons are at least 24 pixels high on a touch screen, however small the letters.
- **Documented:** how to put Scorecade inside a game that is one file, and the usual wording of every text.
- The plain script may now be up to 17 KB, and is about 180 bytes bigger than before.

## 0.1.0-beta.2

Only tried out how GitHub builds a version and hands it to npm. It is the same as 0.1.0-beta.1 and was never published there.

## 0.1.0-beta.1

The first version on npm.

- **`scorecade`:** the results screen, the board and the name form as web components. Scores stay in the browser, or go to a service or to your own server.
- **`@scorecade/service`:** a scoring service to share scores between players, for Node.js, Bun, Deno and Cloudflare, with SQLite or your own database.
- **`@scorecade/cloudflare`:** that service on your own Cloudflare account, with commands to try it, deploy it and moderate it.
