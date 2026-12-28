# Scorecade on Cloudflare

Shared scoreboards for your browser games, on your own Cloudflare account. This is [Scorecade's scoring service](https://github.com/dills122/scorecade/tree/main/packages/service) with everything it needs there: a database, rate limits, a daily cleanup, and the commands to try it, deploy it and moderate it.

- You own the account, the scores and the files that describe it all. Nobody else is involved.
- A small game fits in Cloudflare's free plan.
- You don't need a domain.

> **This is a beta.** Details can still change before 0.1.0. The [changelog](https://github.com/dills122/scorecade/blob/main/CHANGELOG.md) says what did.

## Quick start

You need Node.js 22.19 or newer.

```bash
npx @scorecade/cloudflare init
cd scores
npm install
```

This makes a folder called `scores`, which is yours. It can sit inside your game's repository. Say which sites and games it is for in `scores.config.js`:

```js
/** @type {import('@scorecade/cloudflare').ServiceConfig} */
export default {
  sites: ['https://ann.github.io'],
  games: {
    'ann-space-race': {
      boards: { score: { name: 'High score' } }, // the same list as in the game
      limits: { score: { max: 100000 } } // refuses anything higher
    }
  }
}
```

The service's README explains [every setting](https://github.com/dills122/scorecade/tree/main/packages/service#settings). To write your boards only once, keep them in a file that both the game and this one import. It can be TypeScript or JSON too.

Now run it on your own computer:

```bash
npm run dev
```

And give your game the address. Nothing else in the game changes.

```js
import { createScores } from 'scorecade'

const scores = createScores({
  game: 'ann-space-race',
  boards: { score: { name: 'High score' } },
  url: 'http://localhost:8787'
})
```

Play a round, and it is on the board. The scores are in `scores/.local`, apart from the real ones. When you change `scores.config.js`, it counts at once.

## Going live

You also need a [Cloudflare account](https://dash.cloudflare.com/sign-up) and [OpenTofu](https://opentofu.org/docs/intro/install) 1.8 or newer. OpenTofu makes everything on Cloudflare from the files in `infra/`, and shows you what it will do first.

### 1. Make a token

In the Cloudflare dashboard, under **My Profile → API Tokens**, make a custom token with these permissions and nothing more:

| Scope | Permission | |
|---|---|---|
| Account | Workers Scripts: Edit | |
| Account | D1: Edit | |
| Zone | Workers Routes: Edit | Only with a domain of your own, for that domain |
| Zone | DNS: Edit | Only with a domain of your own, for that domain |

### 2. Fill in `.env`

Copy `.env.example` to `.env`. Git ignores it, because it holds the token. That token can change every Worker and every D1 database in your account, not only the scores. So give it an end date, and if the account has other things you care about, use a separate one for your scores.

| Setting | |
|---|---|
| `CLOUDFLARE_API_TOKEN` | The token |
| `CLOUDFLARE_ACCOUNT_ID` | In the address of your dashboard, after `dash.cloudflare.com/` |
| `SCORES_NAME` | What the Worker and its database are called. `scorecade`, unless you have another by that name. It can't change after the first deploy |
| `SCORES_DOMAIN` | For an address of your own, such as `scores.example.com`. The domain has to be on Cloudflare, and the name can't have a DNS record yet |
| `CLOUDFLARE_ZONE_ID` | That domain's zone ID, from its overview page |

Without a domain the address is `https://scorecade.<your-name>.workers.dev`. If your account has no such name yet, open **Workers & Pages** in the dashboard once.

### 3. Deploy

```bash
npm run deploy
```

The first time, it asks three times: before it makes the database, the tables, and then everything else. Read each question before you say yes. If you say no, or something fails, run it again and it goes on from there. There is one exception. If the very first deploy loses its connection at a bad moment, Cloudflare may say next time that the database exists already. Then delete that empty database in the dashboard first.

At the end it checks the live service and prints the `url` for your game. With a new domain, your network can go on saying for half an hour that there is no such address. Then wait, and run `npm run check`.

If **the rate limiter works** fails, don't connect a game: one person could fill your boards.

### 4. Keep the state file safe

`infra/terraform.tfstate` says what belongs to this service, and holds the secret that signs runs. **Keep a private copy after each deploy,** such as in a password manager. Git ignores it, so there is no other. Without it, everything has to be imported by hand before you can change anything.

Do commit the rest, with `package-lock.json` and `infra/.terraform.lock.hcl`.

## Commands

| Command | |
|---|---|
| `npx @scorecade/cloudflare init [folder]` | Makes the project. It never replaces a file, so running it again from the same place brings back one you deleted. To a `.gitignore` it adds the lines that keep secrets out |
| `npm run dev` | Runs the service on this computer. For another port: `npm run dev 8788` |
| `npm run plan` | Shows what a deploy would change on Cloudflare |
| `npm run deploy` | Changes it, asks before each step, and checks the result |
| `npm run check` | Checks the live service from the outside. It slows your own connection down for a minute |
| `npm run mod` | Lists the commands for moderation |

### Moderation

```bash
npm run mod recent
npm run mod hide 973ec46448d35a99499e0c505685d558
```

These work on the live scores, from your own computer. There is no admin page to attack. For the scores of `npm run dev`, put `local` first: `npm run mod local recent`. The service's README [lists them all](https://github.com/dills122/scorecade/tree/main/packages/service#moderation).

## Later

- **A new game or board:** deploy the service first, and the game after it.
- **A new version:** `npm install @scorecade/cloudflare@latest`, then `npm run deploy`. Changes to the tables come with it. The files in `infra/` are yours, so they stay as they are.
- **Going back:** check out the last commit that worked, then `npm ci` and `npm run deploy`. Changes to the tables never remove anything, so an older version still works with them.
- **Undoing damage to the scores:** Cloudflare can put the whole database back to any minute of the last 7 days, or 30 on the paid plan. This replaces everything in it: `npx wrangler d1 time-travel restore scorecade --timestamp="2027-01-31T12:00:00+00:00"`. Their page about [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) says more.
- **The secret leaked:** in `infra/main.tf`, take `prevent_destroy` out of `random_password.signing`, put in `keepers = { replaced = "2027-01-31" }` with today's date, and deploy. Then put `prevent_destroy` back. Runs being played at that moment don't count, and players who cleared their browser before then aren't recognized by their name.
- **Leaving:** delete the Worker and the D1 database in the dashboard, which deletes every score. Then delete the token there, and `infra/terraform.tfstate` here. If you ever deploy again, it starts from nothing.

### The free plan

These daily limits are for your whole account together, and start again at midnight UTC.

| Limit | What uses it |
|---|---|
| 100,000 requests | Every one, even if it is refused. An open board makes about 120 an hour |
| 5 million database rows read | Mostly working out ranks. A post to a board with thousands of players reads up to about 3,000 |
| 100,000 database rows written | Up to about 14 for a post to one board, so about 7,000 posts |

When one runs out, your games go on, and show the player's own bests until the next day. Other Workers and databases in the account stop too. Cloudflare's [current limits](https://developers.cloudflare.com/workers/platform/limits/) may differ.

On a `workers.dev` address the database is read more often, because Cloudflare's shared cache is only for domains.

### If someone floods it

The service slows down players, connections and networks that send too much, but every request still counts for the daily limit. With a domain of your own you can add a rate limiting rule for its address in the dashboard, which stops them before they count. Take it out again afterwards, because a strict one also stops a classroom that shares a network. Other than that there is the paid plan, or an account only for this.

## What is stored

[What is stored](https://github.com/dills122/scorecade/blob/main/docs/privacy.md) lists it, to adapt for your own players. Network addresses are never stored. `infra/main.tf` also keeps Cloudflare's request logs off, because they would hold them.

## Your own Worker

If you already have one, with its own way to deploy, use only the parts you need:

```js
import { createWorker } from '@scorecade/cloudflare'
import config from './scores.config.js'

// Has fetch and scheduled. It needs the bindings that are listed in infra/main.tf.
export default createWorker(config)
```

Its database needs the tables first. They are in `MIGRATIONS` from `@scorecade/service/sqlite`: a list of SQL scripts to run once each, in order.

`d1Store(db)` is the store by itself, for `createService` from `@scorecade/service`.

## License

MIT
