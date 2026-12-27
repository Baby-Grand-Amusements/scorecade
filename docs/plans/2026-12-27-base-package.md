# Base Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The `scorecade` package: scoreboards kept in the browser by default, or in a developer's own storage, with a results panel that needs no custom layout, loading, focus or keyboard code.

**Architecture:** `createScores` holds players, waiting runs and personal bests on the device, and hands finished runs to a *storage* through one small interface. Browser storage is written through that same interface. Three web components draw what it knows, and the panel is made of the other two.

**Tech Stack:** TypeScript run directly by Node.js, esbuild, `node --test`, Playwright (Chromium and WebKit), pnpm.

**Spec:** `docs/design/2026-12-27-scorecade-design.md`, step 1 of "Order of work". The starting point is `sdk/` and `shared/` in `shwimp-scores` at `a175521`, with their tests.

## Global Constraints

- No runtime dependencies. The plain script is at most 15 KB (15,360 bytes) gzipped, and the build fails above it.
- Node.js 22.19 or newer for the tools. Browsers from 2023 on (`es2022`).
- Nothing after setup throws or rejects because of a storage. Mistakes in the setup throw or warn at once and say what to change.
- `run.finish()` resolves after 0.8 seconds at most.
- Names are shown with text nodes, never as HTML. A player's `key` never appears in an element, an event or a console message.
- The plain script defines `Scorecade` and contains no `</script`, `@@word@@` or `__WORD__`.
- Saved data keeps today's arrangement: `<savedAs>:players`, `<savedAs>:pending:<run id>` and `<savedAs>:best:<game>/<board>@<season>`, with the fields the old library reads (`key`, `id`, `handle`, `tag`, `joined`, `used`). New fields are only added.
- There is no default address. `url` arrives in step 2, and until then it is refused like any unknown option.
- `private: true` stays in `package.json` until the owner approves a release.

## Review Focus

1. **The tags are on the page before `createScores` runs, or it never runs.** They wait without errors, start working when it does, and after a few seconds say in the console what they are waiting for. (Task 5)
2. **Two developers' games on one host.** Neither sees the other's players, scores or keys. (Task 4)
3. **Browser storage that is blocked, full or damaged.** Scores last until the page closes, and nothing throws. (Tasks 3 and 4)
4. **A game that starts the next run before `finish` has answered.** The older answer never replaces the newer result. (Task 4)
5. **A panel shown early inside a `<dialog>`, sized to its content.** It doesn't collapse, show in halves, or let a hidden button be pressed. (Task 6)

---

### Task 1: Workspace and shared rules

**Files:**
- Create: `package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `packages/scorecade/package.json`, `packages/scorecade/src/{types,rules,format,names}.ts`
- Test: `packages/scorecade/test/rules.test.ts`

**Interfaces:**
- Produces: `types.ts` with every public type; `periodKeys(ms: number, local: boolean): Record<Period, string>`; `sortValue(board, value): number` (lower is better); `formatScore(board, value): string`; `tidyName(input: unknown): string | null`; `foldName(name: string): string`; `tagOf(id: string): string`.

- [ ] **Step 1:** Failing tests: UTC and local period keys around midnight, Monday and a clock change; `formatScore` for all five formats as in `shwimp-scores`; `tidyName` accepts 2–16 of `A–Z a–z 0–9 space - _` with a letter and at most six digits, and folds spaces.
- [ ] **Step 2:** `pnpm test` fails because the modules don't exist.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `pnpm test` and `pnpm typecheck` pass. Commit.

### Task 2: Setup that explains mistakes

**Files:** Create `src/boards.ts`, `src/text.ts`; test `test/boards.test.ts`

**Interfaces:**
- Produces: `readBoards(input: unknown): Record<string, Board>`, throwing `TypeError`; `readText(input): Text`; `fill(template: string, values: Record<string, string>): string` for `{score}`-style gaps.

- [ ] **Step 1:** Failing tests. Only `name` is needed, and the defaults are the design's table: `points`; `low` for `time`, else `high`; `min` 1, 0 for `stage`, `null` for `cash`; `season` 1. Each of these throws a message naming the board and the fix: no boards, an id that isn't `[a-z0-9-]{1,64}`, no name, an unknown format, `stage` without `labels`, a bad `season`, an unknown field, and `max`, `minSeconds` or `maxPerSecond` ("belongs in the service's settings").
- [ ] **Step 2:** Watch them fail, implement, watch them pass, commit.

### Task 3: Browser storage

**Files:** Create `src/device.ts` (from `sdk/src/storage.js`), `src/storages/browser.ts`; test `test/browser-storage.test.ts`

**Interfaces:**
- Produces: `safeStorage(open): Device` with `get`, `set`, `remove`, `names`; `browserStorage({ device, prefix, now }): Required<Omit<ScoreStorage, 'start'>>` with `onDevice: true`.
- Saves `<prefix>:boards:<board>@<season>` as `{ [periodKey]: [playerId, value, at][] }` and `<prefix>:names` as `{ [playerId]: name }`.

- [ ] **Step 1:** Failing tests: one row per player, board and period; a worse score changes nothing; ties go to the earlier; `low` boards; `save` returns all three ranks and `newBest`; a new day empties `today` and a new week `week`; past days and weeks are deleted; at most 100 rows a period; renaming shows on old rows; `forget` removes the player everywhere; damaged and blocked storage.
- [ ] **Step 2:** Watch them fail, implement, watch them pass, commit.

### Task 4: Runs and players

**Files:** Create `src/client.ts`, `src/players.ts`, `src/poller.ts` (from `watch.js`), `src/registry.ts`, `src/errors.ts`; tests `test/client.test.ts`, `test/watch.test.ts`, `test/helpers/page.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces: `createScores(options: ScoresOptions): Scores` (one per game and page); `ScoreError(code)`; for the components only, `inside(scores): { text, onDevice, canForget, views: Set<View>, settled(board, options): Promise<void> }` where `View = { finishing(): void; ready(result, boards: string[]): Promise<void>; finished(): void }`, and `whenCreated(game: string | null, tell: (scores) => void): () => void`.

- [ ] **Step 1:** Failing tests, brought over from `test/sdk.test.js` with a fake storage in place of the fake server, and the new words: `saved`, `needs-name`, `waiting` (`sending`, `offline`, `slow-down`) and `kept` (`below-min`, `no-score`, `skipped`, `offline`, `refused`). New ones: `finish` resolves within 0.8 s when a storage hangs, and `latest` moves on afterwards; `finish` waits for the views; a storage with only `save` and `top` gets a rank from the top rows; a throwing storage is reported once in the console; `start` that fails keeps the run on the device; a run waiting longer than a day is dropped after its next failure; two games on one host keep apart unless `savedAs` joins them; saved players have the old library's fields.
- [ ] **Step 2:** Watch them fail, implement, watch them pass, commit.

### Task 5: Board and entry components

**Files:** Create `src/elements/{dom,styles,board,entry,define}.ts`, `src/index.ts`; tests `test/browser/components.test.ts`, `test/helpers/browser.ts`, `test/pages/components.html`

**Interfaces:**
- Consumes: `inside`, `whenCreated`.
- Produces: `<score-board board period rows game>` and `<score-entry game>`, each with a `scores` property. A board without `board` shows a tab for every board and has `prepare(boards: string[]): Promise<void>`. An entry has `fullHeight(): number`. Both send a `scorecade-let-go` event, not composed, when they give up the keyboard.

- [ ] **Step 1:** Failing tests, brought over from `components.test.js`, plus: board tabs; tags on the page before `createScores`; the console hint after three seconds; Escape as the design says; the device wording; the name box is at least 16 px on touch screens; no "Remove my scores" without `forget`.
- [ ] **Step 2:** Watch them fail, implement, watch them pass in Chromium and WebKit, commit.

### Task 6: The results panel

**Files:** Create `src/elements/panel.ts`; test `test/browser/panel.test.ts`, `test/pages/panel.html`

**Interfaces:**
- Produces: `<score-panel board period rows layout no-scores game>`, attribute `waiting` set by itself, parts `content` and `scores` besides those of the other two.

- [ ] **Step 1:** Failing tests: shown after `finish`, everything is drawn in the first frame; shown before, nothing is seen or pressable until it is ready, 0.8 s at most; a panel already on screen never disappears; side by side from 560 px and stacked below; a dialog sized to its content doesn't collapse; the height is the same with the name form open and closed; a short screen keeps the game's content in view while the board scrolls; `autofocus` gets focus on appearing and after the form closes or a tab is clicked; Enter on it starts the game once; keys and clicks on the game's content reach the game; Escape inside a `<dialog>`; `no-scores`.
- [ ] **Step 2:** Watch them fail, implement, watch them pass in Chromium and WebKit, commit.

### Task 7: What people install

**Files:** Create `packages/scorecade/scripts/build.mjs`, `src/global.ts`, `themes/{plain,neon,pixel}.css`; test `test/package.test.ts`

**Interfaces:**
- Produces: `dist/index.js`, `dist/scorecade.js` (defines `Scorecade`), `dist/types/`, and package exports `.`, `./themes/*.css` and `./dist/scorecade.js`.

- [ ] **Step 1:** Failing tests: the constraints on the plain script; importing on a server; a packed copy installed in an empty project type-checks a small TypeScript game and runs from both entry points.
- [ ] **Step 2:** Watch them fail, implement, watch them pass, commit.

### Task 8: Example, quick start and checks on GitHub

**Files:** Create `examples/plain/index.html`, `packages/scorecade/README.md`, `.github/workflows/check.yml`; modify `README.md`; test `test/browser/example.test.ts`

- [ ] **Step 1:** Failing test: a whole round of the example by keyboard and by touch, a name, a second round started with Enter, and no console errors.
- [ ] **Step 2:** Write the example and README. Every code block in the README is run or type-checked by a test.
- [ ] **Step 3:** Everything passes: `pnpm check`. Commit.
