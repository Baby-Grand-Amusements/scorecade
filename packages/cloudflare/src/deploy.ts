import type { ServiceConfig } from '@scorecade/service'
import { type Api, cloudflare } from './api.ts'
import type { Result, Target } from './check.ts'
import { type Project, type Settings, variables } from './project.ts'
import { makeTables, readTables } from './tables.ts'

/** What the commands use of the world around them, so that tests can stand in for it. */
export interface Outside {
  print(text: string): void
  confirm(question: string): Promise<boolean>
  /** Runs a program. `show` gives it the terminal, and otherwise its output comes back. */
  spawn(command: string, words: string[], options: { folder: string; env: NodeJS.ProcessEnv; show: boolean }): { status: number | null; stdout: string; missing: boolean }
  check(target: Target): Promise<Result[]>
  /** Cloudflare's API, for tests. */
  address?: string
}

const WORKER = 'cloudflare_workers_script.scores'
const DATABASE = 'cloudflare_d1_database.scores'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

// The token reaches OpenTofu through its environment. Other programs could read a command line.
function openTofu({ folder }: Project, settings: Settings, { spawn }: Outside) {
  // Another account's key, or a value left over from another project, would get in the way.
  const others = Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|TF_VAR_)/.test(name))
  const env = { ...Object.fromEntries(others), CLOUDFLARE_API_TOKEN: settings.token, ...variables(settings) }
  const start = (show: boolean, words: string[]) => {
    const done = spawn('tofu', ['-chdir=infra', ...words], { folder, env, show })
    if (done.missing) throw new Error("OpenTofu isn't installed, or this terminal can't find it. Get it from https://opentofu.org/docs/intro/install")
    return done
  }
  return {
    run(...words: string[]) {
      if (start(true, words).status !== 0) throw new Error('OpenTofu stopped, so nothing after it was done. Run this again to go on from there.')
    },
    read(...words: string[]) {
      const { status, stdout } = start(false, words)
      return status === 0 ? stdout.trim() : ''
    }
  }
}
type Tofu = ReturnType<typeof openTofu>

const databaseId = (tofu: Tofu) => {
  const id = tofu.read('output', '-raw', 'database_id')
  return UUID.test(id) ? id : null
}

const apiFor = (settings: Settings, { address }: Outside) => cloudflare({ ...settings, address })

/** The live scores, for the moderation commands. */
export function liveTables(project: Project, outside: Outside) {
  const settings = project.settings()
  const id = databaseId(openTofu(project, settings, outside))
  if (!id) throw new Error("There is no live database yet, or its state file isn't here: infra/terraform.tfstate. \"npm run deploy\" makes the first.")
  return apiFor(settings, outside).tables(id)
}

// Where the service is, and the free address that must be off when it has one of its own.
async function addressOf({ name, domain }: Settings, api: Api) {
  const subdomain = await api.subdomain()
  const free = subdomain ? `https://${name}.${subdomain}.workers.dev` : undefined
  if (domain) return { url: `https://${domain}`, off: free }
  if (!free)
    throw new Error('Your Cloudflare account has no workers.dev name yet, so there would be no address. Open Workers & Pages in the dashboard once, which gives it one, and run this again. For an address of your own instead, fill in SCORES_DOMAIN in .env.')
  return { url: free }
}

// Everything that can be known to go wrong is looked at before anything changes.
async function prepare(project: Project, outside: Outside) {
  const settings = project.settings()
  const config = await project.config()
  if (config.sites.length === 0 && !config.offlineCopies) throw new Error('sites in scores.config.js is empty, so no game could use the service. Add the address that your game is on.')
  const tofu = openTofu(project, settings, outside)
  tofu.read('version')
  const api = apiFor(settings, outside)
  const address = await addressOf(settings, api)
  await project.bundle() // OpenTofu needs it for a plan as well
  tofu.run('init')
  const known = tofu.read('state', 'list').split('\n')
  // Cloudflare would replace it without a word.
  if (!known.includes(WORKER) && (await api.workers()).includes(settings.name)) {
    const id = databaseId(tofu)
    if (id && (await api.databaseOf(settings.name)) === id) outside.print('The Worker is there already, joined to this database, so an earlier deploy was cut off. This one goes on with it.')
    else {
      const what = `Your Cloudflare account already has a Worker called "${settings.name}" that isn't in this project's state file, and a deploy would replace it.`
      // The database can't be renamed once it is there, so then another name is no way out.
      throw new Error(id
        ? `${what} If you don't need that one, delete it in the dashboard and run this again.`
        : `${what} Choose another SCORES_NAME in .env. If it is this service after all, put its infra/terraform.tfstate back first.`)
    }
  }
  return { config, tofu, api, address, known }
}

export async function plan(project: Project, outside: Outside): Promise<void> {
  const { tofu } = await prepare(project, outside)
  tofu.run('plan')
}

// A time can't be longer than its run, so where longer is better there is nothing to add.
function unlimited({ games }: ServiceConfig) {
  return Object.entries(games).flatMap(([game, { boards, limits }]) => Object.entries(boards).flatMap(([name, { format, better = format === 'time' ? 'low' : 'high' }]) => {
    const needs = better === 'low' ? 'minSeconds' : format === 'time' ? null : 'max'
    return needs && limits?.[name]?.[needs] === undefined ? `${game}/${name} (${needs})` : []
  }))
}

/** From wherever the last one stopped to a live service. Each change is shown, and needs a yes. */
export async function deploy(project: Project, outside: Outside): Promise<void> {
  const { print, confirm } = outside
  const { config, tofu, api, address, known } = await prepare(project, outside)
  const open = unlimited(config)
  if (open.length > 0) print(`No limit keeps made-up scores off these boards yet: ${open.join(', ')}. You can add one to limits in scores.config.js at any time.`)
  // The tables have to be there before the Worker is, and the database before the tables.
  if (!known.includes(DATABASE)) {
    print('\nFirst only the database, then its tables, then everything else. OpenTofu warns that this is a part of it, which is meant to be.\n')
    tofu.run('apply', `-target=${DATABASE}`)
  }
  const id = databaseId(tofu)
  if (!id) throw new Error('OpenTofu made the database but doesn\'t say its id. Is "database_id" still in infra/outputs.tf?')
  const tables = api.tables(id)
  const { missing, later } = await readTables(tables)
  if (later.length > 0) print(`The tables have a change from a later version, ${later.join(', ')}. This version works with it.`)
  if (missing.length > 0) {
    const many = missing.length === 1 ? 'a change' : `${missing.length} changes`
    if (!(await confirm(`The database needs ${many} to its tables: ${missing.join(', ')}. Make ${missing.length === 1 ? 'it' : 'them'}?`)))
      throw new Error('Stopped before the tables. Run this again to go on from there.')
    await makeTables(tables)
    print('The tables are ready.')
  }
  tofu.run('apply')
  print('\nBack up infra/terraform.tfstate somewhere private, such as in a password manager. It holds a secret, and without it nothing here can be changed. Do commit infra/.terraform.lock.hcl.')
  await check(project, outside, { ...address, config, patience: 180_000 })
  print(`\nIn your game:  url: '${address.url}'`)
}

export async function check(project: Project, outside: Outside, target?: Target): Promise<void> {
  const { print } = outside
  if (!target) {
    const settings = project.settings()
    target = { config: await project.config(), ...(await addressOf(settings, apiFor(settings, outside))), patience: 15_000 }
  }
  print(`\nChecking ${target.url}. A new address can take a few minutes.`)
  const results = await outside.check(target)
  for (const { name, ok, detail } of results) print(`${ok ? '✔' : '✖'} ${name}${detail && ` (${detail})`}`)
  if (results.some(({ ok }) => !ok)) throw new Error('Not every check passed, so don\'t connect a game yet.')
  print('All is well. Your own connection is slowed down for a minute after this.')
}
