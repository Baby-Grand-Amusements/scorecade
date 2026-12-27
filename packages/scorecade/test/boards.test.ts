import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readBoards } from '../src/boards.ts'
import { fill, readText } from '../src/text.ts'

test('a board only needs a name', () => {
  assert.deepEqual({ ...readBoards({ score: { name: 'High score' } }) }, {
    score: { id: 'score', name: 'High score', format: 'points', better: 'high', min: 1, season: 1 }
  })
})

test('the defaults fit each format', () => {
  const boards = readBoards({
    time: { name: 'Fastest', format: 'time' },
    cash: { name: 'Tips', format: 'cash' },
    count: { name: 'Rounds', format: 'count', unit: 'rounds' },
    stage: { name: 'Furthest', format: 'stage', labels: ['Dusk', 'Mire'] },
    golf: { name: 'Fewest shots', better: 'low', min: 3, season: 2 }
  })
  const short = Object.values(boards).map(({ id, better, min, season }) => [id, better, min, season])
  assert.deepEqual(short, [['time', 'low', 1, 1], ['cash', 'high', null, 1], ['count', 'high', 1, 1], ['stage', 'high', 0, 1], ['golf', 'low', 3, 2]])
})

test('each mistake in a board says which board it is and what to do', () => {
  const wrong: [unknown, RegExp][] = [
    [undefined, /boards.*score: \{ name: 'High score' \}/s],
    [{}, /boards/],
    [[{ name: 'x' }], /boards/],
    [{ 'High Score': { name: 'x' } }, /"High Score".*lowercase letters, numbers and dashes/],
    [{ score: 'High score' }, /"score".*name/],
    [{ score: {} }, /"score".*name/],
    [{ score: { name: '  ' } }, /"score".*name/],
    [{ score: { name: 'x', format: 'money' } }, /"score".*"money".*points, time, cash, count or stage/],
    [{ score: { name: 'x', better: 'up' } }, /"score".*better.*'high' or 'low'/],
    [{ score: { name: 'x', min: 1.5 } }, /"score".*min.*whole number/],
    [{ score: { name: 'x', season: 0 } }, /"score".*season/],
    [{ score: { name: 'x', format: 'stage' } }, /"score".*labels/],
    [{ score: { name: 'x', max: 100 } }, /"score".*max.*service/],
    [{ score: { name: 'x', minSeconds: 10 } }, /"score".*minSeconds.*service/],
    [{ score: { name: 'x', colour: 'red' } }, /"score".*colour/]
  ]
  for (const [boards, message] of wrong)
    assert.throws(() => readBoards(boards), (error) => error instanceof TypeError && message.test(error.message) && error.message.startsWith('Scorecade: '), String(message))
})

test('a board called constructor is only a board', () => {
  assert.equal(readBoards({ constructor: { name: 'Buildings' } }).constructor?.name, 'Buildings')
  assert.equal(readBoards({ score: { name: 'x' } })['constructor'], undefined)
})

test('any wording can be changed, and the rest stays', () => {
  const text = readText({ empty: 'Noch keine Punkte' })
  assert.equal(text.empty, 'Noch keine Punkte')
  assert.equal(text.today, 'Today')
  assert.throws(() => readText({ emty: 'x' }), /"emty"/)
  assert.throws(() => readText({ empty: 5 }), /"empty"/)
})

test('gaps in the wording are filled in, and unknown ones are left alone', () => {
  assert.equal(fill('You’re #{rank} today, {name}. {rank}! {huh}', { rank: '4', name: '$& Ann' }), 'You’re #4 today, $& Ann. 4! {huh}')
})
