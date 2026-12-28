import { warn } from '../boards.ts'
import type { Scores } from '../client.ts'
import { whenCreated } from '../registry.ts'
import { css } from './styles.ts'

// Importing the package where there is no page, such as on a server, does nothing.
const Base = globalThis.HTMLElement ?? (class {} as typeof HTMLElement)

type Props = Record<string, string | number | boolean | ((event: any) => void)>

// Builds one element. Text always goes in as text, never as HTML.
export function h<Name extends keyof HTMLElementTagNameMap>(name: Name, props: Props = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[Name] {
  const element = document.createElement(name)
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') element.addEventListener(key.slice(2), value)
    else if (typeof value === 'boolean') element.toggleAttribute(key, value)
    else element.setAttribute(key, String(value))
  }
  element.append(...children)
  return element
}

// Changes are made at once for people who prefer that, and while nobody can see them. Otherwise a results
// screen would open in the middle of one.
const still = (element: Element) =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ||
  element.getClientRects().length === 0 || getComputedStyle(element).visibility === 'hidden'

export const move = (element: Element, frames: PropertyIndexedKeyframes, duration = 180): Animation | null =>
  still(element) ? null : element.animate(frames, { duration, easing: 'ease-out' })

export const fade = (element: Element, from = 0, to = 1) => move(element, { opacity: [from, to] }, 140)

// Makes a change, then lets the box grow or shrink to its new height instead of jumping there.
export function glide(box: Element, change: () => void) {
  const { height: before } = getComputedStyle(box)
  box.getAnimations().forEach((animation) => animation.cancel())
  change()
  const { height: after } = getComputedStyle(box)
  if (before !== after) move(box, { height: [before, after], overflow: ['clip', 'clip'] })
}

// To the fraction of a pixel, because rounding it could change what it was measured for. A game may have given it
// a margin, or hidden it, and then it has no height.
export function tall(box: Element): number {
  const { height, marginTop, marginBottom } = getComputedStyle(box)
  return [height, marginTop, marginBottom].reduce((sum, part) => sum + (parseFloat(part) || 0), 0)
}

// How tall a box is by itself, or would be after a change, without the change ever being seen.
export function heightOf(box: HTMLElement, change: (copy: HTMLElement) => void = () => {}): number {
  const copy = box.cloneNode(true) as HTMLElement
  copy.style.width = getComputedStyle(box).width
  change(copy)
  // In something without a height. A frame that a game made 100% tall would else be as tall as what is around it,
  // and if that is the panel, it would grow forever.
  const around = h('div', {}, copy)
  around.style.cssText = 'position:absolute;visibility:hidden'
  box.after(around)
  const height = tall(copy)
  around.remove()
  return height
}

// Most games listen for keys and taps on the window. Anything meant for the scores stops here.
// Releases of a tap are let through, and of a key that was pressed somewhere else, so a game never thinks
// that one is still down.
const OURS = ['keydown', 'keypress', 'pointerdown', 'mousedown', 'touchstart', 'click', 'input']

export function keepInside(element: HTMLElement) {
  for (const type of OURS) element.addEventListener(type, (event) => event.stopPropagation(), { passive: true })
  const pressed = new Set<string>()
  let released: Event // one of them. Decided before a component hears of it, since that may move the focus.
  element.addEventListener('keydown', ({ code }) => pressed.add(code))
  element.addEventListener('keyup', (event) => { if (pressed.delete(event.code)) released = event }, true)
  element.addEventListener('keyup', (event) => event === released && event.stopPropagation())
  element.addEventListener('focusout', () => pressed.clear()) // the rest is let go elsewhere
}

// Tells the panel around it that a component is done with the keyboard. It stays inside the panel.
export const letGo = (element: Element) => element.dispatchEvent(new Event('scorecade-let-go', { bubbles: true }))

// Ranks are only counted as far as 1,000.
export const rankText = (rank: number) => (rank > 1000 ? '1,000+' : rank.toLocaleString('en-US'))

const HINT_MS = 3_000

// What the three components share: finding their scores, which may be set up long after the tag appears.
export abstract class ScoresElement extends Base {
  #given: Scores | null = null
  #found: Scores | null = null
  #built: Scores | null = null
  #placed = false
  #stopLooking = () => {}

  /** Draws the component for these scores. */
  protected abstract build(scores: Scores): void
  /** It is on the page. */
  protected abstract join(scores: Scores): void
  /** It is being taken off the page, or is getting other scores. */
  protected abstract leave(scores: Scores): void
  /** One of its attributes changed. */
  protected changed(_name: string) {}

  /** The scores it shows. Only needed when a page has more than one game and `game` won't do. */
  get scores(): Scores | null {
    return this.#given ?? this.#found
  }
  set scores(scores: Scores | null) {
    this.#given = scores
    if (this.isConnected) this.#connect()
  }

  connectedCallback() {
    this.#placed = true
    // Set before the browser knew this tag, as some frameworks do.
    if (Object.hasOwn(this, 'scores')) {
      const { scores } = this
      delete (this as { scores?: unknown }).scores
      this.#given = scores
    }
    this.#connect()
  }

  disconnectedCallback() {
    this.#stopLooking()
    if (this.#found) this.leave(this.#found)
    this.#found = null
  }

  attributeChangedCallback(name: string, before: string | null, after: string | null) {
    // Written as HTML, it hears of its attributes before it hears that it is on the page.
    if (before === after || !this.isConnected || !this.#placed) return
    if (name === 'game') this.#connect()
    else if (this.#found) this.changed(name)
  }

  #connect() {
    this.disconnectedCallback()
    if (this.#given) return this.#use(this.#given)
    const game = this.getAttribute('game')
    const cancel = whenCreated(game, (scores) => this.#use(scores))
    if (this.#found) return
    const hint = setTimeout(() => warn(`<${this.localName}> is empty until createScores is called for ${game ?? 'your game'}.`), HINT_MS)
    this.#stopLooking = () => {
      cancel()
      clearTimeout(hint)
    }
  }

  #use(scores: Scores) {
    this.#stopLooking()
    this.#found = scores
    if (this.#built !== scores) this.build(scores)
    this.#built = scores
    this.join(scores)
  }

  // The visible part of the board and the entry.
  protected box(...children: Node[]): HTMLElement {
    const box = h('div', { class: 'box', part: 'box' }, ...children)
    if (!this.shadowRoot) {
      this.attachShadow({ mode: 'open' })
      keepInside(this)
    }
    this.shadowRoot!.replaceChildren(h('style', {}, css), box)
    return box
  }
}
