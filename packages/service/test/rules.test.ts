import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readConfig } from '../src/config.ts'
import { checkScore } from '../src/rules.ts'
import type { Limits } from '../src/types.ts'

const board = (options: object, limits?: Limits) =>
  readConfig({ sites: [], games: { game: { boards: { it: { name: 'It', ...options } }, ...(limits && { limits: { it: limits } }) } } }).games.get('game')!.get('it')!

test('score checks', () => {
  const cart = board({ min: 50 }, { max: 200_000, minSeconds: 40 })
  assert.equal(checkScore(cart, 18_450, 40_000), true)
  assert.equal(checkScore(cart, 18_450, 35_000), true) // five seconds of slack
  assert.equal(checkScore(cart, 18_450, 34_999), false)
  assert.equal(checkScore(cart, 200_000, 60_000), true)
  assert.equal(checkScore(cart, 200_001, 60_000), false)
  assert.equal(checkScore(cart, 49, 60_000), false)
  for (const value of [1.5, '18450', NaN, Infinity, null, undefined, {}]) assert.equal(checkScore(cart, value, 60_000), false, String(value))
  const endless = board({}, { maxPerSecond: 100 })
  assert.equal(checkScore(endless, 1_500, 10_000), true) // 100 a second for 10 + 5 seconds
  assert.equal(checkScore(endless, 1_501, 10_000), false)
})

test('a time can’t be longer than the time that passed', () => {
  const ride = board({ format: 'time', min: 5_000 })
  assert.equal(checkScore(ride, 90_000, 85_000), true)
  assert.equal(checkScore(ride, 90_001, 85_000), false)
  assert.equal(checkScore(ride, 86_000_000, 86_000_000), true) // just under a day, when its ticket ends
})

test('without limits, only whole numbers and the lowest score count', () => {
  assert.equal(checkScore(board({}), 9e15, 0), true)
  assert.equal(checkScore(board({}), 0, 0), false)
  assert.equal(checkScore(board({ format: 'stage', labels: ['Forest'] }), 0, 0), true)
  assert.equal(checkScore(board({ format: 'cash' }), -845, 0), true) // cash has no lowest
  assert.equal(checkScore(board({ format: 'cash' }, { max: 5_000 }), 5_001, 0), false)
})
