import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readConfig } from '../src/config.ts'

const GAMES = { 'my-game': { boards: { score: { name: 'High score' }, lap: { name: 'Lap', format: 'time' as const } } } }
const config = (more: object = {}) => ({ sites: ['https://me.github.io'], games: GAMES, ...more })
const says = (more: object, message: RegExp) =>
  assert.throws(() => readConfig(config(more)), (error: Error) => error instanceof TypeError && message.test(error.message) || assert.fail(error.message))

test('boards get the same defaults as in the game, and a key that carries the season', () => {
  const { games } = readConfig(config({
    games: { ...GAMES, other: { boards: { score: { name: 'Score', season: 3 } }, limits: { score: { max: 100, minSeconds: 2.5, maxPerSecond: 10 } } } }
  }))
  assert.deepEqual([...games.keys()], ['my-game', 'other'])
  const { score, lap } = Object.fromEntries(games.get('my-game')!)
  assert.deepEqual([score!.key, score!.min, score!.better, score!.limits], ['my-game/score@1', 1, 'high', {}])
  assert.deepEqual([lap!.key, lap!.better], ['my-game/lap@1', 'low'])
  assert.deepEqual([games.get('other')!.get('score')!.key, games.get('other')!.get('score')!.limits], ['other/score@3', { max: 100, minSeconds: 2.5, maxPerSecond: 10 }])
})

test('sites are the addresses that browsers send', () => {
  const { sites } = readConfig(config({ sites: ['https://me.github.io', 'http://localhost:5173'] }))
  assert.deepEqual([...sites], ['https://me.github.io', 'http://localhost:5173'])
  assert.deepEqual([...readConfig(config({ sites: [] })).sites], [])
  says({ sites: undefined }, /sites needs a list of the addresses your games are on, such as sites: \['https:\/\/me\.github\.io'\]/)
  says({ sites: 'https://me.github.io' }, /sites needs a list/)
  says({ sites: ['https://me.github.io/my-game/'] }, /"https:\/\/me\.github\.io\/my-game\/" has more than browsers send\. Use "https:\/\/me\.github\.io"/)
  says({ sites: ['https://me.github.io/'] }, /Use "https:\/\/me\.github\.io"/)
  says({ sites: ['me.github.io'] }, /"me\.github\.io" isn't a full address\. Use "https:\/\/me\.github\.io"/)
  says({ sites: ['https://*.github.io'] }, /"https:\/\/\*\.github\.io" can't have a \*\. List each address/)
  says({ sites: ['*'] }, /can't have a \*/)
  for (const site of ['null', 'file://', 'file:///Users/me/game.html']) says({ sites: [site] }, /pages opened from a file\. Use offlineCopies: true/)
  says({ sites: ['ftp://me.example'] }, /isn't a web address/)
  says({ sites: ['not an address'] }, /isn't a web address/)
  says({ sites: [7] }, /isn't a web address/)
})

test('mistakes in games and boards say where they are and what to change', () => {
  says({ games: undefined }, /games needs a list of games/)
  says({ games: {} }, /games needs a list of games/)
  says({ games: { 'My Game': GAMES['my-game'] } }, /the game "My Game" needs a simpler id/)
  says({ games: { 'my-game': {} } }, /the game "my-game" needs boards, the same list that the game uses/)
  says({ games: { 'my-game': { boards: { score: {} } } } }, /game "my-game": board "score" needs a name/)
  says({ games: { 'my-game': { boards: { score: { name: 'Score', max: 5 } } } } }, /game "my-game": max for "score" goes beside boards, as limits: \{ score: \{ max: 5 \} \}/)
  says({ games: { 'my-game': { ...GAMES['my-game'], limit: {} } } }, /the game "my-game" has no setting called "limit"\. Choose from: boards, limits/)
})

test('mistakes in limits say which board and what to change', () => {
  const limits = (limits: unknown) => ({ games: { 'my-game': { ...GAMES['my-game'], limits } } })
  says(limits({ scores: { max: 5 } }), /game "my-game" has no board called "scores"\. Choose from: score, lap/)
  says(limits({ score: 5 }), /limits for "score" need to be a list, such as \{ max: 100000 \}/)
  says(limits({ score: { most: 5 } }), /"score" has no limit called "most"\. Choose from: max, minSeconds, maxPerSecond/)
  says(limits({ score: { max: 1.5 } }), /max for "score" needs to be a whole number/)
  says(limits({ score: { max: 0 } }), /max for "score" is below the lowest score it takes, 1/)
  says(limits({ score: { minSeconds: '20' } }), /minSeconds for "score" needs to be a number above 0/)
  says(limits({ score: { maxPerSecond: 0 } }), /maxPerSecond for "score" needs to be a number above 0/)
})

test('other settings are checked too', () => {
  says({ site: [] }, /has no setting called "site"\. Choose from: sites, games, reservedNames, allowName, offlineCopies/)
  says({ reservedNames: 'admin' }, /reservedNames needs a list of names/)
  says({ allowName: true }, /allowName needs to be a function/)
  says({ offlineCopies: 'yes' }, /offlineCopies needs to be true or false/)
  for (const input of [undefined, null, [], 'config']) assert.throws(() => readConfig(input), /needs its settings/)
})
