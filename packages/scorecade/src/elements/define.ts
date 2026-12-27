import { ScoreBoard } from './board.ts'
import { ScoreEntry } from './entry.ts'

const TAGS = { 'score-board': ScoreBoard, 'score-entry': ScoreEntry }

if (globalThis.customElements)
  for (const [name, element] of Object.entries(TAGS)) if (!customElements.get(name)) customElements.define(name, element)
