# Cloudflare Adapter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `@scorecade/cloudflare`: the scoring service on a developer's own Cloudflare account, from an empty folder to a live address with `init`, `dev` and `deploy`.

**Architecture:** The package has two halves. `createWorker(config)` is the Worker: it joins `@scorecade/service` to Cloudflare's database, rate limiter and cache. The command, `scorecade-cloudflare`, copies a small project for the developer to own, runs it locally, and deploys it with OpenTofu. Service code, tables and commands stay in the package, so fixes arrive by updating it.

**Tech Stack:** TypeScript, esbuild 0.28.2, Miniflare 5.20261217.1 (Cloudflare's own runtime, locally), OpenTofu 1.8 or newer with the Cloudflare provider 5.30 or newer, `node --test`.

**Spec:** `docs/design/2026-12-27-scorecade-design.md`, "The Cloudflare adapter" and step 3 of "Order of work". The starting point is `infra/`, `service/src/{app,worker}.js` and `scripts/{ops,cloud,dev,mod}.mjs` in `shwimp-scores` at `a175521`, which run the live service.

## For the owner to check

These are new, or differ from the design:

1. **Wrangler isn't used.** The design took it for granted. The package needs three things from it, and has all of them with less: Miniflare runs the service locally, esbuild makes the Worker's file, and Cloudflare's web API runs the table changes and the moderation commands. Values then travel apart from the SQL, which Wrangler can't do.
2. **Table changes are recorded where Wrangler records them,** in `d1_migrations` under the same names, so `shwimp-scores` can move over with its database as it is.
3. **`deploy` stops if the account already has a Worker with that name** that it didn't make. Cloudflare would replace it without a word.
4. **`check`** is a command of its own as well. After a first deploy it can take half an hour before a network finds the new address.
5. **`mod delete <player id>`** arrives in `@scorecade/service`, for every database. Someone who lost the browser they started in can only ask the owner to delete their scores, and there was no command for it.
6. **On `workers.dev` the top rows are kept in the Worker's own memory,** because Cloudflare's shared cache isn't promised there.

## Global Constraints

- Node.js 22.19 or newer. TypeScript that Node can run by removing the types.
- `@scorecade/service` never imports anything of Cloudflare's.
- The names in OpenTofu stay as in `shwimp-scores`: `cloudflare_d1_database.scores`, `random_password.signing`, `cloudflare_workers_script.scores`, `cloudflare_workers_script_subdomain.scores`, `cloudflare_workers_custom_domain.scores`, `cloudflare_workers_cron_trigger.scores`. So do the bindings: `DB`, `SIGNING_SECRET`, `PLAYER_LIMIT`, `CONN_LIMIT`, `NET_LIMIT`, `RUN_LIMIT`.
- `init` never overwrites a file.
- The token goes to OpenTofu through its environment and to Cloudflare's API in a header. It is never on a command line, in a message, or in a log.
- Network addresses are never stored or logged, so Cloudflare's request logs stay off.
- Nothing changes on Cloudflare without a yes to a question that shows what will change.
- Nothing is deployed, published or pushed in this step. **OpenTofu itself may not be run in the building session,** so its files are only checked by reading and by our own tests. The report says so.

## Review Focus

1. A developer runs a command from the wrong folder, or before filling in `.env`: they get one sentence saying what to do, not a stack trace.
2. A setting is wrong in `scores.config.js` while `dev` runs: it says so, keeps answering with the last good settings, and picks up the fix.
3. `deploy` stops halfway (a "no", a lost connection): running it again goes on from there, and nothing is made twice.
4. The scores folder sits inside a game's repository: the token and the state file must be ignored by git from the first moment.
5. Cloudflare answers with an error or something that isn't JSON: the message says what Cloudflare said, without the token.

---

### Task 1: A command to delete a player, for every store

**Files:** Modify `packages/service/src/{store,sql,mod,testing}.ts`, `packages/service/test/mod.test.ts`, `packages/service/README.md`, `docs/privacy.md`

**Interfaces:** Produces `Store['mod']['forget'](request: { player: string }): Promise<boolean>`, false if there is no such player.

- [ ] Store test `'moderators can delete a player and everything about them'`: Ann owns a player and Bea joined it. After `mod.forget({ player })` the boards, `mod.players` and `mod.runs` are empty, both browsers get `unknown-player`, Ann's run stays `used` for others, and `forget` for an unknown id is false.
- [ ] `mod` test: `delete <id>` shows the player, asks `Delete this player and everything stored about them? This can't be undone.`, and does nothing on no. Wrong ids are refused as for `block`.
- [ ] Watch both fail, implement by sharing the statements of `forget`, and watch them pass on SQLite and D1. Update the README's table and `privacy.md`. Commit.

### Task 2: The Worker

**Files:** Create `packages/cloudflare/{package.json,LICENSE,tsconfig.json,tsconfig.build.json,scripts/build.mjs}`, `src/{index,d1,worker}.ts`, `test/worker.test.ts`, `test/helpers/runtime.ts`

**Interfaces:** Produces
- `createWorker(config: ServiceConfig): { fetch(request, env, ctx): Promise<Response>; scheduled(event, env): Promise<void> }`
- `d1Store(db: D1Database): Store`
- `Env`, `ServiceConfig` as types
- `workerOptions({ script, env, folder?, port? }): MiniflareOptions` in `src/runtime.ts`, for `dev` and the tests

- [ ] Tests, in Cloudflare's runtime through Miniflare: every store test passes on `d1Store`. A visit from first run to a place on the board works. The visitor is known by `CF-Connecting-IP`. The 13th write of a player in a minute is `slow_down`. A board is served from the shared cache, and a new score shows at once. On a `workers.dev` address the shared cache is never used. `scheduled` deletes old runs. Without a binding the error names it. Only `DEV` set to `1` lets `localhost` in.
- [ ] Watch them fail, implement, pass, commit.

### Task 3: Cloudflare's API and the tables

**Files:** Create `src/{api,tables}.ts`, `test/{api,tables}.test.ts`, `test/helpers/api.ts` (a pretend API on SQLite that refuses anything the documentation doesn't allow, such as a value that isn't text)

**Interfaces:** Produces
- `cloudflare({ token, accountId, address? }): Api` with `query(database: string, statements: SqlStatement[])`, `script(database: string, sql: string)`, `workers(): Promise<string[]>`, `subdomain(): Promise<string | null>`
- `interface Tables { query(statements): Promise<Row[][]>; script(sql): Promise<Row[][]> }`
- `missingTables(db: Tables): Promise<string[]>`, `makeTables(db: Tables): Promise<string[]>`, both giving names such as `0001_start.sql`

- [ ] Tests: every store test passes through the API, where all values are text. Errors carry Cloudflare's message and never the token. A refused token points to the README. An answer that isn't JSON is reported by its status. `makeTables` runs each change once, records it in `d1_migrations` as Wrangler does, goes on from a database Wrangler made, undoes a failed change, and refuses a database that is newer than the package.
- [ ] Watch them fail, implement, pass, commit.

### Task 4: The project, `init` and the OpenTofu files

**Files:** Create `template/{scores.config.js,worker.js,package.json,README.md,env.example,gitignore}`, `template/infra/{main,variables,outputs}.tf`, `src/{init,project}.ts`, `test/{init,project,infra}.test.ts`

**Interfaces:** Produces
- `init(folder: string): { made: string[]; kept: string[] }`
- `openProject(folder: string): Project` with `config(): Promise<ServiceConfig>`, `bundle(): Promise<string>`, `settings(): Settings`
- `Settings { token; accountId; name; domain?; zoneId? }`

- [ ] Tests: `init` makes the files, a second run keeps every changed one, and the secret files are ignored by git from the start (checked with git itself). `openProject` outside a project says what to do. `settings` explains each missing or wrong line of `.env`, and wants a zone with a domain. `config` reads settings that import TypeScript or JSON, and passes on what the service finds wrong with them. The OpenTofu files have the names above, the limits of `LIMITS`, the same runtime date as `dev`, `prevent_destroy` on the database and the secret, logs off, and every variable that the commands pass.
- [ ] Watch them fail, implement, pass, commit.

### Task 5: The commands

**Files:** Create `src/{cli,dev,deploy,check}.ts`, `test/{cli,dev,deploy,check}.test.ts`

**Interfaces:** Produces the command `scorecade-cloudflare <init [folder] | dev [--port] | plan | deploy | check | mod … [--local]>`

- [ ] `dev` tests, with a real project in a temporary folder: a game on `localhost` can play a whole round, scores survive a restart, a changed limit counts without a restart, wrong settings are reported and the last good ones kept, and a port in use is one sentence.
- [ ] `deploy` tests, with the tools passed in: the steps and their order on a first and a later deploy. A "no" stops everything after it. It stops before changing anything when `sites` is empty, when the account has another Worker of that name, or when it needs `workers.dev` and the account has no name there yet. Only OpenTofu gets the token.
- [ ] `check` tests against a real local service: all is well, another website is let in, the limiter does nothing, and an address that isn't found yet.
- [ ] `cli` tests: every wrong use is one sentence and exit code 1. `mod` works on the live database through the API and with `--local` on the one of `dev`.
- [ ] Watch them fail, implement, pass, commit.

### Task 6: The package and its documentation

**Files:** Create `packages/cloudflare/README.md`, `test/package.test.ts`. Modify the root `README.md`, `packages/service/README.md`, the design

- [ ] Tests: the packed package holds only what is needed. From it, `init`, `dev` and a visit work in an empty folder. The README's examples have the right types, and its table names every command.
- [ ] Write the README: from nothing to a live address, the token's permissions, the state file, updating, rolling back, the free plan's limits, a flood, moderation, leaving.
- [ ] `pnpm check` in both browsers' engines. Commit.

## At the end

A fresh reviewer reads the whole branch with the Review Focus above. Then it waits for the owner: a pull request, and the trial on a separate, temporary deploy that the design asks for.
