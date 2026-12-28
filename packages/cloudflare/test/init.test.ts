import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { init } from '../src/init.ts'
import { temporary } from './helpers/project.ts'

const FILES = ['.env.example', '.gitignore', 'README.md', 'infra/main.tf', 'infra/outputs.tf', 'infra/variables.tf', 'package.json', 'scores.config.js', 'worker.js']

test('init makes a small project that depends on this version', async (t) => {
  const folder = join(await temporary(t), 'games/scores')
  const { made, kept } = init(folder)
  assert.deepEqual([made.sort(), kept], [FILES, []])
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const { dependencies, scripts, private: hidden } = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
  assert.deepEqual([dependencies, hidden], [{ '@scorecade/cloudflare': `^${version}` }, true])
  assert.deepEqual(Object.keys(scripts), ['dev', 'plan', 'deploy', 'check', 'mod'])
})

test('init never replaces a file, and fills in what is missing', async (t) => {
  const folder = await temporary(t)
  await mkdir(join(folder, 'infra'))
  const mine = ['scores.config.js', 'infra/main.tf', 'package.json', '.gitignore']
  for (const name of mine) await writeFile(join(folder, name), 'mine')
  const { made, kept } = init(folder)
  assert.deepEqual([made.sort(), kept.sort()], [FILES.filter((name) => !mine.includes(name)), [...mine].sort()])
  for (const name of mine) assert.equal(await readFile(join(folder, name), 'utf8'), 'mine')
  assert.deepEqual(init(folder).made, [])
})

test('git ignores the token, the state and what is built, from the start', async (t) => {
  const repository = await temporary(t)
  const git = (...words: string[]) => execFileSync('git', words, { cwd: repository, encoding: 'utf8' })
  git('init', '--quiet')
  init(join(repository, 'scores'))
  await mkdir(join(repository, 'scores/infra/.terraform'))
  for (const name of ['dist', '.local', 'node_modules']) await mkdir(join(repository, 'scores', name))
  for (const name of [
    '.env', '.env.live', 'infra/terraform.tfstate', 'infra/terraform.tfstate.backup', 'infra/.terraform.tfstate.lock.info', 'infra/mine.auto.tfvars',
    'infra/now.tfplan', 'infra/.terraform/x', 'dist/worker.js', '.local/x', 'node_modules/x', 'infra/.terraform.lock.hcl'
  ]) await writeFile(join(repository, 'scores', name), 'x')
  const seen = git('status', '--porcelain', '--untracked-files=all').trim().split('\n').map((line) => line.replace('?? scores/', ''))
  assert.deepEqual(seen.sort(), [...FILES, 'infra/.terraform.lock.hcl'].sort())
})
