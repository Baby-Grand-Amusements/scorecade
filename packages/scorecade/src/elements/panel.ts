import { type Scores, type View, inside, soon } from '../client.ts'
import type { ScoreBoard } from './board.ts'
import { h, keepInside, ScoresElement } from './dom.ts'
import type { ScoreEntry } from './entry.ts'

// How wide it is never depends on what is in it, or it would change along with the rows. A dialog that is as big
// as its content is told what it would like instead. Most boxes that centre something won't go below that, so it
// can't be more than the screen has room for. It isn't a container: the game's own content may be sized by one.
const css = `
:host { display: block; contain: inline-size; contain-intrinsic-inline-size: min(720px, 100vw - 48px); min-width: 0; max-width: 100% }
@supports not (contain-intrinsic-inline-size: 1px) { :host { width: min(720px, 100vw - 48px) } }
:host([hidden]) { display: none !important }
:host([waiting]) { visibility: hidden }
.panel { display: grid; gap: calc(var(--score-gap, 12px) * 1.5) }
.panel > * { min-width: 0 }
.own { align-self: start }
.scores { display: flex; flex-direction: column; gap: var(--score-gap, 12px) }
.scores > * { width: 100%; min-width: 0 } /* half each, if a game puts them in a row */
score-board { flex: 1 1 auto }
.strip { font-size: var(--score-size, 16px) }
[hidden] + .scores { grid-column: 1 / -1 }
:host([layout=side]) .both, :host(:not([layout=stack])) .wide.both { grid-template-columns: 1fr 1fr }
/* Stays in view while the scores scroll beside it. Below it, they would scroll through it. */
:host([layout=side]) .own, :host(:not([layout=stack])) .wide .own { position: sticky; top: 0 }
:host([no-scores]) { contain: none; width: auto }
:host([no-scores]) .panel { display: block }
:host([no-scores]) .scores { display: none }
`
const SETTINGS = ['board', 'period', 'rows']

// <score-panel board="…" period="today|week|all" rows="5" layout="auto|side|stack" no-scores game="…">
// The whole results screen: the game's own content next to the name entry and the board.
export class ScorePanel extends ScoresElement {
  static observedAttributes = ['game', 'no-scores', ...SETTINGS]

  #panel: HTMLElement | undefined
  #own = h('div', { class: 'own', part: 'content' }, h('slot', { onslotchange: () => this.#fit() }))
  #strip!: HTMLElement // as wide as the panel but without a height, since #resized changes the panel's own. Its letters are the scores'
  #scores!: HTMLElement
  #entry!: ScoreEntry
  #board!: ScoreBoard
  #rendered = false // it has a place on the page, so whatever changes now would be seen changing
  #coming = false // a run has ended and its results aren't ready yet
  #size = new ResizeObserver((changes) => this.#resized(changes.every(({ target }) => target === this.#entry)))
  #width = 0
  #height = 0 // of the scores, the most they needed since they got this width
  #key = '' // the last one pressed while it was on screen

  connectedCallback() {
    if (!this.#panel) {
      this.#scores = h('div', { class: 'scores', part: 'scores' })
      this.#panel = h('div', { class: 'panel' }, this.#own, this.#scores)
      this.#strip = h('div', { class: 'strip' })
      keepInside(this.#scores)
      this.attachShadow({ mode: 'open' }).append(h('style', {}, css), this.#strip, this.#panel)
      this.shadowRoot!.addEventListener('scorecade-let-go', () => this.#focusOwn(false))
      this.addEventListener('keydown', this.#onKey, true)
      this.addEventListener('keypress', this.#onKey, true)
      this.addEventListener('keyup', this.#onKey, true)
      this.#fit()
    }
    this.#size.observe(this.#strip)
    super.connectedCallback()
  }

  disconnectedCallback() {
    super.disconnectedCallback()
    if (this.isConnected) return // it only got other scores
    this.#size.disconnect()
    this.#rendered = false
    this.#key = ''
  }

  // A round may end on Enter or Space, and the results may open before that press is over. It would go on to
  // press "Play again", and nobody would see them. So a press only counts here if it began here.
  #onKey = (event: KeyboardEvent) => {
    const { key, type, repeat } = event
    if (type === 'keydown' && !repeat) this.#key = key
    else if (key !== this.#key && (key === 'Enter' || key === ' ')) event.preventDefault()
  }

  protected build(scores: Scores) {
    this.#entry = h('score-entry', { exportparts: 'box, message, form, input, button, link' }) as ScoreEntry
    this.#board = h('score-board', { exportparts: 'box, message, title, tabs, tab, row, me, rank, name, value' }) as ScoreBoard
    this.#entry.scores = this.#board.scores = scores
    SETTINGS.forEach((name) => this.changed(name))
    this.#scores.replaceChildren(this.#entry, this.#board)
    this.#panel!.classList.add('both')
  }

  protected join(scores: Scores) {
    const { views, finishing } = inside(scores)
    views.add(this.#view)
    this.#size.observe(this.#board.list)
    this.#size.observe(this.#entry)
    if ((!finishing && !scores.latest) || this.hasAttribute('no-scores')) return
    // Put on the page for a run that has just ended, so it is held back until it is complete as well.
    this.#view.finishing()
    // Unless another run ends in the meantime, which then says itself when it is ready.
    if (!finishing) soon(this.#view.ready([])).then(() => inside(scores).finishing || this.#view.finished())
  }

  protected leave(scores: Scores) {
    inside(scores).views.delete(this.#view)
    this.#size.unobserve(this.#board.list)
    this.#size.unobserve(this.#entry)
    this.#coming = false
    this.removeAttribute('waiting')
  }

  protected changed(name: string) {
    if (name === 'no-scores') return this.#hold()
    const value = this.getAttribute(name) ?? (name === 'rows' ? '5' : null)
    if (value === null) this.#board.removeAttribute(name)
    else this.#board.setAttribute(name, value)
  }

  #view: View = {
    finishing: () => this.#hold(true),
    ready: () => this.#board.prepare(),
    finished: () => this.#hold(false)
  }

  // Held back while results are coming, unless people can see it already or it doesn't show them.
  #hold(coming = this.#coming) {
    this.#coming = coming
    const held = this.hasAttribute('waiting')
    const hold = coming && !this.hasAttribute('no-scores') && (held || !this.#rendered)
    if (hold === held) return
    this.toggleAttribute('waiting', hold)
    if (!hold && this.#rendered) this.#focusOwn(true)
  }

  // A game that draws its results on a canvas has nothing to put here, so it gets no room either.
  #fit() {
    this.#own.hidden = !this.childElementCount && !this.textContent!.trim()
  }

  // Told before anything is painted.
  #resized(onlyEntry: boolean) {
    const rendered = this.getClientRects().length > 0
    const appeared = rendered && !this.#rendered
    this.#rendered = rendered
    if (!rendered) this.#key = ''
    const width = this.offsetWidth
    this.#panel!.classList.toggle('wide', width >= Math.max(560, 35 * parseFloat(getComputedStyle(this.#strip).fontSize)))
    if (width !== this.#width) this.#height = 0 // also when it closes
    this.#width = width
    // As tall as with the name form open, so that nothing moves when that closes. The board fills what is left.
    // The names of others on this browser may need more, and then it stays that tall. While it is on screen, that
    // is the only reason to change: a longer message has room where the form was.
    if (this.#board?.offsetHeight) {
      const { rowGap, flexDirection } = getComputedStyle(this.#scores)
      const row = flexDirection.startsWith('row')
      // Beside the board it is stretched, so the smaller one is right, also while it grows. To the fraction of a
      // pixel, because rounding would change its size again.
      const now = row ? Math.min(this.#entry.ownHeight(), parseFloat(getComputedStyle(this.#entry).height)) : this.#entry.offsetHeight
      const entry = Math.max(onlyEntry && this.#height ? 0 : this.#entry.fullHeight(), now)
      const board = this.#board.fullHeight()
      this.#height = Math.max(this.#height, row ? Math.max(entry, board) : Math.ceil(entry + (parseFloat(rowGap) || 0) + board))
      this.#scores.style.minHeight = `${this.#height}px`
    }
    if (appeared && !this.hasAttribute('waiting')) this.#focusOwn(true)
  }

  // Gives the keyboard to whatever has autofocus in the game's own content, so that Enter means "Play again".
  // appearing: even if something outside has it now.
  #focusOwn(appearing: boolean) {
    const { activeElement } = this.getRootNode() as Document | ShadowRoot
    const free = !activeElement || activeElement.contains(this)
    const inside = activeElement && this.contains(activeElement)
    if (appearing ? inside : !free) return
    // The first that can take it: one dialog may be the pause screen too, with that part hidden now.
    for (const element of this.querySelectorAll<HTMLElement>('[autofocus]')) {
      element.focus({ preventScroll: true })
      if (element.matches(':focus-within')) return
    }
  }
}
