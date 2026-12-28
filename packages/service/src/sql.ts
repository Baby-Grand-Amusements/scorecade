import type { ModChange, Store } from './store.ts'
import type { Period, Ranks } from './types.ts'

export interface SqlStatement {
  /** Its values are `?1`, `?2` and so on, and one may appear more than once. */
  sql: string
  values: (string | number | null)[]
}

/**
 * A database that speaks SQL. This is all an adapter has to supply: `sqlStore` does the rest. The tables
 * are in `MIGRATIONS` of `@scorecade/service/sqlite`.
 */
export interface SqlDatabase {
  /** Runs these in order, all of them or none, and resolves to the rows of each. Rejects if one fails. */
  batch(statements: SqlStatement[]): Promise<Record<string, unknown>[][]>
  dialect: Dialect
}

/** The few things that databases write differently. Each gives a piece of SQL made from others. */
export interface Dialect {
  /** A JSON object, from pairs of a name and its value. */
  object(pairs: [name: string, value: string][]): string
  /** A condition as a JSON true or false. */
  truth(condition: string): string
  /** A JSON list with one more object at the end. At most `keep` stay, so the first one may go. */
  append(list: string, object: string, keep: number): string
}

const PERIODS: Period[] = ['today', 'week', 'all']

// Some databases bill by the row, so nothing here reads more of them than this.
const MOST_AHEAD = 1000
const SAME_NAME = 200
const MOST_FOUND = 50

interface Person { id: string; handle: string; fold: string; owner_key: string }
interface Best { value: number; sort: number; at: number; run: string }

/** The base of every store that uses SQL: each action, written once, for whatever database it is given. */
export function sqlStore(database: SqlDatabase): Store {
  const { dialect } = database
  const batch: SqlDatabase['batch'] = (statements) => database.batch(statements)
  const sql = (text: string, ...values: SqlStatement['values']): SqlStatement => ({ sql: text, values })
  const read = async <Row>(text: string, ...values: SqlStatement['values']) => (await batch([sql(text, ...values)]))[0] as Row[]

  // A player's rank: one more than the visible rows that beat theirs.
  const rank = (board: string, period: string, person: string) => `(1 + (SELECT count(*) FROM (
    SELECT 1 FROM bests b
    WHERE b.board_key = ${board} AND b.period = ${period} AND b.hidden = 0 AND b.blocked = 0 AND b.person_id <> ${person}
      AND (b.sort_value, b.achieved_at, b.person_id) < (
        SELECT sort_value, achieved_at, person_id FROM bests
        WHERE board_key = ${board} AND period = ${period} AND person_id = ${person})
    LIMIT ${MOST_AHEAD}) ahead))`

  const personOf = async (keyHash: string) =>
    (await read<Person>('SELECT p.id, p.handle, p.fold, p.owner_key FROM browsers w JOIN people p ON p.id = w.person_id WHERE w.key_hash = ?1', keyHash))[0]

  const boardsOf = (person: string) => sql("SELECT board_key FROM bests WHERE person_id = ?1 AND period = 'all'", person)
  const keys = (rows: Record<string, unknown>[] | undefined) => (rows ?? []).map((row) => row.board_key as string)

  const seen = (conn: string, person: string, now: number) =>
    sql(`INSERT INTO connections (conn, person_id, seen_at) VALUES (?1, ?2, ?3)
      ON CONFLICT (conn, person_id) DO UPDATE SET seen_at = excluded.seen_at`, conn, person, now)

  const setName: Store['setName'] = async (request) => {
    const { keyHash, name, fold, conn, now, newId, rejoinSince, flag } = request
    const add = sql(
      `INSERT INTO people (id, handle, fold, owner_key, conn, created_at, flagged) VALUES (?1, ?2, ?3, ?4, ?5, ?6,
        CASE WHEN (SELECT count(*) FROM (SELECT 1 FROM people WHERE conn = ?5 AND created_at >= ?7 LIMIT ?8) made) >= ?8 THEN 1 ELSE 0 END)`,
      newId, name, fold, keyHash, conn, now, flag.since, flag.from
    )
    const current = await personOf(keyHash)
    if (current) {
      if (current.owner_key === keyHash) {
        const [boards] = await batch([boardsOf(current.id), sql('UPDATE people SET handle = ?1, fold = ?2 WHERE id = ?3', name, fold, current.id), seen(conn, current.id, now)])
        return { id: current.id, name, joined: false, boards: keys(boards) }
      }
      if (current.fold === fold) return { id: current.id, name: current.handle, joined: true, boards: [] }
      await batch([add, sql('UPDATE browsers SET person_id = ?1 WHERE key_hash = ?2', newId, keyHash), seen(conn, newId, now)])
      return { id: newId, name, joined: false, boards: [] }
    }

    // Someone who cleared their browser's data and typed the same name on the same connection. This looks at
    // a set number of players with that name, not at everyone who ever used the connection. The CROSS JOIN
    // makes SQLite do it in this order.
    const known = rejoinSince === null ? undefined : (await read<{ id: string; handle: string }>(
      `SELECT p.id, p.handle FROM (SELECT id, handle FROM people WHERE fold = ?1 LIMIT ${SAME_NAME}) p CROSS JOIN connections c
       WHERE c.person_id = p.id AND c.conn = ?2 AND c.seen_at >= ?3 ORDER BY c.seen_at DESC LIMIT 1`,
      fold, conn, rejoinSince
    ))[0]
    try {
      await batch([
        // First, so that a second request from the same browser undoes everything after it. The player it
        // joins may be gone by now, and then nothing is added.
        known
          ? sql('INSERT INTO browsers (key_hash, person_id) SELECT w.key_hash, p.id FROM (SELECT ?1 AS key_hash) w CROSS JOIN people p WHERE p.id = ?2', keyHash, known.id)
          : sql('INSERT INTO browsers (key_hash, person_id) VALUES (?1, ?2)', keyHash, newId),
        ...(known ? [] : [add]),
        seen(conn, known?.id ?? newId, now)
      ])
    } catch (error) {
      if (await personOf(keyHash)) return setName(request)
      throw error
    }
    if (!known) return { id: newId, name, joined: false, boards: [] }
    return (await personOf(keyHash)) ? { id: known.id, name: known.handle, joined: true, boards: [] } : setName({ ...request, rejoinSince: null })
  }

  const saveRun: Store['saveRun'] = async ({ id, game, keyHash, conn, now, periods, scores, keep }) => {
    const person = await personOf(keyHash)
    if (!person) return { error: 'unknown-player' }
    const earlier = dialect.append('bests.earlier', dialect.object([
      ["'value'", 'bests.value'], ["'sort'", 'bests.sort_value'], ["'at'", 'bests.achieved_at'], ["'run'", 'bests.run_id']
    ]), keep)
    // ?1 run, ?2 player, ?3 to ?5 periods, then an id and a name for each board.
    const ranks = scores.map((_, index): [string, string] => {
      const [name, board] = [`?${6 + index * 2}`, `?${7 + index * 2}`]
      return [name, dialect.object([
        ...PERIODS.map((period, at): [string, string] => [`'${period}'`, rank(board, `?${3 + at}`, '?2')]),
        ["'newBest'", dialect.truth(`EXISTS (SELECT 1 FROM bests WHERE board_key = ${board} AND period = ?5 AND person_id = ?2 AND run_id = ?1)`)]
      ])]
    })
    const answer = (row: { person_id: string | null; result: string } | undefined) =>
      row && (row.person_id === person.id ? JSON.parse(row.result) as { boards: Record<string, Ranks> } : { error: 'used' as const })
    const stored = sql('SELECT person_id, result FROM runs WHERE id = ?1', id)
    try {
      const done = await batch([
        // A plain insert: if this run was already saved, everything is undone.
        sql('INSERT INTO runs (id, person_id, game, created_at, scores) VALUES (?1, ?2, ?3, ?4, ?5)',
          id, person.id, game, now, JSON.stringify(Object.fromEntries(scores.map((score) => [score.id, score.value])))),
        // If the player is gone by now there is no "blocked" to copy, and everything is undone as well.
        ...scores.flatMap(({ board, value, sort }) => PERIODS.map((period) => sql(
          `INSERT INTO bests (board_key, period, person_id, value, sort_value, achieved_at, run_id, blocked)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, (SELECT blocked FROM people WHERE id = ?3))
           ON CONFLICT (board_key, period, person_id) DO UPDATE SET
             value = excluded.value, sort_value = excluded.sort_value, achieved_at = excluded.achieved_at,
             run_id = excluded.run_id, hidden = 0, blocked = excluded.blocked,
             earlier = CASE WHEN bests.hidden = 1 THEN bests.earlier ELSE ${earlier} END
           WHERE excluded.sort_value < bests.sort_value OR bests.hidden = 1`,
          board, periods[period], person.id, value, sort, now, id
        ))),
        seen(conn, person.id, now),
        sql(`UPDATE runs SET result = ${dialect.object([["'boards'", dialect.object(ranks)]])} WHERE id = ?1`,
          id, person.id, ...PERIODS.map((period) => periods[period]), ...scores.flatMap((score) => [score.id, score.board])),
        stored
      ])
      return answer(done.at(-1)![0] as never)!
    } catch (error) {
      const before = answer((await batch([stored]))[0]![0] as never)
      if (before) return before
      if (!(await personOf(keyHash))) return { error: 'unknown-player' }
      throw error
    }
  }

  const VISIBLE = `WHERE b.board_key = ?1 AND b.period = ?2 AND b.hidden = 0 AND b.blocked = 0 AND p.id = b.person_id
    ORDER BY b.sort_value, b.achieved_at, b.person_id LIMIT ?3`

  const top: Store['top'] = async ({ board, period, limit }) =>
    (await read<{ id: string; handle: string; value: number }>(`SELECT p.id, p.handle, b.value FROM bests b CROSS JOIN people p ${VISIBLE}`, board, period, limit))
      .map(({ id, handle, value }) => ({ id, name: handle, value }))

  // Written so that who asks is looked up once, and not again for each row ahead of them.
  const ASKING = '(SELECT person_id FROM browsers WHERE key_hash = ?3)'
  const standing: Store['standing'] = async ({ board, period, keyHash }) => {
    const [row] = await read<{ rank: number; value: number }>(
      `SELECT ${rank('?1', '?2', ASKING)} AS rank, value FROM bests WHERE board_key = ?1 AND period = ?2 AND person_id = ${ASKING}`,
      board, period, keyHash
    )
    return row ? { rank: row.rank, value: row.value } : null
  }

  // The player goes last, so that this can be done again if a database ever stops halfway.
  const removal = (person: string) => [
    sql('DELETE FROM bests WHERE person_id = ?1', person),
    sql('UPDATE runs SET person_id = NULL, scores = NULL, result = NULL WHERE person_id = ?1', person),
    sql('DELETE FROM connections WHERE person_id = ?1', person),
    sql('DELETE FROM browsers WHERE person_id = ?1', person),
    sql('DELETE FROM people WHERE id = ?1', person)
  ]

  const forget: Store['forget'] = async ({ keyHash }) => {
    const person = await personOf(keyHash)
    if (!person) return { boards: [] }
    if (person.owner_key !== keyHash) {
      await batch([sql('DELETE FROM browsers WHERE key_hash = ?1', keyHash)])
      return { boards: [] }
    }
    const [boards] = await batch([boardsOf(person.id), ...removal(person.id)])
    return { boards: keys(boards) }
  }

  const cleanup: Store['cleanup'] = async ({ runsBefore, connectionsBefore, firstDay, firstWeek }) => {
    await batch([
      sql('DELETE FROM runs WHERE created_at < ?1', runsBefore),
      sql('DELETE FROM connections WHERE seen_at < ?1', connectionsBefore),
      sql('UPDATE people SET conn = NULL WHERE conn IS NOT NULL AND created_at < ?1', connectionsBefore),
      sql("DELETE FROM bests WHERE period >= 'd:' AND period < ?1", firstDay),
      sql("DELETE FROM bests WHERE period >= 'w:' AND period < ?1", firstWeek)
    ])
  }

  // Moderation

  const modTop: Store['mod']['top'] = async ({ board, period, limit }) =>
    (await read<{ value: number; handle: string; achieved_at: number; flagged: number; id: string; run_id: string }>(
      `SELECT b.value, p.handle, b.achieved_at, p.flagged, p.id, b.run_id FROM bests b CROSS JOIN people p ${VISIBLE}`, board, period, limit
    )).map((row) => ({ value: row.value, name: row.handle, at: row.achieved_at, flagged: row.flagged === 1, player: row.id, run: row.run_id }))

  const containing = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`

  const players: Store['mod']['players'] = async (wanted) => {
    const byId = 'id' in wanted
    const rows = await read<{ id: string; handle: string; flagged: number; blocked: number; board_key: string | null; value: number; run_id: string }>(
      `SELECT p.id, p.handle, p.flagged, p.blocked, b.board_key, b.value, b.run_id
       FROM people p LEFT JOIN bests b ON b.person_id = p.id AND b.period = 'all'
       WHERE ${byId ? 'p.id = ?1' : "p.fold LIKE ?1 ESCAPE '\\'"} ORDER BY p.fold, p.id, b.board_key LIMIT ${MOST_FOUND}`,
      byId ? wanted.id : containing(wanted.text)
    )
    const found = new Map(rows.map(({ id, handle, flagged, blocked }) =>
      [id, { id, name: handle, flagged: flagged === 1, blocked: blocked === 1, bests: [] as { board: string; value: number; run: string }[] }]))
    for (const { id, board_key: board, value, run_id: run } of rows) if (board !== null) found.get(id)!.bests.push({ board, value, run })
    return [...found.values()]
  }

  const runs: Store['mod']['runs'] = async ({ flagged, limit }) =>
    (await read<{ id: string; created_at: number; game: string; player: string; handle: string; scores: string; flagged: number; blocked: number }>(
      `SELECT r.id, r.created_at, r.game, p.id AS player, p.handle, r.scores, p.flagged, p.blocked
       FROM runs r JOIN people p ON p.id = r.person_id ${flagged ? 'WHERE p.flagged = 1' : ''} ORDER BY r.created_at DESC LIMIT ?1`, limit
    )).map((row) => ({
      id: row.id, at: row.created_at, game: row.game, player: row.player, name: row.handle,
      scores: JSON.parse(row.scores), flagged: row.flagged === 1, blocked: row.blocked === 1
    }))

  // What hiding a run means for each row it is on: the best before it comes back, or the row is hidden if
  // there is none. If a better score has replaced it already, it is only forgotten.
  async function plan(run: string): Promise<{ change: ModChange; update: SqlStatement }[]> {
    const rows = await read<{ board_key: string; period: string; person_id: string; value: number; run_id: string; earlier: string; handle: string }>(
      `SELECT b.board_key, b.period, b.person_id, b.value, b.run_id, b.earlier, p.handle FROM bests b CROSS JOIN people p
       WHERE ((b.run_id = ?1 AND b.hidden = 0) OR b.earlier LIKE ?2 ESCAPE '\\') AND p.id = b.person_id`, run, containing(JSON.stringify(run))
    )
    return rows.map(({ board_key: board, period, person_id: person, value, run_id: best, earlier, handle }) => {
      const left = (JSON.parse(earlier) as Best[]).filter((entry) => entry.run !== run)
      const before = best === run ? left.pop() : undefined
      // Only if nothing has changed since it was read.
      const same = (first: number) => `WHERE board_key = ?${first} AND period = ?${first + 1} AND person_id = ?${first + 2} AND run_id = ?${first + 3} AND earlier = ?${first + 4}`
      const row = [board, period, person, best, earlier]
      return {
        change: { board, period, name: handle, now: value, after: best === run ? before?.value ?? null : value },
        update: before
          ? sql(`UPDATE bests SET value = ?1, sort_value = ?2, achieved_at = ?3, run_id = ?4, earlier = ?5 ${same(6)}`, before.value, before.sort, before.at, before.run, JSON.stringify(left), ...row)
          : sql(`UPDATE bests SET hidden = ?1, earlier = ?2 ${same(3)}`, best === run ? 1 : 0, JSON.stringify(left), ...row)
      }
    })
  }

  const hide: Store['mod']['hide'] = async ({ run, dry }) => {
    const all = await plan(run)
    // Again if a new score arrived in between.
    if (!dry) for (let left = all; left.length > 0; left = await plan(run)) await batch(left.map(({ update }) => update))
    return all.map(({ change }) => change)
  }

  const exists = sql('SELECT id FROM people WHERE id = ?1')
  const changePlayer = async (player: string, ...statements: SqlStatement[]) =>
    (await batch([...statements, { ...exists, values: [player] }])).at(-1)!.length > 0

  return {
    setName, saveRun, top, standing, forget, cleanup,
    mod: {
      top: modTop, players, runs, hide,
      rename: ({ player, name, fold }) => changePlayer(player, sql('UPDATE people SET handle = ?1, fold = ?2 WHERE id = ?3', name, fold, player)),
      block: ({ player, blocked }) => changePlayer(player,
        sql('UPDATE people SET blocked = ?1 WHERE id = ?2', blocked ? 1 : 0, player),
        sql('UPDATE bests SET blocked = ?1 WHERE person_id = ?2', blocked ? 1 : 0, player)),
      forget: async ({ player }) => (await batch([{ ...exists, values: [player] }, ...removal(player)]))[0]!.length > 0
    }
  }
}
