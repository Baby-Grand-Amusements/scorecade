import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const template = fileURLToPath(new URL('../template', import.meta.url))
// npm leaves out files with these names when it packs, so they are called something else there.
const REAL_NAMES: Record<string, string> = { gitignore: '.gitignore', 'env.example': '.env.example' }

export const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version

// Without these, git would offer the token and the state file to the next commit. What is built comes
// after the first empty line, and is up to whoever has a .gitignore already.
function keepSecretsOut(file: string, ours: string) {
  const [secrets] = ours.split('\n\n') as [string]
  const theirs = readFileSync(file, 'utf8')
  const lines = theirs.split(/\r?\n/)
  if (secrets.split('\n').every((line) => line.startsWith('#') || lines.includes(line))) return false
  // At the end, because the last line that matches a file decides.
  appendFileSync(file, `${theirs === '' || theirs.endsWith('\n') ? '' : '\n'}\n${secrets}\n`)
  return true
}

/** Copies the project that a developer owns. It never replaces a file, and only ever adds to a .gitignore. */
export function init(folder: string): { made: string[]; kept: string[]; extended: boolean } {
  const made: string[] = []
  const kept: string[] = []
  let extended = false
  for (const entry of readdirSync(template, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const from = join(entry.parentPath, entry.name)
    const name = relative(template, join(entry.parentPath, REAL_NAMES[entry.name] ?? entry.name)).replaceAll('\\', '/')
    const text = readFileSync(from, 'utf8')
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    try {
      writeFileSync(join(folder, name), name === 'package.json' ? text.replace('"*"', `"^${version}"`) : text, { flag: 'wx' })
      made.push(name)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      kept.push(name)
      if (name === '.gitignore') extended = keepSecretsOut(join(folder, name), text)
    }
  }
  return { made, kept, extended }
}
