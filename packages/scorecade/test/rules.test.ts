import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatScore } from '../src/format.ts'
import { foldName, tagOf, tidyName } from '../src/names.ts'
import { periodKeys, sortValue } from '../src/rules.ts'
import type { Board } from '../src/types.ts'

const board = (more: Partial<Board> = {}): Board => ({ id: 'score', name: 'Score', format: 'points', better: 'high', min: 1, season: 1, ...more })

test('days and weeks follow UTC for a service', () => {
  assert.deepEqual(periodKeys(Date.UTC(2026, 11, 27, 23, 59), false), { today: 'd:2026-12-27', week: 'w:2026-12-21', all: 'all' })
  assert.deepEqual(periodKeys(Date.UTC(2026, 11, 28), false), { today: 'd:2026-12-28', week: 'w:2026-12-28', all: 'all' })
})

test('days and weeks follow the device’s own midnight for browser storage', () => {
  const before = process.env.TZ
  try {
    process.env.TZ = 'America/New_York'
    const at = (...parts: [number, number, number, number?, number?]) => periodKeys(new Date(...parts).getTime(), true)
    assert.equal(at(2026, 11, 27, 23, 59).today, 'd:2026-12-27')
    assert.equal(at(2026, 11, 28, 0, 0).today, 'd:2026-12-28')
    assert.equal(at(2026, 11, 27, 23, 59).week, 'w:2026-12-21')
    assert.equal(at(2026, 11, 28, 0, 0).week, 'w:2026-12-28')
    // The clocks go forward on Sunday 8 March 2026, so that week is an hour short.
    assert.equal(at(2026, 2, 8, 0, 30).week, 'w:2026-03-02')
    assert.equal(at(2026, 2, 8, 23, 30).week, 'w:2026-03-02')
    assert.equal(at(2026, 2, 9, 0, 0).week, 'w:2026-03-09')
    assert.equal(at(2027, 0, 1, 12).week, 'w:2026-12-28')
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('a lower sort value is always better', () => {
  assert.ok(sortValue(board(), 20) < sortValue(board(), 10))
  assert.ok(sortValue(board({ better: 'low' }), 10) < sortValue(board({ better: 'low' }), 20))
})

test('each format reads the way players expect', () => {
  assert.equal(formatScore(board(), 24150), '24,150')
  assert.equal(formatScore(board({ format: 'time' }), 93_499), '1:33.49') // cut off, never rounded up
  assert.equal(formatScore(board({ format: 'time' }), 5_000), '0:05.00')
  assert.equal(formatScore(board({ format: 'cash' }), 1250), '$1,250')
  assert.equal(formatScore(board({ format: 'cash' }), -850), '−$850')
  assert.equal(formatScore(board({ format: 'count', unit: 'cleared' }), 12), '12 cleared')
  assert.equal(formatScore(board({ format: 'count' }), 12), '12')
  assert.equal(formatScore(board({ format: 'stage', labels: ['Dusk', 'Mire'] }), 1), 'Mire')
  assert.equal(formatScore(board({ format: 'stage', labels: ['Dusk', 'Mire'] }), 7), '7')
})

test('names are 2 to 16 plain characters, with a letter and at most six numbers', () => {
  assert.equal(tidyName('  noodle   boss '), 'noodle boss')
  for (const name of ['ab', 'A-1', 'cat_123456', 'x'.repeat(16)]) assert.equal(tidyName(name), name)
  for (const name of ['a', 'x'.repeat(17), '12345', 'cat1234567', 'Zoë', '<b>hi</b>', 'a\nb', '', null, 42]) assert.equal(tidyName(name), null)
})

test('two spellings of one name fold together, and tags come from the id', () => {
  assert.equal(foldName(' Noodle  Boss'), foldName('noodle boss'))
  assert.equal(tagOf('0123456789abc4f2'), '4F2')
})
