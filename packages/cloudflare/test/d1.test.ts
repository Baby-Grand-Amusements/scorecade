import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { batchOn, type D1 } from '../src/d1.ts'

// On this computer, D1 is in another process. A statement that nothing here refers to anymore is forgotten there
// too, and on a busy computer that could happen before the batch arrived.
test('statements are kept until the database has answered', async () => {
  setFlagsFromString('--expose_gc')
  const cleanUp = runInNewContext('gc') as () => void
  const made: WeakRef<object>[] = []
  let kept = -1
  const db: D1 = {
    prepare() {
      const statement = { bind: () => statement }
      made.push(new WeakRef(statement))
      return statement
    },
    batch: ({ length }) => new Promise((resolve) => setTimeout(() => {
      cleanUp()
      kept = made.filter((statement) => statement.deref()).length
      resolve(Array.from({ length }, (_, index) => ({ results: [{ index }] })))
    }, 20))
  }
  const answers = await batchOn(db)([1, 2, 3].map((value) => ({ sql: 'SELECT ?1', values: [value] })))
  assert.deepEqual(answers, [[{ index: 0 }], [{ index: 1 }], [{ index: 2 }]])
  assert.equal(kept, 3)
})
