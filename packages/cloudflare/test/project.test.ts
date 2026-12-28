import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openProject } from '../src/project.ts'
import { ACCOUNT, TOKEN } from './helpers/api.ts'
import { CONFIG, ENV, project, temporary } from './helpers/project.ts'

const ZONE = '9f'.repeat(16)

test('outside a project it says what to do', async (t) => {
  const folder = await temporary(t)
  assert.throws(() => openProject(folder), /^Error: There is no scores\.config\.js here\. Run this in the folder that "npx @scorecade\/cloudflare init" made\.$/)
})

test('.env is read line by line, and what is wrong is named', async (t) => {
  const { folder, write } = await project(t)
  const { settings } = openProject(folder)
  assert.deepEqual(settings(), { token: TOKEN, accountId: ACCOUNT, name: 'scorecade', domain: null, zoneId: null })
  await write('.env', `${ENV}SCORES_NAME=my-scores # mine\nSCORES_DOMAIN=scores.example.com\nCLOUDFLARE_ZONE_ID=${ZONE}\n`)
  assert.deepEqual(settings(), { token: TOKEN, accountId: ACCOUNT, name: 'my-scores', domain: 'scores.example.com', zoneId: ZONE })

  const wrong: [string, RegExp][] = [
    ['', /^CLOUDFLARE_API_TOKEN is missing from \.env\. The README says how to make one\.$/],
    [`CLOUDFLARE_API_TOKEN="two words"\nCLOUDFLARE_ACCOUNT_ID=${ACCOUNT}`, /^CLOUDFLARE_API_TOKEN in \.env has a character that no token has\. Copy it again\.$/],
    [`CLOUDFLARE_API_TOKEN=${TOKEN}`, /^CLOUDFLARE_ACCOUNT_ID in \.env needs to be 32 of the characters 0-9 and a-f/],
    [`${ENV}CLOUDFLARE_ACCOUNT_ID=me@example.com`, /^CLOUDFLARE_ACCOUNT_ID in \.env needs/],
    [`${ENV}SCORES_NAME=My Scores`, /^SCORES_NAME in \.env needs to be lowercase letters, numbers and dashes\.$/],
    [`${ENV}SCORES_DOMAIN=https://scores.example.com/`, /^SCORES_DOMAIN in \.env needs to be only a name, such as scores\.example\.com\.$/],
    [`${ENV}SCORES_DOMAIN=scores.example.com`, /^CLOUDFLARE_ZONE_ID in \.env needs to be 32 .*, because there is a SCORES_DOMAIN/],
    [`${ENV}CLOUDFLARE_ZONE_ID=${ZONE}`, /^There is a CLOUDFLARE_ZONE_ID in \.env, but no SCORES_DOMAIN\. Fill in both for an address of your own, or neither\.$/]
  ]
  for (const [text, message] of wrong) {
    await write('.env', text)
    assert.throws(settings, (error: Error) => {
      assert.match(error.message, message)
      assert.ok(!error.message.includes('two words'), 'the token')
      return true
    }, text)
  }
})

test('without a .env it says how to make one', async (t) => {
  const { folder } = await project(t)
  const { settings } = openProject(folder)
  const { rm } = await import('node:fs/promises')
  await rm(`${folder}/.env`)
  assert.throws(settings, /^Error: There is no \.env here yet\. Copy \.env\.example to \.env and fill in its first two lines\.$/)
})

test('settings can come from the game’s own files, in TypeScript or JSON', async (t) => {
  const { folder } = await project(t, {
    '../boards.ts': "export const boards = { points: { name: 'Points' as string } }\n",
    '../limits.json': '{ "points": { "max": 5 } }',
    'scores.config.js': "import { boards } from '../boards'\nimport limits from '../limits.json'\nexport default { sites: ['https://me.github.io'], games: { demo: { boards, limits } } }\n"
  })
  assert.deepEqual(await openProject(folder).config(), { sites: ['https://me.github.io'], games: { demo: { boards: { points: { name: 'Points' } }, limits: { points: { max: 5 } } } } })
})

test('what is wrong with the settings is said in one sentence', async (t) => {
  const { folder, write } = await project(t)
  const { config } = openProject(folder)
  const wrong: [string, RegExp][] = [
    ['export default {', /^scores\.config\.js: Expected identifier but found end of file \(line 1\)$/],
    ["import x from './nope.js'\nexport default x", /^scores\.config\.js: Could not resolve "\.\/nope\.js" \(line 1\)$/],
    ['export default nope', /^scores\.config\.js: nope is not defined$/],
    ['export const config = {}', /^scores\.config\.js needs to export its settings, as in: export default \{ … \}$/],
    [CONFIG.replace("'https://me.github.io'", "'me.github.io'"), /^scores\.config\.js: in sites, "me\.github\.io" isn't a full address\. Use "https:\/\/me\.github\.io"\.$/]
  ]
  for (const [text, message] of wrong) {
    await write('scores.config.js', text)
    await assert.rejects(config(), (error: Error) => { assert.match(error.message, message); return true }, text)
  }
})

test('the Worker is one file with nothing left to import', async (t) => {
  const { folder, read } = await project(t)
  const { bundle } = openProject(folder)
  const { code, files } = await bundle()
  assert.equal(await read('dist/worker.js'), code)
  assert.doesNotMatch(code, /^import /m)
  assert.match(code, /export \{\n {2}\w+ as default\n\}/)
  assert.ok(files.some((file) => file === `${folder}/scores.config.js`), files.join('\n'))
})
