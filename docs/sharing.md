# Sharing scores

By default everyone who plays on one browser shares its boards, like an arcade cabinet. There are two ways to share them between all your players:

| | |
|---|---|
| [The service](#the-service) | A small program that you run [on Cloudflare](../packages/cloudflare) or [on a server of your own](../packages/service). It checks scores, filters rude names and limits how much one visitor can send |
| [Your own API](#your-own-api) | Two functions that talk to what you already have |

## The service

Give your game its address:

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

## Your own API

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

### More functions

You can add more, one at a time:

| | What it adds |
|---|---|
| `save` returns `{ boards: { score: { today: 4, newBest: true } } }` | The exact rank. Otherwise it is only known for players among the top 50 |
| `start({ game })` | Whatever it returns comes back to `save` as `run.ticket`, for servers that want proof of when a round began. If it fails, that round stays on the device |
| `rank({ game, board, period, player })` | The player's own row when they are below the others. Return `{ rank, value }`, or `null` |
| `rename({ game, player, name, separate })` | Checks a name before it is used, and changes it on scores they already have. `separate` means someone else on this browser has that name too. May return `{ id }` if your server chooses it |
| `forget({ game, player })` | "Remove my scores" |
| `onDevice: true` | The form says that names stay on this device |

If your server can answer the same requests as `@scorecade/service`, described in its [API](api.md), `url` is all you need.
