# Scorecade

Scoreboards for browser games: one tag for the whole results screen, and scores kept wherever you like.

> **This is a beta.** Details can still change before 0.1.0. The [changelog](CHANGELOG.md) says what did.

```html
<score-panel>
  <h1>Game over</h1>
  <button autofocus>Play again</button>
</score-panel>
```

| Package | What it is | Who needs it |
|---|---|---|
| [`scorecade`](packages/scorecade) | The components, with scores kept in the browser, in the service below, or in your own storage | Every game. It works without the other two |
| [`@scorecade/service`](packages/service) | A scoring service to share scores between players. Runs on Node.js, Bun, Deno and Cloudflare, with SQLite or a database you connect | You, if you have a server of your own |
| [`@scorecade/cloudflare`](packages/cloudflare) | That service on your own Cloudflare account, with its OpenTofu files and commands to try it, deploy it and moderate it | You, if you have no server. It brings `@scorecade/service` along |

Start with the [quick start](packages/scorecade#quick-start), or open [`examples/plain/index.html`](examples/plain/index.html) after building. [`examples/node`](examples/node) is a server for it. What the service answers is in the [API](docs/api.md), and what it stores is in [What is stored](docs/privacy.md). How it all fits together is in the [design](docs/design/2026-12-27-scorecade-design.md).

## Working on it

You need Node.js 22.19 or newer and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm check
```

`pnpm check` checks the types, builds, and runs every test, including those in a real browser. The ones for Bun and Deno are skipped if you don't have them. To run the browser tests in Safari's engine, use `BROWSER=webkit pnpm test:browser` after `pnpm --filter scorecade exec playwright install webkit`.

New versions are explained in [Releasing](docs/releasing.md), and the [security policy](SECURITY.md) says how to report a problem privately.

## License

[MIT](LICENSE)
