# Changelog

All three packages have the same version and are released together. Until 0.1.0, any beta can change how something is used. Whatever you have to change in your game is listed here under **To change**.

## Next

**To change:** nothing.

- **Fixed:** on a scoreboard that is always on the page, a new best score that was reached while the scores couldn't be loaded only showed up a minute or more later. Now "Your best" is there as soon as the round ends.

## 0.1.0-beta.7

The same code as 0.1.0-beta.6, with a new README for the library.

**To change:** nothing.

- **Changed:** the README is a short introduction now. Its details are in four guides: [the results screen](docs/results-screen.md), [styling and words](docs/styling.md), [sharing scores](docs/sharing.md) and the [reference](docs/reference.md).
- **New:** [pictures of eleven games](docs/games.md) that use Scorecade, with links to play them and to their code.

## 0.1.0-beta.6

The results screen can now take on the look of nearly any game. This came from a game inside a pretend Mac, where the scoreboard looked like a visitor.

**To change:** nothing has to. `compact` is worth a try in every game that shows the name form above the board. If you gave a close button a `z-index` because the panel covered it, that can go, unless the button is above your content while the scores are beside it.

- **New:** `<score-panel compact>` has a shorter name form, and only keeps room for it when it asks for a name. Without it, there is an empty space above the board once a name is saved.
- **New:** the wording `nameHere`, "Your name", which stands in the empty name box of a compact form.
- **New:** whatever has `slot="after"` in a panel comes below the scores, such as a "Play again" button.
- **New:** the parts `head`, `selected`, `even`, `blank` and `you` on the board, `label`, `hint`, `player`, `result` and `problem` in the name form, and `after`. The tab that is on, and every other row, can now have a look of their own.
- **Fixed:** with `no-scores`, or before there are any scores, the panel covered a close button in the corner of its dialog. It was still there to see, but on a phone held sideways hardly any of it could be pressed.
- **Fixed:** if a game took a panel off the page, changed its `board`, `period` or `rows`, and put it back, the change was lost.
- **Fixed:** a `message` with a background or padding of its own left an empty strip when there was nothing to say. The same goes for `content` with a `display` of its own.

## 0.1.0-beta.5

The results screen now keeps completely still. All of this came from adding Scorecade to eight games, four of them from one game jam.

**To change:** nothing has to. If you placed the form or the board yourself so that the board doesn't move, you can take that out again.

- **Changed:** the board in a `<score-panel>` stays where it is when the name form closes, or has something to say about a name. The form keeps its room instead.
- **Changed:** a name is saved when Enter is let go. The new row, the rank and the closing form then arrive in the same frame. They used to come one after the other. If the board is slow to load, the form waits for it for 0.8 seconds at most.
- **Changed:** what is wrong with a name takes the place of the line below the box, and is shorter: "Use 2 to 16 letters from A to Z."
- **Changed:** the plain script may now be up to 18 KB. It is about half a kilobyte bigger than before.
- **New:** the parts `form-box` and `board-box`, for the frame around only one of them. `box` is still both.
- **Fixed:** for as long as Enter was down, the form showed the links of the "Change name" form, such as "Remove my scores", before it closed. With many other players, the panel also got a line taller.
- **Fixed:** with the name form beside the board, the panel got smaller when a name was saved, if others had played in the same browser.
- **Changed:** until the name form has something to say, such as before the first round, the board gets all of the room, also when they stand side by side.
- **Changed:** "Remove my scores" and the other links wait while a name is being saved, and then do their work.
- **Fixed:** a finger that was still down when the round ended pressed whatever came up under it, such as "Skip", or opened the phone's keyboard. A letter that was still down got typed into the name box.
- **Fixed:** if a game stretched the name form with a rule of its own, the panel got taller with each round, and browsers reported an error.
- **Fixed:** rows that stayed the same went pale for a moment when another one came in or the period changed.
- **Fixed:** after `scores.newPlayer()`, the name of the last player could still be in the box.
- **Fixed:** what was wrong with a name was still there after the next round.
- **Fixed:** more `rows` while the form stands beside the board made browsers report an error.
- **Fixed:** after a round without a score, the panel kept room for a name form that nobody could open.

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
