// For Node.js, Bun and Deno, each with the SQLite it comes with.
import { sqliteStore } from '../../dist/sqlite.js'
import { visit } from './visit.mjs'

const Database = 'Bun' in globalThis ? (await import('bun:sqlite')).Database : (await import('node:sqlite')).DatabaseSync
console.log(await visit(() => sqliteStore(new Database(':memory:'))))
