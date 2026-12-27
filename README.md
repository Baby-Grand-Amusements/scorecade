# Scorecade

Scoreboards for browser games: one tag for the whole results screen, and scores kept wherever you like.

> **Not released yet.** The first package is built and tested, but isn't on npm. The others are still to come.

```html
<score-panel>
  <h1>Game over</h1>
  <button autofocus>Play again</button>
</score-panel>
```

| Package | | |
|---|---|---|
| [`scorecade`](packages/scorecade) | The components, with scores kept in the browser or in your own storage | Built |
| `@scorecade/service` | A scoring service that runs on any platform | Next |
| `@scorecade/cloudflare` | That service on your own Cloudflare account | After that |

Start with the [quick start](packages/scorecade#quick-start), or open [`examples/plain/index.html`](examples/plain/index.html) after building. How it all fits together is in the [design](docs/design/2026-12-27-scorecade-design.md).

## Working on it

You need Node.js 22.19 or newer and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm check
```

`pnpm check` checks the types, builds, and runs every test, including those in a real browser. To run the browser tests in Safari's engine, use `BROWSER=webkit pnpm test:browser` after `pnpm --filter scorecade exec playwright install webkit`.

## License

[MIT](LICENSE)
