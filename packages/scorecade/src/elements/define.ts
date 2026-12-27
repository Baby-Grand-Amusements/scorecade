import { ScoreBoard } from './board.ts'
import { ScoreEntry } from './entry.ts'
import { ScorePanel } from './panel.ts'

// The panel last, since it is made from the other two.
const TAGS = { 'score-board': ScoreBoard, 'score-entry': ScoreEntry, 'score-panel': ScorePanel }

if (globalThis.customElements)
  for (const [name, element] of Object.entries(TAGS)) if (!customElements.get(name)) customElements.define(name, element)
