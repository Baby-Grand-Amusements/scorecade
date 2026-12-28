import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LIMITS } from '@scorecade/service'
import { variables } from '../src/project.ts'
import { RUNTIME_DATE } from '../src/runtime.ts'
import { LIMITERS } from '../src/worker.ts'
import { ACCOUNT, TOKEN } from './helpers/api.ts'

// OpenTofu isn't run here. This checks what the other parts of the package take for granted.
const read = (name: string) => readFileSync(new URL(`../template/infra/${name}.tf`, import.meta.url), 'utf8')
const [main, given, outputs] = [read('main'), read('variables'), read('outputs')]
const block = (start: string) => {
  const from = main.indexOf(start)
  assert.ok(from >= 0, start)
  return main.slice(from, main.indexOf('\n}\n', from) + 3)
}

test('the resources keep the names that a live service already has', () => {
  assert.deepEqual([...main.matchAll(/^resource "(\w+)" "(\w+)" \{$/gm)].map(([, type, name]) => `${type}.${name}`), [
    'cloudflare_d1_database.scores', 'random_password.signing', 'cloudflare_workers_script.scores', 'cloudflare_workers_script_subdomain.scores',
    'cloudflare_workers_custom_domain.scores', 'cloudflare_workers_cron_trigger.scores'
  ])
})

test('the scores and the secret can’t be deleted by accident, and requests aren’t logged', () => {
  for (const start of ['resource "cloudflare_d1_database"', 'resource "random_password"']) assert.match(block(start), /lifecycle \{ prevent_destroy = true \}/)
  assert.match(block('resource "cloudflare_workers_script" '), /observability = \{ enabled = false \}/)
})

test('the Worker gets what it needs, with the service’s own limits', () => {
  const worker = block('resource "cloudflare_workers_script" ')
  const names = [...worker.matchAll(/^ {6}name += "(\w+)"$/gm)].map(([, name]) => name)
  assert.deepEqual(names, ['DB', 'SIGNING_SECRET', ...Object.values(LIMITERS)])
  const limits = [...worker.matchAll(/name += "(\w+)"\n +type += "ratelimit"\n +namespace_id += "(\d+)"\n +simple += \{ limit = (\d+), period = (\d+) \}/g)]
  assert.deepEqual(Object.fromEntries(limits.map(([, name, , limit, period]) => [name, { limit: Number(limit), seconds: Number(period) }])),
    Object.fromEntries(Object.entries(LIMITS).map(([name, limit]) => [LIMITERS[name as keyof typeof LIMITERS], limit])))
  assert.equal(new Set(limits.map(([, , namespace]) => namespace)).size, 4)
  assert.ok(worker.includes(`compatibility_date = "${RUNTIME_DATE}"`))
  assert.equal(worker.match(/\$\{path\.module\}\/\.\.\/dist\/worker\.js/g)?.length, 2)
})

test('every variable is declared, used and passed on, and nothing else', () => {
  const declared = [...given.matchAll(/^variable "(\w+)" \{$/gm)].map(([, name]) => name!).sort()
  const used = [...new Set([...main.matchAll(/var\.(\w+)/g)].map(([, name]) => name!))].sort()
  assert.deepEqual(used, declared)
  const settings = { token: TOKEN, accountId: ACCOUNT, name: 'scorecade', domain: 'scores.example.com', zoneId: ACCOUNT }
  assert.deepEqual(Object.keys(variables(settings)).sort(), declared.map((name) => `TF_VAR_${name}`))
  assert.deepEqual(variables({ ...settings, domain: null, zoneId: null }), { TF_VAR_account_id: ACCOUNT, TF_VAR_name: 'scorecade' })
  for (const name of ['domain', 'zone_id']) assert.match(given, new RegExp(`variable "${name}" \\{[^}]*default += null`))
  assert.match(outputs, /^output "database_id" \{\n {2}value = cloudflare_d1_database\.scores\.id\n\}$/m)
})

test('brackets are balanced, and lines are laid out as OpenTofu would', () => {
  for (const text of [main, given, outputs]) {
    const code = text.replace(/#.*$/gm, '').replace(/"(\\.|[^"\\])*"/g, '""')
    for (const [open, close] of ['{}', '[]', '()']) assert.equal(code.split(open!).length, code.split(close!).length, `${open}${close}`)
    assert.doesNotMatch(text, /\t| +$|\n\n\n/m)
    assert.ok(text.endsWith('}\n'))
  }
})
