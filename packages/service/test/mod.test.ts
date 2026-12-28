import { test } from 'node:test'
import assert from 'node:assert/strict'
import { moderate } from '../src/mod.ts'
import { sqliteStore } from '../src/sqlite.ts'
import type { Store } from '../src/store.ts'
import { config, NOON, setup } from './helpers/service.ts'

const runOf = (n: number) => String(n).padStart(32, '0')

async function world() {
  const { db, call, name, play } = setup()
  const store = sqliteStore(db)
  const said: (string | Record<string, unknown>[])[] = []
  const asked: string[] = []
  let answer = true
  const mod = async (...words: string[]) => {
    said.length = asked.length = 0
    return moderate(words, {
      store, config, now: () => NOON, print: (what) => { said.push(what) },
      confirm: async (question) => { asked.push(question); return answer }
    })
  }
  const ann = (await name(1, 'Ann')).body.id as string
  const bob = (await name(2, 'Bob')).body.id as string
  await play(1, { points: 900_000 })
  await play(2, { points: 500 })
  const runs = await store.mod.runs({ flagged: false, limit: 30 })
  return {
    db, mod, said, asked, ann, bob, runs, play,
    decline: () => { answer = false },
    text: () => said.filter((what) => typeof what === 'string').join('\n'),
    table: () => said.find((what) => typeof what !== 'string') as Record<string, unknown>[],
    top: async () => (await store.top({ board: 'demo/points@1', period: 'all', limit: 10 })).map((row) => [row.name, row.value]),
    call
  }
}

test('top, recent, flagged and find show what is needed to act', async () => {
  const { mod, table, text, ann, bob, runs, db } = await world()
  const [second, first] = [runs[0]!, runs[1]!]
  assert.equal(await mod('top', 'demo', 'points'), 0)
  assert.deepEqual(table(), [
    { value: 900_000, name: 'Ann', time: '2026-12-23 12:01:00', flagged: false, player: ann, run: first.id },
    { value: 500, name: 'Bob', time: '2026-12-23 12:02:00', flagged: false, player: bob, run: second.id }
  ])
  assert.equal(await mod('top', 'demo', 'points', 'today'), 0)
  assert.equal(table().length, 2)
  assert.equal(await mod('recent'), 0)
  assert.deepEqual(table()[1], { time: '2026-12-23 12:01:00', game: 'demo', name: 'Ann', scores: '{"points":900000}', flagged: false, blocked: false, player: ann, run: first.id })
  assert.equal(await mod('flagged'), 0)
  assert.equal(text(), 'Nothing to show.')
  db.exec("UPDATE people SET flagged = 1 WHERE handle = 'Bob'")
  await mod('flagged')
  assert.deepEqual(table().map(({ name }) => name), ['Bob'])
  await mod('find', 'NN')
  assert.deepEqual(table(), [{ name: 'Ann', board: 'demo/points@1', value: 900_000, flagged: false, blocked: false, player: ann, run: first.id }])
})

test('a change shows what it will do, and only happens after a yes', async () => {
  const { mod, table, text, asked, runs, top, decline } = await world()
  const fake = runs[1]!.id
  decline()
  assert.equal(await mod('hide', fake), 0)
  assert.deepEqual(table().map(({ name, now, after }) => [name, now, after]), Array(3).fill(['Ann', 900_000, 'off the board']))
  assert.deepEqual([asked, text(), await top()], [['Change this?'], 'Nothing changed.', [['Ann', 900_000], ['Bob', 500]]])
})

test('hide, rename, block and unblock', async () => {
  const { mod, table, text, runs, top, ann, bob, play } = await world()
  await play(2, { points: 700_000 })
  await mod('recent')
  const second = table()[0]!.run as string
  assert.equal(await mod('hide', second), 0)
  assert.deepEqual(table().map(({ after }) => after), [500, 500, 500])
  assert.match(text(), /^Done\. Boards catch up within 15 seconds\.$/)
  assert.equal(await mod('hide', runs[1]!.id), 0)
  assert.deepEqual(await top(), [['Bob', 500]])

  assert.equal(await mod('rename', bob, 'Bob', 'the', 'Cat'), 0)
  assert.deepEqual(table(), [{ name: 'Bob', flagged: false, blocked: false, boards: 1, player: bob }])
  assert.deepEqual(await top(), [['Bob the Cat', 500]])
  assert.equal(await mod('block', bob), 0)
  assert.deepEqual(await top(), [])
  assert.equal(await mod('unblock', bob), 0)
  assert.deepEqual(await top(), [['Bob the Cat', 500]])
  assert.equal(await mod('block', ann), 0)
})

test('delete removes a player for good, and says so before it does', async () => {
  const { mod, table, text, asked, top, bob, decline, db } = await world()
  const question = 'Delete this player and everything stored about them? There is no way back.'
  assert.equal(await mod('delete', bob), 0)
  assert.deepEqual([table(), asked], [[{ name: 'Bob', flagged: false, blocked: false, boards: 1, player: bob }], [question]])
  assert.match(text(), /^Done\. Boards catch up within 15 seconds\.$/)
  assert.deepEqual(await top(), [['Ann', 900_000]])
  assert.equal(db.prepare('SELECT count(*) AS n FROM people').get()!.n, 1)
  assert.equal(await mod('delete', bob), 1)
  assert.equal(text(), 'Nothing matches that id.')
  decline()
  await mod('find', 'ann')
  await mod('delete', table()[0]!.player as string)
  assert.deepEqual([asked, text(), (await top()).length], [[question], 'Nothing changed.', 1])
})

test('anything that isn’t a command is refused before the store is asked', async () => {
  const store = new Proxy({} as Store, { get() { throw new Error('the store was asked') } })
  const hex = 'a'.repeat(16)
  const wrong: [string[], RegExp][] = [
    [[], /Which command\?/],
    [['drop'], /There is no command called "drop"/],
    [['constructor'], /There is no command called "constructor"/],
    [['top'], /Which board\? demo points, demo time/],
    [['top', 'demo', 'nope'], /Which board\?/],
    [['top', 'constructor', 'name'], /Which board\?/],
    [['top', 'demo', 'points', 'year'], /The period is today, week or all/],
    [['top', 'demo', 'points', 'all', 'x'], /Too many words after top/],
    [['recent', 'x'], /Too many words after recent/],
    [['find'], /1 to 16 letters/],
    [['find', "x' OR 1"], /1 to 16 letters/],
    [['find', 'x'.repeat(17)], /1 to 16 letters/],
    [['hide'], /A run id is 32/],
    [['hide', hex], /A run id is 32/],
    [['hide', 'A'.repeat(32)], /A run id is 32/],
    [['hide', runOf(1), runOf(2)], /Too many words after hide/],
    [['rename', hex], /That name would be refused/],
    [['rename', hex, 'shit'], /That name would be refused/],
    [['rename', hex, 'admin'], /That name would be refused/],
    [['rename', runOf(1), 'Ann'], /A player id is 16/],
    [['block', `${hex}\n`], /A player id is 16/],
    [['unblock', hex, 'x'], /Too many words after unblock/],
    [['delete'], /A player id is 16/],
    [['delete', hex, hex], /Too many words after delete/]
  ]
  for (const [words, message] of wrong) {
    const said: unknown[] = []
    const code = await moderate(words, { store, config, print: (what) => { said.push(what) }, confirm: async () => assert.fail('asked') })
    assert.equal(code, 1, words.join(' '))
    assert.match(String(said[0]), message)
    assert.match(String(said[0]), /top <game> <board>[^]*delete <player id>/, 'the list of commands')
  }
})

test('an id that matches nothing changes nothing', async () => {
  const { mod, text, asked } = await world()
  for (const words of [['hide', runOf(7)], ['block', 'a'.repeat(16)], ['rename', 'a'.repeat(16), 'Cat']]) {
    assert.equal(await mod(...words), 1)
    assert.deepEqual([text(), asked], ['Nothing matches that id.', []])
  }
})
