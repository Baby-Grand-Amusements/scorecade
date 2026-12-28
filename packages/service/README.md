# Scorecade's scoring service

Shared scoreboards for browser games, on your own server and your own database. It goes with [`scorecade`](https://github.com/dills122/scorecade/tree/main/packages/scorecade), which puts the results on the page. On Cloudflare, [`@scorecade/cloudflare`](https://github.com/dills122/scorecade/tree/main/packages/cloudflare) sets all of this up for you.

- One function, from a web request to a response. It runs on Node.js, Bun, Deno and Cloudflare, by itself or inside a site you already have.
- Scores are kept in a SQLite file, or in any database you connect.
- It refuses scores that can't be real, filters rude names, and limits how much one visitor can send.

> **This is a beta.** Details can still change before 0.1.0. The [changelog](https://github.com/dills122/scorecade/blob/main/CHANGELOG.md) says what did.

## Quick start

You need Node.js 24 or newer. Version 22 works too, with a warning about SQLite.

```bash
npm install @scorecade/service
```

Save this as `server.mjs`, with your own address and game:

```js
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createService } from '@scorecade/service'
import { nodeHandler } from '@scorecade/service/node'
import { sqliteStore } from '@scorecade/service/sqlite'

const service = createService({
  config: {
    sites: ['https://ann.github.io'],
    games: {
      'ann-space-race': { boards: { score: { name: 'High score' } } }
    }
  },
  secret: process.env.SCORES_SECRET,
  store: sqliteStore(new DatabaseSync('scores.db')),
  dev: process.argv.includes('--dev')
})

createServer(nodeHandler(service)).listen(8787)

const cleanUp = () => service.cleanup().catch(console.error)
cleanUp()
setInterval(cleanUp, 86_400_000) // once a day
```

Make a secret, and start it:

```bash
echo "SCORES_SECRET=$(openssl rand -hex 32)" >> .env
node --env-file=.env server.mjs --dev
```

Then give your game its address. Nothing else in the game changes.

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'High score' } },
  url: 'http://localhost:8787'
})
```

**Keep `.env` and `scores.db` private:** the secret is in one and your players are in the other. Add both to `.gitignore`, and keep them out of any folder that your website serves.

With `--dev`, pages on `localhost` may use the service and errors are logged in full. Leave it out on your real server.

[examples/node](https://github.com/dills122/scorecade/tree/main/examples/node) has all of this, and the commands for [moderation](#moderation).

### Going live

1. **Give the service an `https` address.** A game on an `https` page can't use one without it. Usually a host does this for you, or a proxy such as nginx in front of the service.
2. **Tell it which header has the visitor's address,** because every request now comes from that proxy: see [the visitor's address](#the-visitors-address). Until you do, boards can be read and nothing can be saved.
3. **Let nobody around the proxy.** If it runs on the same computer, listen with `.listen(8787, '127.0.0.1')`. Otherwise visitors can reach port 8787 directly and write that header themselves.
4. **Put your game's address in `sites`,** and leave out `--dev`.

When you add a game or a board later, update the service first and the game after it. Scores for a board that the service doesn't know yet wait on the player's device, for up to a day.

## Settings

`config` says which pages may send scores, and for which games:

| Setting | |
|---|---|
| `sites` | The addresses your games are on, such as `https://ann.github.io`. Without a path, because browsers don't send one. Pages anywhere else are refused |
| `games` | Each game's `boards`, the same list as in the game, and `limits` if you like |
| `reservedNames` | Names nobody can take, besides "admin", "moderator" and the like |
| `allowName` | Your own function to decide about a name, instead of the built-in filter for rude words |
| `offlineCopies` | `true` also accepts pages opened from a file, which browsers call `null`. Any website can pretend to be one |

If a page is refused, the browser's console names the address to add to `sites`. On **itch.io** that is `https://html-classic.itch.zone` at the moment. Everyone's games there share that address, so anyone who uploads a game can use your service too.

### Limits

A score comes from the player's browser, so a determined person can always send one they made up. Limits catch the clumsy ones:

```js
const games = {
  'ann-space-race': {
    boards: { score: { name: 'High score' }, lap: { name: 'Fastest lap', format: 'time' } },
    limits: {
      score: { max: 100000, minSeconds: 20, maxPerSecond: 50 },
      lap: { minSeconds: 15 }
    }
  }
}
```

| Limit | |
|---|---|
| `max` | The highest score there can be |
| `minSeconds` | The shortest run that can end with a score |
| `maxPerSecond` | The most a player can score in a second, on average over the whole run |

The service knows when each run began, so nobody can claim a longer one. A time can't be longer than its run either. All of these allow 5 seconds more for slow networks, so a `minSeconds` of 5 or less does nothing. Leave plenty of room: a real score that is refused is worse than a fake one that isn't.

## Where scores are kept

| | Good for |
|---|---|
| `sqliteStore(db)` | A server with its own disk. Give it an open database from `node:sqlite` or `bun:sqlite`. `':memory:'` keeps scores until the server stops |
| `d1Store(db)` | Cloudflare D1. It comes with [`@scorecade/cloudflare`](https://github.com/dills122/scorecade/tree/main/packages/cloudflare) |
| `sqlStore(database)` | [Another database that speaks SQLite's SQL](#another-sql-database) |
| Your own | [Anything else](#your-own-store) |

`sqliteStore` makes its own tables, and brings an older file up to date. Give it a file of its own, not one that your site already uses. Several programs can use the file at once. To back it up while the service runs, use `VACUUM INTO 'copy.db'`. Copying the file itself can miss the newest scores.

### Another SQL database

`sqlStore` does the work. It only needs a way to run a list of statements, all of them or none. This is how it is done for Cloudflare D1:

```js
import { sqlStore } from '@scorecade/service/sql'
import { SQLITE } from '@scorecade/service/sqlite'

export const d1Store = (db) => sqlStore({
  dialect: SQLITE,
  async batch(statements) {
    const answers = await db.batch(statements.map(({ sql, values }) => db.prepare(sql).bind(...values)))
    return answers.map(({ results }) => results)
  }
})
```

It passes our tests. Turso speaks the same SQL, but hasn't been tried. The tables are in `MIGRATIONS` from `@scorecade/service/sqlite`: a list of SQL scripts to run once each, in order. All of the statements in a batch have to be in one transaction.

### Your own store

A store is an object with the functions in the type `Store`. The service makes every rule, and the store carries them out. Test yours with the tests that ours have to pass, in any test runner:

```js
import { test } from 'node:test'
import { storeTests } from '@scorecade/service/testing'
import { myStore } from './my-store.js'

// Each test needs an empty store of its own.
for (const { name, run } of storeTests) test(name, () => run(myStore()))
```

## Other platforms

`service.fetch` takes a web-standard `Request` and gives back a `Response`. Pass it the visitor's address each time.

```js
// Bun
Bun.serve({
  port: 8787,
  fetch: (request, server) => service.fetch(request, { address: server.requestIP(request)?.address })
})
```

```js
// Deno
Deno.serve({ port: 8787 }, (request, info) => service.fetch(request, { address: info.remoteAddr.hostname }))
```

```js
// Express
app.use('/scores', nodeHandler(service))
```

It works under any path, such as `url: 'https://my-site.com/scores'`. So it can be a route in Next.js, SvelteKit, Hono, or anything else that hands you a `Request`. Send it `GET`, `POST`, `PUT`, `DELETE` and `OPTIONS`.

### The visitor's address

The service tells visitors apart by their network address, so it has to be given the real one. It never stores or logs it. Without one, boards can still be read, everything else is refused, and the log says why.

Use the address of the connection when visitors reach your server directly, as above. Behind a proxy or on a host, that is the proxy's own address.

**Never pass a proxy's address.** Everyone behind it would look like one visitor. They would share one limit, and anyone could type a name from the board and post as that player. The service refuses this computer's own address for that reason, and `nodeHandler` also notices the usual headers of a proxy. Nothing can notice every proxy, so check it yourself, above all with Bun and Deno.

Use the header your host sets instead:

| | Header |
|---|---|
| Cloudflare | `CF-Connecting-IP` |
| Vercel | `x-real-ip` |
| Fly.io | `Fly-Client-IP` |
| Your own nginx | `X-Real-IP`, with `proxy_set_header X-Real-IP $remote_addr;` |

```js
createServer(nodeHandler(service, { address: (request) => request.headers['x-real-ip'] })).listen(8787, '127.0.0.1')
```

**Only use a header that your host always sets itself.** Visitors can send any header they like. If nothing in front of your server replaces it, they can pretend to be someone new with every request, and the limits do nothing. The same goes for a proxy they can get around, so `'127.0.0.1'` above lets only this computer in. Don't pass on the whole of `X-Forwarded-For`: it can be a list, and its first entry is often whatever the visitor wrote.

### More than one server

Requests are counted in memory, and top rows are kept there for 15 seconds. With several servers each counts on its own. To count together, pass a `limiter`, and a `cache` if you like:

```js
const service = createService({
  config, secret, store,
  // True if this is still within the limit
  limiter: async ({ name, key, limit, seconds }) => (await counter.add(`${name}:${key}`, seconds)) <= limit
})
```

`LIMITS` lists them: each minute 12 writes from one player, 120 from one connection and 300 from one network, and 600 new runs from one network. A whole school can share a network, so they are loose.

## Moderation

There is no admin page to attack. The commands work on the store directly, from your own computer or server:

```js
import { moderate } from '@scorecade/service/mod'

process.exitCode = await moderate(process.argv.slice(2), { config, store, confirm })
```

`confirm` asks a question and resolves to true for yes. [examples/node/mod.mjs](https://github.com/dills122/scorecade/blob/main/examples/node/mod.mjs) has one to copy.

| Command | |
|---|---|
| `top <game> <board> [period]` | The 50 best on a board, with the ids the other commands need |
| `find <name>` | Players with this in their name, and their bests |
| `recent`, `flagged` | The last 30 runs, from everyone or from flagged players |
| `hide <run id>` | Takes one run off every board, and brings back the player's best before it |
| `rename <player id> <name>` | Gives a player another name |
| `block <player id>`, `unblock <player id>` | Hides a player and everything they post, or shows them again |
| `delete <player id>` | Deletes a player and everything stored about them, for good. For someone who asks you to, and can't do it from the browser they started in |

A change shows what it will do and asks first. Hidden and blocked players still see their own scores, so nothing tells them. A player is flagged when their connection already made eight new players that day.

There are no accounts, so some of this can be undone by a stubborn player:

- **After `rename`** they can choose the old name again. Add it to `reservedNames` and nobody can.
- **After `block`** they can start again as a new player, by clearing their browser or with "Remove my scores". Block that one too.

## Good to know

- **Turning a board around** needs a new `season`. If you change `better` without one, scores from before keep the order they had.
- **Keep the secret out of your code.** It proves that runs were started here. If it leaks, replace it. Runs being played at that moment don't count, and players who cleared their browser before then aren't recognized by their name. Everything else goes on.
- **A run counts for a day** after it began, and once.
- **Someone who cleared their browser** gets their scores back by choosing the same name on the same network, browser and system within 30 days. So someone on the same network can post under a name they saw on a board. That can be a school or a home, and also many customers of one mobile provider. They can't rename or remove that player.
- **Call `cleanup()` once a day.** What it deletes is in [what is stored](https://github.com/dills122/scorecade/blob/main/docs/privacy.md), to adapt for your own players.
- **Every request** is described in the [API](https://github.com/dills122/scorecade/blob/main/docs/api.md), for writing a service of your own that `url` can use.

## License

MIT
