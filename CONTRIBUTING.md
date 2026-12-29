# Contributing

You need Node.js 22.19 or newer and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm check
```

`pnpm check` checks the types, builds, and runs every test, including those in a real browser. The ones for Bun and Deno are skipped if you don't have them.

To run the browser tests in Safari's engine:

```bash
pnpm --filter scorecade exec playwright install webkit
BROWSER=webkit pnpm test:browser
```

## What is where

| Folder | |
|---|---|
| [`packages/scorecade`](packages/scorecade) | The components and the library that games use |
| [`packages/service`](packages/service) | The scoring service |
| [`packages/cloudflare`](packages/cloudflare) | That service on Cloudflare, with its OpenTofu files and commands |
| [`examples/plain`](examples/plain/index.html) | A whole game in one file. Open it after building |
| [`examples/node`](examples/node) | A server for it |
| [`docs`](docs) | The guides. The tests run or type-check their examples, and follow their links |

How it all fits together is in the [design](docs/design/2026-12-27-scorecade-design.md). New versions are explained in [Releasing](docs/releasing.md).
