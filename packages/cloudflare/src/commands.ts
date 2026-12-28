import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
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

const USAGE = `Usage: npx @scorecade/cloudflare <command>

  init [folder]             make a project for your scores, in scores/ unless you name a folder
  dev [port]                run the service on this computer, at port 8787 unless you name another
  plan                      show what a deploy would change on Cloudflare
  deploy                    change it, and ask before each step
  check                     check the live service from the outside
  mod <command>             take down scores and names, or list the commands for it
  mod local <command>       the same for the scores of "dev"`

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
      const [typed = 'scores', ...more] = given
      nothingAfter(typed.startsWith('-') ? [typed] : more)
      const to = typed.replace(/(?<=.)[/\\]+$/, '')
      const { made, kept, extended } = init(resolve(folder, to))
      const same = kept.filter((name) => !extended || name !== '.gitignore').sort()
      if (made.length === 0) print(`Everything was there already, so nothing changed in ${to}/.`)
      else print(`Made in ${to}/:\n${made.sort().map((file) => `  ${to}/${file}`).join('\n')}${same.length ? `\n\nLeft as they were: ${same.join(', ')}` : ''}`)
      if (extended) print(`\nYour ${to}/.gitignore stays, with the lines added that keep the token and the state file out of git.`)
      print(`\nNext, say which games and sites it is for in ${to}/scores.config.js. Then:\n\n${to === '.' ? '' : `  cd ${to}\n`}  npm install\n  npm run dev`)
      return 0
    },
    async dev() {
      const [typed = '8787', ...more] = given
      const port = Number(typed)
      if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Misuse(`"${typed}" isn't a port. It is a number from 1 to 65535, as in: npm run dev 8788`)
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
      // A word and not a flag, because npm keeps flags for itself without saying so.
      if (given.includes('--local')) throw new Misuse('For the scores of "npm run dev", put "local" first, as in: npm run mod local recent')
      const onThisComputer = given[0] === 'local'
      const typed = given.slice(onThisComputer ? 1 : 0)
      const project = here()
      // Only opened once a command needs it, so that a wrong one doesn't.
      let local: Awaited<ReturnType<typeof openLocal>> | undefined
      let tables: Tables | undefined
      async function open() {
        const tables = onThisComputer ? (local = await openLocal(project)).tables : liveTables(project, outside)
        print(`On the ${onThisComputer ? 'scores of "npm run dev"' : 'live scores'}:`)
        return tables
      }
      const store = sqlStore({ dialect: SQLITE, batch: async (statements) => (tables ??= await open()).query(statements) })
      try {
        const code = await moderate(typed, { store, config: await project.config(), confirm: outside.confirm, print })
        if (typed.length === 0) print('\nThese work on the live scores. For those of "npm run dev", put "local" first, as in: npm run mod local recent')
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
