import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cleanName } from '../src/names.ts'
import type { ServiceConfig } from '../src/types.ts'

const list = (name: string): string[] => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'))
const allowed = async (name: unknown, more: Pick<ServiceConfig, 'reservedNames' | 'allowName'> = {}) => (await cleanName(name, more)) !== null
const passing = async (names: string[], wanted: boolean) => {
  const all = await Promise.all(names.map((name) => allowed(name)))
  return names.filter((_, index) => all[index] === wanted)
}

test('names', async () => {
  const fine = ['Robin', 'noodle_boss', 'Al', 'xX-Cat-Xx', 'player 123456', 'Scunthorpe', 'x'.repeat(16)]
  assert.deepEqual(await passing(fine, false), [])
  assert.deepEqual(await cleanName('  Tuna   Queen ', {}), { name: 'Tuna Queen', fold: 'tuna queen' })
  for (const name of ['', 'a', '1234', 'x'.repeat(17), 'cat1234567', '<b>hi</b>', 'a.com', 'Дилан', 'cat\u200bnip', 'tuna\nqueen', null, 7, {}, undefined])
    assert.equal(await allowed(name), false, String(name))
})

test('names that sound official are refused as whole names only', async () => {
  assert.deepEqual(await passing(['admin', 'Admin', 'ad min', 'MODERATOR', 'mod', '_mod_', 'Adm1n', 'The Admin', 'Th3 Admin', 'th3adm1n', 'administrator', 'owner', 'staff', 'Official'], true), [])
  assert.deepEqual(await passing(['modest', 'Admiral', 'Theodora', 'Downer', 'dills122'], false), [])
})

test('reservedNames adds to those, however they are written', async () => {
  const more = { reservedNames: ['Shwimp Dev', 'dills122'] }
  for (const name of ['shwimpdev', 'SHWIMP_DEV', 'The Shwimp Dev', 'Dills122', 'admin']) assert.equal(await allowed(name, more), false, name)
  for (const name of ['Shwimp', 'Shwimp Fan']) assert.equal(await allowed(name, more), true, name)
})

test('rude names are refused, however they are disguised', async () => {
  assert.deepEqual(await passing(list('refused-names'), true), [])
})

test('everyday names are not mistaken for rude ones', async () => {
  assert.deepEqual(await passing(list('allowed-names'), false), [])
})

test('allowName replaces the word filter, but not the other rules', async () => {
  const asked: string[] = []
  const more = { allowName: async (name: string) => { asked.push(name); return name !== 'Robin' } }
  assert.deepEqual([await allowed('shit', more), await allowed(' Robin ', more)], [true, false])
  assert.deepEqual([await allowed('admin', more), await allowed('<b>', more)], [false, false])
  assert.deepEqual(asked, ['shit', 'Robin'])
})
