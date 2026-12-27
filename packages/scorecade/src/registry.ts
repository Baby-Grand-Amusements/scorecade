import { createClient, readOptions, type Scores, type ScoresOptions } from './client.ts'

const made = new Map<string, { scores: Scores; options: string }>()
const waiting = new Set<{ game: string | null; tell: (scores: Scores) => void }>()

/** Sets up a game's scores. One game has one object on a page, however often you ask for it. */
export function createScores(options: ScoresOptions): Scores {
  const { game } = options ?? {}
  const { storage, ...rest } = options ?? {}
  const asked = JSON.stringify(rest)
  const before = made.get(game)
  if (before) {
    if (before.options !== asked) console.warn(`Scorecade: "${game}" is already set up, so the new options are ignored.`)
    return before.scores
  }
  const scores = createClient(readOptions(options))
  made.set(game, { scores, options: asked })
  for (const entry of [...waiting]) {
    if (entry.game !== null && entry.game !== game) continue
    waiting.delete(entry)
    entry.tell(scores)
  }
  return scores
}

/** Tells a component about its game's scores: now, or as soon as they are set up. Without a game, any will do. */
export function whenCreated(game: string | null, tell: (scores: Scores) => void): () => void {
  const found = game === null ? made.values().next().value : made.get(game)
  if (found) {
    if (game === null && made.size > 1) console.warn('Scorecade: this page has more than one game, so give each tag its own, such as <score-panel game="my-game">.')
    tell(found.scores)
    return () => {}
  }
  const entry = { game, tell }
  waiting.add(entry)
  return () => void waiting.delete(entry)
}
