// Runs the store tests on the SQLite of whatever runs this file: Node.js, Bun or Deno.
import process from 'node:process'
import { type OpenDatabase, sqliteStore } from '../../src/sqlite.ts'
import { storeTests } from '../../src/testing.ts'

const bun = 'bun:sqlite' // not written in the import, because the other two can't load it
const Database: new (name: string) => OpenDatabase = 'Bun' in globalThis ? (await import(bun)).Database : (await import('node:sqlite')).DatabaseSync

let failed = 0
for (const { name, run } of storeTests)
  await run(sqliteStore(new Database(':memory:'))).catch((error) => {
    failed++
    console.error(`${name}\n${error}`)
  })
console.log(`${storeTests.length - failed} of ${storeTests.length} store tests pass`)
process.exitCode = failed ? 1 : 0
