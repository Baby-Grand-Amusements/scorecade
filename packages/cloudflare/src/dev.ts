import { statSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { Miniflare } from 'miniflare'
import type { Project } from './project.ts'
import { bindings, localTables, tryWorker, workerOptions } from './runtime.ts'
import { makeTables } from './tables.ts'

// Only this computer can reach the service, and its scores are for trying things out.
const SECRET = 'only for this computer, so no secret at all'
const LOOK_EVERY = 250

const env = bindings({ secret: SECRET, dev: true })
const options = ({ folder }: Project, script: string, port?: number) => workerOptions({ script, port, folder: join(folder, '.local'), env })

// Browsers look for "localhost" at both addresses, so another program at the second would answer instead.
const isFree = async (port: number) => {
  const taken = (host: string) => new Promise<boolean>((resolve) => {
    const probe = createServer().once('error', (error: NodeJS.ErrnoException) => resolve(error.code === 'EADDRINUSE' || error.code === 'EACCES'))
      .listen(port, host, () => probe.close(() => resolve(false)))
  })
  return !(await taken('127.0.0.1')) && !(await taken('::1'))
}
const changedAt = (file: string) => statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0

/** The database that `dev` uses, for the moderation commands. */
export async function openLocal(project: Project) {
  const runtime = new Miniflare(options(project, 'export default {}'))
  const tables = localTables(await runtime.getD1Database('DB'))
  await makeTables(tables)
  return { tables, close: () => runtime.dispose() }
}

/** Runs the service on this computer, and starts it again whenever one of its files changes. */
export async function dev(project: Project, { port, print }: { port: number; print(text: string): void }) {
  // The settings are read first, because Node.js can say best what is wrong with them.
  const make = async () => { await project.config(); return project.bundle() }
  const first = await make()
  await tryWorker(first.code, env)
  if (!(await isFree(port))) throw new Error(`Port ${port} is in use already. Choose another, such as: npm run dev ${port < 65_535 ? port + 1 : port - 1}`)
  const runtime = new Miniflare(options(project, first.code, port))
  await runtime.ready
  await makeTables(localTables(await runtime.getD1Database('DB')))
  const url = `http://localhost:${port}`
  print(`Your service runs at ${url}, for games on this computer. Ctrl+C stops it.\n\n  In your game:  url: '${url}'\n\nIts scores are in .local. Delete that folder to start afresh.`)

  let files = new Map(first.files.map((file) => [file, changedAt(file)]))
  let wrong = ''
  async function look() {
    if ([...files].every(([file, at]) => changedAt(file) === at)) return
    const before = new Map([...files.keys()].map((file) => [file, changedAt(file)]))
    try {
      // While this fails, the files count as changed and it goes on trying, because the fix may be a file
      // that isn't there yet. After that, only a change to one of them can help.
      const { code, files: used } = await make()
      files = new Map(used.map((file) => [file, before.get(file) ?? changedAt(file)]))
      await tryWorker(code, env) // the running one would be gone before this one fails
      await runtime.setOptions(options(project, code, port))
      wrong = ''
      print('Your settings changed, and count from now on.')
    } catch (error) {
      const { message } = error as Error
      if (message !== wrong) print(`${message}\nThe last settings that worked are still in use.`)
      wrong = message
    }
  }

  let stopped = false
  let looking = Promise.resolve()
  const timer = setInterval(() => {
    looking = looking.then(() => (stopped ? undefined : look()))
  }, LOOK_EVERY)
  return {
    url,
    async stop() {
      if (stopped) return
      stopped = true
      clearInterval(timer)
      await looking
      await runtime.dispose()
    }
  }
}
