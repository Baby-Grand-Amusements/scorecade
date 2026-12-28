import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { run } from '../src/commands.ts'
import { ACCOUNT, DATABASE, pretendApi, TOKEN } from './helpers/api.ts'
import { CONFIG, ENV, project, temporary } from './helpers/project.ts'

const WORKER = 'cloudflare_workers_script.scores'
const ALL = ['cloudflare_d1_database.scores', 'random_password.signing', WORKER]

// The commands with everything around them pretended: OpenTofu, Cloudflare's API and the person.
async function world(t: TestContext, { files = {}, state = [] as string[], installed = true } = {}) {
  const made = await project(t, files)
  const api = await pretendApi(t)
  const steps: string[] = []
  const said: string[] = []
  const environments: Record<string, string | undefined>[] = []
  const tofu = { state, stopsAt: '' }
  const answers: boolean[] = []
  const go = (...words: string[]) => run(words, {
    folder: made.folder, address: api.address,
    print: (what) => { said.push(typeof what === 'string' ? what : JSON.stringify(what)) },
    async confirm(question) { steps.push(`ask: ${question}`); return answers.shift() ?? true },
    spawn(command, words, { env, show }) {
      assert.deepEqual([command, words[0]], ['tofu', '-chdir=infra'])
      if (!installed) return { status: null, stdout: '', missing: true }
      const step = words.slice(1).join(' ')
      environments.push(env)
      if (show) steps.push(`tofu ${step}`)
      if (step === tofu.stopsAt) return { status: 1, stdout: '', missing: false }
      if (step.startsWith('apply')) tofu.state = step.includes('-target') ? [...tofu.state, 'cloudflare_d1_database.scores'] : ALL
      if (step === 'state list') return tofu.state.length ? { status: 0, stdout: `${tofu.state.join('\n')}\n`, missing: false } : { status: 1, stdout: '', missing: false }
      if (step === 'output -raw database_id') return { status: tofu.state.length ? 0 : 1, stdout: tofu.state.length ? DATABASE : '', missing: false }
      return { status: 0, stdout: '', missing: false }
    },
    async check(target) { steps.push(`check ${target.url}${target.off ? `, and not ${target.off}` : ''}`); return [{ name: 'a board loads', ok: true, detail: '' }] }
  })
  return { ...made, api, steps, said, environments, tofu, answers, go, text: () => said.join('\n') }
}

test('the first deploy: the database, its tables, everything else, and a check', async (t) => {
  const { go, steps, api, text, environments, read, folder } = await world(t)
  assert.equal(await go('deploy'), 0, text())
  const tables = 'ask: The database needs 2 changes to its tables: 0001_start.sql, 0002_earlier_bests.sql. Make them?'
  const url = 'https://scorecade.me.workers.dev'
  assert.deepEqual(steps, ['tofu init', 'tofu apply -target=cloudflare_d1_database.scores', tables, 'tofu apply', `check ${url}`])
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM d1_migrations').get()!.n, 2)
  assert.match(text(), new RegExp(`url: '${url}'`))
  assert.match(text(), /Back up infra\/terraform\.tfstate/)
  assert.match(await read('dist/worker.js'), /me\.github\.io/)

  for (const env of environments) assert.deepEqual([env.CLOUDFLARE_API_TOKEN, env.TF_VAR_account_id, env.TF_VAR_name, env.TF_VAR_domain], [TOKEN, ACCOUNT, 'scorecade', undefined])
  assert.ok(![text(), ...steps].some((shown) => shown.includes(TOKEN)))
  assert.ok(!(await readFile(join(folder, 'dist/worker.js'), 'utf8')).includes(TOKEN))
  assert.equal(process.env.CLOUDFLARE_API_TOKEN, undefined)
})

test('a later deploy only does what is left', async (t) => {
  const { go, steps, tofu } = await world(t)
  await go('deploy')
  steps.length = 0
  tofu.stopsAt = ''
  assert.equal(await go('deploy'), 0)
  assert.deepEqual(steps, ['tofu init', 'tofu apply', 'check https://scorecade.me.workers.dev'])
})

test('a no, or a step that fails, stops everything after it, and the next try goes on from there', async (t) => {
  const { go, steps, tofu, answers, text, said } = await world(t)
  tofu.stopsAt = 'apply -target=cloudflare_d1_database.scores'
  assert.equal(await go('deploy'), 1)
  assert.deepEqual(steps, ['tofu init', 'tofu apply -target=cloudflare_d1_database.scores'])
  assert.match(text(), /OpenTofu stopped, so nothing after it was done\. Run this again to go on from there\./)
  tofu.stopsAt = ''
  answers.push(false)
  steps.length = said.length = 0
  assert.equal(await go('deploy'), 1)
  assert.match(steps.at(-1)!, /^ask: The database needs/)
  assert.match(text(), /Stopped before the tables\. Run this again to go on from there\./)
  steps.length = 0
  assert.equal(await go('deploy'), 0)
  assert.equal(steps.filter((step) => step.includes('-target')).length, 0)
})

test('a Worker whose making was never noted down is taken up again, but not someone else’s', async (t) => {
  const { go, tofu, api, text, steps, said } = await world(t)
  tofu.stopsAt = 'apply'
  assert.equal(await go('deploy'), 1)
  // Cloudflare made it, and the connection was lost before OpenTofu heard of it.
  Object.assign(api.state, { workers: ['scorecade'], database: DATABASE })
  tofu.stopsAt = ''
  assert.equal(await go('deploy'), 0, text())
  assert.match(text(), /The Worker is there already, joined to this database, so an earlier deploy was cut off\. This one goes on with it\./)

  tofu.state = ['cloudflare_d1_database.scores']
  for (const database of [null, DATABASE.replace('1', '9')]) {
    api.state.database = database
    steps.length = said.length = 0
    assert.equal(await go('deploy'), 1)
    assert.match(text(), /already has a Worker called "scorecade".*If you don't need that one, delete it in the dashboard and run this again\.$/s)
    assert.doesNotMatch(text(), /SCORES_NAME/)
    assert.deepEqual(steps, ['tofu init'])
  }
})

test('going back to an older version works with the tables of a newer one', async (t) => {
  const { go, api, text } = await world(t)
  await go('deploy')
  api.db.exec("INSERT INTO d1_migrations (name) VALUES ('0009_later.sql')")
  assert.equal(await go('deploy'), 0, text())
  assert.match(text(), /The tables have a change from a later version, 0009_later\.sql\. This version works with it\./)
})

test('it stops before changing anything when it would go wrong', async (t) => {
  const none = CONFIG.replace("['https://me.github.io']", '[]')
  const cases: [string, object, (api: Awaited<ReturnType<typeof pretendApi>>) => void, RegExp][] = [
    ['no sites', { files: { 'scores.config.js': none } }, () => {}, /sites in scores\.config\.js is empty, so no game could use the service/],
    ['another Worker', {}, (api) => { api.state.workers = ['scorecade'] }, /already has a Worker called "scorecade".*Choose another SCORES_NAME/s],
    ['no workers.dev name', {}, (api) => { api.state.subdomain = null }, /has no workers\.dev name yet.*Workers & Pages/s],
    ['no OpenTofu', { installed: false }, () => {}, /OpenTofu isn't installed.*https:\/\/opentofu\.org/],
    ['no .env', { files: { '.env': '' } }, () => {}, /CLOUDFLARE_API_TOKEN is missing/],
    ['a refused token', { files: { '.env': ENV.replace(TOKEN, 'old') } }, () => {}, /Cloudflare refused the token/]
  ]
  for (const [name, options, prepare, says] of cases)
    for (const command of ['deploy', 'plan']) {
      const { go, steps, api, text } = await world(t, options)
      prepare(api)
      assert.equal(await go(command), 1, name)
      assert.match(text(), says, name)
      assert.deepEqual(steps.filter((step) => !/^tofu init$/.test(step)), [], name)
    }
  // Its own Worker is no reason to stop.
  const { go, api } = await world(t, { state: ALL })
  api.state.workers = ['scorecade']
  assert.equal(await go('deploy'), 0)
  // Offline copies are pages without a site.
  assert.equal(await (await world(t, { files: { 'scores.config.js': none.replace('sites', 'offlineCopies: true,\n  sites') } })).go('deploy'), 0)
})

test('boards that a made-up score could top are pointed out, and nothing more', async (t) => {
  const open = `export default { sites: ['https://me.github.io'], games: { demo: {
    boards: { points: { name: 'Points' }, coins: { name: 'Coins' }, lap: { name: 'Lap', format: 'time' }, sprint: { name: 'Sprint', format: 'time' }, longest: { name: 'Longest', format: 'time', better: 'high' }, golf: { name: 'Golf', better: 'low' } },
    limits: { coins: { max: 50 }, sprint: { minSeconds: 10 } }
  } } }`
  const { go, said } = await world(t, { files: { 'scores.config.js': open } })
  assert.equal(await go('deploy'), 0)
  assert.ok(said.includes('No limit keeps made-up scores off these boards yet: demo/points (max), demo/lap (minSeconds), demo/golf (minSeconds). You can add one to limits in scores.config.js at any time.'), said.join('\n'))
  const { go: again, text } = await world(t)
  await again('deploy')
  assert.doesNotMatch(text(), /made-up/)
})

test('plan only looks', async (t) => {
  const { go, steps, api } = await world(t)
  assert.equal(await go('plan'), 0)
  assert.deepEqual(steps, ['tofu init', 'tofu plan'])
  assert.deepEqual(api.asked.filter(({ method }) => method !== 'GET'), [])
})

test('a domain of your own is passed on, and checked with workers.dev off', async (t) => {
  const { go, steps, environments, api } = await world(t, { files: { '.env': `${ENV}SCORES_NAME=mine\nSCORES_DOMAIN=scores.example.com\nCLOUDFLARE_ZONE_ID=${ACCOUNT}\n` } })
  assert.equal(await go('deploy'), 0)
  assert.equal(steps.at(-1), 'check https://scores.example.com, and not https://mine.me.workers.dev')
  assert.deepEqual([environments[0]!.TF_VAR_domain, environments[0]!.TF_VAR_zone_id, environments[0]!.TF_VAR_name], ['scores.example.com', ACCOUNT, 'mine'])
  api.state.subdomain = null
  steps.length = 0
  assert.equal(await go('check'), 0)
  assert.deepEqual(steps, ['check https://scores.example.com'])
})

test('settings of other programs don’t get in OpenTofu’s way', async (t) => {
  Object.assign(process.env, { CLOUDFLARE_EMAIL: 'x', CLOUDFLARE_API_KEY: 'x', TF_VAR_domain: 'x' })
  t.after(() => { for (const name of ['CLOUDFLARE_EMAIL', 'CLOUDFLARE_API_KEY', 'TF_VAR_domain']) delete process.env[name] })
  const { go, environments } = await world(t)
  await go('plan')
  const [env] = environments
  assert.deepEqual([env!.CLOUDFLARE_EMAIL, env!.CLOUDFLARE_API_KEY, env!.TF_VAR_domain], [undefined, undefined, undefined])
  assert.equal(env!.PATH, process.env.PATH)
})

test('mod works on the live scores, or on those of dev, and says which', async (t) => {
  const { go, text, said, api, steps } = await world(t)
  assert.equal(await go('mod', 'recent'), 1)
  assert.match(text(), /There is no live database yet, or its state file isn't here/)
  await go('deploy')
  api.db.exec("INSERT INTO people (id, handle, fold, owner_key, created_at) VALUES ('00000000000000aa', 'Ann', 'ann', 'k', 0)")
  said.length = steps.length = 0
  assert.equal(await go('mod', 'find', 'an'), 0)
  assert.match(text(), /^On the live scores:\n.*"name":"Ann"/)
  assert.equal(await go('mod', 'delete', '00000000000000aa'), 0)
  assert.equal(steps.length, 1)
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM people').get()!.n, 0)

  said.length = 0
  const asked = api.asked.length
  assert.equal(await go('mod', 'local', 'recent'), 0)
  assert.match(text(), /^On the scores of "npm run dev":\nNothing to show\./)
  assert.equal(api.asked.length, asked)
  said.length = 0
  assert.equal(await go('mod'), 1)
  assert.match(text(), /Which command\?[^]*delete <player id>[^]*npm run mod local recent/)
  // npm keeps --local for itself without a word, so the live scores would be used. It must not look as if it works.
  for (const words of [['recent', '--local'], ['--local', 'recent']]) {
    said.length = 0
    assert.equal(await go('mod', ...words), 1)
    assert.match(text(), /^For the scores of "npm run dev", put "local" first, as in: npm run mod local recent\n/)
  }
  assert.equal(api.asked.length, asked)
})

test('init says what to do next, and goes where it is told', async (t) => {
  const folder = await temporary(t)
  const elsewhere = join(await temporary(t), 'scores')
  const said: string[] = []
  const go = (...words: string[]) => run(words, { folder, print: (what) => { said.push(String(what)) } })
  assert.equal(await go('init'), 0)
  assert.match(said.join('\n'), /scores\/scores\.config\.js[^]*cd scores\n[^]*npm install\n[^]*npm run dev/)
  said.length = 0
  assert.equal(await go('init', `${elsewhere}/`), 0)
  assert.ok((await readFile(join(elsewhere, 'worker.js'), 'utf8')).length > 0)
  assert.match(said.join('\n'), new RegExp(`^Made in ${elsewhere}/:\n  ${elsewhere}/\\.env\\.example\n[^]*  cd ${elsewhere}\n`))
  await mkdir(join(folder, 'game'))
  await writeFile(join(folder, 'game/.gitignore'), 'node_modules/\n')
  said.length = 0
  assert.equal(await go('init', 'game'), 0)
  assert.match(said.join('\n'), /Your game\/\.gitignore stays, with the lines added that keep the token and the state file out of git\./)
  assert.doesNotMatch(said.join('\n'), /Left as they were/)
  said.length = 0
  assert.equal(await go('init', '.'), 0)
  assert.match(said.join('\n'), /Then:\n\n  npm install\n  npm run dev$/)
  said.length = 0
  assert.equal(await go('init'), 0)
  assert.match(said.join('\n'), /Everything was there already/)
})

test('wrong use is explained, and ends with 1', async (t) => {
  const { folder } = await project(t)
  const wrong: [string[], RegExp][] = [
    [[], /^Usage: npx @scorecade\/cloudflare <command>/],
    [['launch'], /^There is no command called "launch"\.\n\nUsage/],
    [['constructor'], /^There is no command called "constructor"/],
    [['deploy', 'now'], /^"now" means nothing to deploy\.\n\nUsage/],
    [['init', 'a', 'b'], /^"b" means nothing to init/],
    [['init', '--force'], /^"--force" means nothing to init/],
    [['dev', 'x'], /^"x" isn't a port\. It is a number from 1 to 65535, as in: npm run dev 8788\n/],
    [['dev', '70000'], /^"70000" isn't a port/],
    [['dev', '--port', '8788'], /^"--port" isn't a port/],
    [['dev', '8788', 'x'], /^"x" means nothing to dev/]
  ]
  for (const [words, says] of wrong) {
    const said: string[] = []
    assert.equal(await run(words, { folder, print: (what) => { said.push(String(what)) } }), 1, words.join(' '))
    assert.match(said.join('\n'), says)
  }
  const said: string[] = []
  assert.equal(await run(['--help'], { folder, print: (what) => { said.push(String(what)) } }), 0)
  assert.match(said[0]!, /^Usage/)
  assert.equal(await run(['plan'], { folder: await temporary(t), print: (what) => { said.push(String(what)) } }), 1)
  assert.match(said.at(-1)!, /^There is no scores\.config\.js here/)
})
