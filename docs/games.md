# Games that use Scorecade

Eleven games, one library. Every picture opens the game, and the links below it lead to its code. The names on the boards are made up for the pictures.

## The Ninth Life

[![The Ninth Life: a newspaper with the story of the heist on the left, and the scoreboard on the right](images/the-ninth-life.webp)](https://baby-grand-amusements.github.io/the-ninth-life/)

Four illustrated cat heists, each with a board of its own. The panel is a page of the evening paper: the story goes in as the game wrote it, and `layout="side"` puts the scores next to it.

[Play](https://baby-grand-amusements.github.io/the-ninth-life/) · [Code](https://github.com/dills122/the-ninth-life/blob/main/src/game.js)

## Orbit Pop

[![Orbit Pop: a dialog from an old Mac, with striped rows and a Try Again button below the scores](images/orbit-pop.webp)](https://baby-grand-amusements.github.io/successmaker-computer-lab/#orbit)

A marble shooter on a pretend computer from 2004, so the scores had to look like that system made them. The striped rows are the parts `even` and `blank`. "Try Again" has `slot="after"`, which puts it below the scores.

[Play](https://baby-grand-amusements.github.io/successmaker-computer-lab/#orbit) · [Code](https://github.com/dills122/successmaker-computer-lab/blob/main/src/orbit.js) · [Styles](https://github.com/dills122/successmaker-computer-lab/blob/main/src/orbit.css)

## Pulse Drive

[![Pulse Drive: neon on black, with the name and the scores in two frames beside Play again](images/pulse-drive.webp)](https://baby-grand-amusements.github.io/pulse-drive/)

A roguelike shooter that runs on the beat. One dialog serves as menu, pause and results, and `no-scores` hides the board when it isn't wanted. Eight variables and a color for the player's own row are nearly all of its styling.

[Play](https://baby-grand-amusements.github.io/pulse-drive/) · [Code](https://github.com/dills122/pulse-drive/tree/main/src) · [Styles](https://github.com/dills122/pulse-drive/blob/main/src/scores.css)

## The Great Indoors

[![The Great Indoors: a page of field notes, with the catch on the left and the longest fish on the right](images/the-great-indoors.webp)](https://baby-grand-amusements.github.io/the-great-indoors/)

Fishing in the wallpaper. The board counts centimeters (`format: 'count'`, `unit: 'cm'`), and much of its wording is the game's own. It uses `<score-entry>` and `<score-board>` by themselves, each in its own place on the page of a journal.

[Play](https://baby-grand-amusements.github.io/the-great-indoors/) · [Code](https://github.com/dills122/the-great-indoors/blob/main/src/game.js)

## Slack Water

[![Slack Water: a small board in the side panel, next to the town at night](images/slack-water.webp)](https://baby-grand-amusements.github.io/lunch-break-jam/slack-water/)

A town on a tidal flat, where every building works twice: once dry, once drowned. One round counts for two boards, townsfolk and seafolk, so there is a tab for each. The game draws everything else on a canvas, and the panel sits in the space it leaves, with three `rows`.

[Play](https://baby-grand-amusements.github.io/lunch-break-jam/slack-water/) · [Code](https://github.com/dills122/lunch-break-jam/blob/main/games/slack-water/src/scores.js)

## Six games from one jam

In [Shwimp for Mayor](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/), a cat runs for office. Each game is a single HTML file with the library inside, and draws its results on a canvas. The panel only holds the scores, next to those results or below them on a phone. All six look different.

### Wide Appeal

[![Wide Appeal: a pixel art newspaper with a cat as the new mayor, and the top candidates beside it](images/wide-appeal.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/velvet)

[Play](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/velvet) · [Code](https://github.com/dills122/shwimp-for-mayor-game-jam/tree/main/games/Velvet)

### Act Casual, Shwimp!

[![Act Casual, Shwimp!: purple pixel art with a gold frame, and the scores of the day shift](images/act-casual.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/marmalade)

A board for the day shift and one for the night shift.

[Play](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/marmalade) · [Code](https://github.com/dills122/shwimp-for-mayor-game-jam/tree/main/games/Marmalade)

### Shwimp's Swing Vote!

[![Shwimp's Swing Vote!: a red election night screen, with the board above the player's name](images/swing-vote.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/pickle)

The board comes first here, and the player's name below it.

[Play](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/pickle) · [Code](https://github.com/dills122/shwimp-for-mayor-game-jam/tree/main/games/Pickle)

### One (1) Adult

[![One (1) Adult: race results on checkered paper, with the fastest times beside them](images/one-adult.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/toaster)

Two races against the clock, so both boards have `format: 'time'` and the lowest wins.

[Play](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/toaster) · [Code](https://github.com/dills122/shwimp-for-mayor-game-jam/tree/main/games/Toaster)

### Shove City!

[![Shove City!: a re-elected cat with a crown, and the most votes beside it](images/shove-city.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/tuba)

[Play](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/tuba) · [Code](https://github.com/dills122/shwimp-for-mayor-game-jam/tree/main/games/Tuba)

### Bait & Ballot

[![Bait & Ballot: a black and cream front page, with the player's own row in dark blue](images/bait-and-ballot.webp)](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/wildcard)

[Play](https://baby-grand-amusements.github.io/shwimp-for-mayor-game-jam/#play/wildcard) · [Code](https://github.com/dills122/shwimp-for-mayor-game-jam/tree/main/games/Wildcard)

## How they share their scores

All of them use one service, [`shwimp-scores`](https://github.com/dills122/shwimp-scores), which runs on [`@scorecade/cloudflare`](../packages/cloudflare). It is a good example of a service with many games, boards and limits.

[Midnight Zoomies](https://baby-grand-amusements.github.io/midnight-zoomies/), [Snow Taxi](https://baby-grand-amusements.github.io/shwimps-snow-taxi/), [Midnight Bakery](https://baby-grand-amusements.github.io/shwimps-midnight-bakery/) and [Moving Company](https://baby-grand-amusements.github.io/shwimps-moving-company/) use the same service, with the library that Scorecade grew out of.
