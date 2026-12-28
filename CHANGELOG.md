# Changelog

All three packages have the same version and are released together. Until 0.1.0, any beta can change how something is used. Whatever you have to change in your game is listed here under **To change**.

## 0.1.0-beta.5

Two flaws that showed when a player saves a name.

**To change:** nothing.

- **Fixed:** for as long as Enter was down, the form showed the links of the "Change name" form, such as "Remove my scores", before it closed. With many other players, the panel also got a line taller. Now nothing changes until the form closes, and the rank shows once the key is let go.
- **Fixed:** with the name form beside the board, the panel got smaller when a name was saved, if others had played in the same browser.

## 0.1.0-beta.4

Everything here came from adding Scorecade to four more games: a race, a fishing game, a game that is played for a while and then goes on another day, and one inside a pretend desktop.

**To change:** nothing, unless you have a CSS rule or a text for something below. `kept` in `text` now usually says "This score isn't on the board."

- **Fixed:** somebody who played more than twenty rounds without choosing a name could lose their best one. The oldest made room for new ones, however good it was.
- **Fixed:** with several rounds waiting for a name, the newest could be called a new best although an older one was better.
- **Fixed:** `<score-panel game="…">` stayed empty when it was added as HTML after `createScores`.
- **Fixed:** the panel got smaller when a name was saved, if others had played in the same browser.
- **Fixed:** a panel with `no-scores` still waited for the scores when it was opened right after `finish()`.
- **Fixed:** after `await scores.setName(…)`, a board that is kept in the browser didn't have all the scores yet.
- **New:** `finish({})` ends a round without a score, such as a lost race.
- **New:** the name form can be beside the board, for a phone held sideways. See "On a low screen" in the README.
- **Better:** times show hundredths, such as 1:33.40. Two that differed could look the same.
- **Better:** with several boards, the panel opens on the first one named in `finish`, and "New best!" comes right after the board it is about.
- **Better:** "Someone else playing?" says that the last score stays with whoever played before.
- **Better:** your content and the scores are side by side only if there is room for the size of the letters.
- **Documented:** rounds without a name, rounds that go on another day, old best times, and what the two smaller tags don't do.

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
