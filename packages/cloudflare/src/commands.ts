import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { moderate } from '@scorecade/service/mod'
import { sqlStore } from '@scorecade/service/sql'
import { SQLITE } from '@scorecade/service/sqlite'
import { checkLive } from './check.ts'
import { check, deploy, liveTables, type Outside, plan } from './deploy.ts'
import { dev, openLocal } from './dev.ts'
import { init } from './init.ts'
import { openProject } from './project.ts'
import type { Tables } from './tables.ts'

const USAGE = `Usage: scorecade-cloudflare <command>

  init [folder]             make a project for your scores, in scores/ unless you name a folder
  dev [--port 8787]         run the service on this computer
  plan                      show what a deploy would change on Cloudflare
  deploy                    change it, and ask before each step
  check                     check the live service from the outside
  mod <command> [--local]   take down scores and names, or list the commands for it`

// Something typed that can't be done. The usage is shown with it.
class Misuse extends Error {}

type Print = (what: string | Record<string, unknown>[]) => void

const real: Omit<Outside, 'print'> = {
  // Resolves to no when there is nobody to answer.
  confirm: (question) => new Promise((resolve) => {
    const prompt = createInterface({ input: process.stdin, output: process.stdout })
    prompt.on('close', () => resolve(false))
    prompt.question(`${question} [y/N] `, (answer) => {
      resolve(/^y(es)?$/i.test(answer.trim()))
      prompt.close()
    })
  }),
  spawn(command, words, { folder, env, show }) {
    const { status, stdout, error } = spawnSync(command, words, { cwd: folder, env, encoding: 'utf8', stdio: show ? 'inherit' : ['ignore', 'pipe', 'ignore'] })
    return { status, stdout: stdout ?? '', missing: (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' }
  },
  check: checkLive
}

/** One command, as it was typed. Resolves to the exit code. */
export async function run(words: string[], options: Partial<Omit<Outside, 'print'>> & { folder?: string; print?: Print } = {}): Promise<number> {
  const { folder = process.cwd(), print = (what) => (typeof what === 'string' ? console.log(what) : console.table(what)), ...rest } = options
  const outside: Outside = { ...real, ...rest, print }
  const [name, ...given] = words
  const nothingAfter = (rest: string[]) => {
    if (rest[0] !== undefined) throw new Misuse(`"${rest[0]}" means nothing to ${name}.`)
  }
  const here = () => openProject(folder)
  const simple = (work: typeof deploy) => async () => { nothingAfter(given); await work(here(), outside); return 0 }

  const commands: Record<string, () => Promise<number>> = {
    async init() {
      const [to = 'scores', ...more] = given
      nothingAfter(to.startsWith('-') ? [to] : more)
      const { made, kept } = init(join(folder, to))
      if (made.length === 0) print(`Everything was there already, so nothing changed in ${to}/.`)
      else print(`Made in ${to}/:\n${made.sort().map((file) => `  ${to}/${file}`).join('\n')}${kept.length ? `\n\nLeft as they were: ${kept.sort().join(', ')}` : ''}`)
      print(`\nNext, say which games and sites it is for in ${to}/scores.config.js. Then:\n\n  cd ${to}\n  npm install\n  npm run dev`)
      return 0
    },
    async dev() {
      const [flag, value, ...more] = given
      if (flag !== undefined && flag !== '--port') nothingAfter(given)
      const port = flag === undefined ? 8787 : Number(value)
      if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Misuse('--port needs a number from 1 to 65535, as in: --port 8788')
      nothingAfter(more)
      await dev(here(), { port, print })
      // Miniflare stops everything it started when this program exits. By itself it would also call
      // Ctrl+C a failure, which npm then reports as an error.
      for (const signal of ['SIGINT', 'SIGTERM'] as const) process.prependOnceListener(signal, () => process.exit(0))
      return new Promise(() => {})
    },
    plan: simple(plan),
    deploy: simple(deploy),
    check: simple((project, outside) => check(project, outside)),
    async mod() {
      const typed = given.filter((word) => word !== '--local')
      const project = here()
      // Only opened once a command needs it, so that a wrong one doesn't.
      let local: Awaited<ReturnType<typeof openLocal>> | undefined
      let tables: Tables | undefined
      async function open() {
        if (typed.length < given.length) return (local = await openLocal(project)).tables
        return liveTables(project, outside)
      }
      const store = sqlStore({ dialect: SQLITE, batch: async (statements) => (tables ??= await open()).query(statements) })
      try {
        const code = await moderate(typed, { store, config: await project.config(), confirm: outside.confirm, print })
        if (typed.length === 0) print('\nThese work on the live scores. With --local they work on those of "npm run dev".')
        return code
      } finally {
        await local?.close()
      }
    }
  }

  try {
    if (name === '--help' || name === '-h' || name === 'help') {
      print(USAGE)
      return 0
    }
    if (name === undefined) throw new Misuse('')
    if (!Object.hasOwn(commands, name)) throw new Misuse(`There is no command called "${name}".`)
    return await commands[name]!()
  } catch (error) {
    if (error instanceof Misuse) print(`${error.message}\n\n${USAGE}`.trim())
    // Ours say what to do. Anything else is a fault in here, and then the details help.
    else print(error instanceof Error && error.constructor !== TypeError && error.constructor !== ReferenceError ? error.message : String((error as Error)?.stack ?? error))
    return 1
  }
}
