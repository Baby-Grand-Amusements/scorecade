import { hasNo, warn } from '../boards.ts'
import { type Scores, inside, limitOf } from '../client.ts'
import { PERIODS } from '../rules.ts'
import { fill } from '../text.ts'
import type { BoardView, Period } from '../types.ts'
import { fade, glide, h, heightOf, letGo, rankText, ScoresElement } from './dom.ts'

interface Line {
  mine: boolean
  apart: boolean
  rank: string
  name: string
  value: string
}

// Every other row, because ::part() can't be counted from outside.
const even = (index: number) => (index % 2 ? ' even' : '')

// <score-board board="…" period="today|week|all" rows="10" game="…">
export class ScoreBoard extends ScoresElement {
  static observedAttributes = ['game', 'board', 'period', 'rows']

  #scores!: Scores
  #box!: HTMLElement
  #caption!: HTMLElement
  #title!: HTMLElement
  #which!: Map<string, HTMLElement>
  #choice!: HTMLElement // tabs for the boards, in place of the title when there is no board attribute
  #periods!: Map<Period, HTMLElement>
  #body!: HTMLElement
  #spare!: HTMLElement // room for the rows that aren't there, so the board keeps its size
  #message!: HTMLElement
  #table!: HTMLElement
  #rows!: HTMLElement

  #chosen: string | null = null // the board whose tab is on
  #byPlayer = false // because they pressed it
  #played: string[] | null = null // the run it was last chosen for
  #drawn: string | null = null // what the rows and the message say now
  #view: BoardView | null = null // the answer they come from, unless another one is on its way
  #visible = false
  #preparing = 0
  #seen: IntersectionObserver | undefined
  #stop: (() => void) | undefined

  protected build(scores: Scores) {
    const { text } = inside(scores)
    this.#scores = scores
    this.#drawn = this.#chosen = null
    this.#byPlayer = false
    const tab = (label: string, choose: () => void) =>
      h('button', { type: 'button', class: 'tab', part: 'tab', onclick: (event: MouseEvent) => {
        choose()
        if (!event.detail) return
        // Clicked rather than pressed, so the keys go back to the game.
        ;(event.currentTarget as HTMLElement).blur()
        letGo(this)
      } }, label)
    this.#which = new Map(Object.values(scores.boards).map(({ id, name }) => [id, tab(name, () => {
      this.#chosen = id
      this.#byPlayer = true
      this.#reopen()
    })]))
    this.#periods = new Map(PERIODS.map((period) => [period, tab(text[period], () => this.setAttribute('period', period))]))
    this.#caption = h('caption', { class: 'sr' })
    this.#body = h('tbody')
    this.#spare = h('tfoot', { 'aria-hidden': 'true' })
    this.#message = h('p', { class: 'quiet', part: 'message' })
    this.#table = h('table', {}, this.#caption,
      h('thead', { class: 'sr' }, h('tr', {}, ...[text.rank, text.player, text.score].map((label) => h('th', { scope: 'col' }, label)))),
      this.#body, this.#spare
    )
    this.#rows = h('div', { class: 'rows' }, this.#table, this.#message)
    this.#title = h('div', { class: 'title', part: 'title', 'aria-hidden': 'true' })
    const tabs = (label: string, name: string, all: Iterable<HTMLElement>) => h('div', { class: name, part: 'tabs', role: 'group', 'aria-label': label }, ...all)
    this.#choice = tabs(text.boards, 'tabs which', this.#which.values())
    this.#box = this.box(h('div', { class: 'head', part: 'head' }, this.#title, this.#choice, tabs(text.periods, 'tabs', this.#periods.values())), this.#rows)
    this.#check()
  }

  protected join() {
    this.#label()
    // Boards usually sit in a results screen that is hidden during play. Ask only while on screen.
    this.#seen = new IntersectionObserver((entries) => {
      this.#visible = entries.at(-1)!.isIntersecting
      this.#open()
    })
    this.#seen.observe(this)
    this.#open()
  }

  protected leave() {
    this.#seen?.disconnect()
    this.#visible = false
    this.#open()
  }

  protected changed(name: string) {
    if (name === 'board') this.#check()
    this.#reopen()
  }

  /** Loads and draws the newest scores even while nobody can see them, for a panel that is about to show them. */
  async prepare() {
    if (!this.#stop && !this.isConnected) return
    this.#preparing++
    this.#follow()
    this.#open()
    await inside(this.#scores).settled(this.#id, this.#options)
    this.#preparing--
    this.#open()
  }

  /** How tall it is by itself, without any space it was given to fill. */
  fullHeight = () => heightOf(this.#box)
  /** The part whose size says when to ask again. It never depends on that space. */
  get list(): HTMLElement {
    return this.#rows
  }

  get #id(): string {
    const { boards } = this.#scores
    const wanted = this.getAttribute('board') ?? this.#chosen
    return wanted !== null && wanted in boards ? wanted : Object.keys(boards)[0]!
  }
  get #options() {
    const period = this.getAttribute('period') as Period
    return { period: PERIODS.includes(period) ? period : 'today' as const, limit: limitOf(this.getAttribute('rows')) }
  }

  #check() {
    const id = this.getAttribute('board')
    if (id !== null && !(id in this.#scores.boards))
      warn(`<score-board>: this game ${hasNo('board', id, this.#scores.boards)}`)
  }

  // Turns to the first board the newest run counted for, unless the player chose another one of them.
  #follow() {
    const { played } = inside(this.#scores)
    if (this.#played === played) return
    this.#played = played
    if (this.hasAttribute('board') || played.length === 0 || (this.#byPlayer && played.includes(this.#id))) return
    this.#byPlayer = false
    if (played[0] === this.#id) return
    this.#chosen = played[0]!
    this.#reopen()
  }

  #onChange = () => {
    this.#follow()
    // Nobody asks a storage that is down again when a round ends, but the player's best may be new.
    if (this.#view?.offline) this.#draw(this.#view)
  }

  // Watches the scores, or stops, whichever is due.
  #open() {
    const due = this.#visible || this.#preparing > 0
    if (due === Boolean(this.#stop)) return
    if (!due) {
      this.#stop!()
      this.#stop = undefined
      return
    }
    this.#follow()
    if (this.#stop) return
    this.#waitForRows()
    const scores = this.#scores
    const unwatch = scores.watch(this.#id, this.#options, (view) => this.#draw(view))
    scores.addEventListener('change', this.#onChange)
    this.#stop = () => {
      unwatch()
      scores.removeEventListener('change', this.#onChange)
    }
  }

  #reopen() {
    // The old rows stay until the next ones are in, unless nobody can see them.
    if (!this.#stop) this.#drawn = null
    this.#stop?.()
    this.#stop = undefined
    this.#label()
    this.#open()
  }

  #label() {
    const { text } = inside(this.#scores)
    const { name } = this.#scores.boards[this.#id]!
    const { period } = this.#options
    this.#choice.hidden = this.hasAttribute('board') || this.#which.size === 1
    this.#title.hidden = !this.#choice.hidden
    this.#title.textContent = name
    this.#caption.textContent = `${name}, ${text[period]}`
    const press = (tab: HTMLElement, on: boolean) => {
      tab.setAttribute('aria-pressed', String(on))
      tab.part.toggle('selected', on)
    }
    this.#which.forEach((tab, id) => press(tab, id === this.#id))
    this.#periods.forEach((tab, id) => press(tab, id === period))
    this.#waitForRows()
  }

  #waitForRows() {
    this.#view = null
    const first = this.#drawn === null
    if (first) {
      this.#body.replaceChildren()
      this.#makeRoom([])
      this.#say([inside(this.#scores).text.loading])
    }
    this.#message.classList.toggle('soon', first)
    this.#rows.classList.toggle('stale', !first)
    this.#rows.setAttribute('aria-busy', 'true')
  }

  // One more than the rows, for a player who is below them, so the board never grows.
  #makeRoom(shown: Line[]) {
    const count = Math.max(0, this.#options.limit + 1 - shown.length)
    this.#spare.replaceChildren(...Array.from({ length: count }, (_, index) =>
      h('tr', { class: `spare ${index === count - 1 && !shown.some(({ apart }) => apart) ? 'apart' : ''}`, part: `blank${even(shown.length + index)}` },
        ...['rank', 'name', 'value'].map((part) => h('td', { part }, '\u00a0')))
    ))
  }

  #say(lines: string[]) {
    this.#message.replaceChildren(...lines.flatMap((line, index) => (index ? [h('br'), line] : [line])))
    this.#message.hidden = lines.length === 0
  }

  #draw(view: BoardView) {
    this.#view = view
    const { rows, me, offline } = view
    const scores = this.#scores
    const { text } = inside(scores)
    const { player } = scores
    const shown = rows.map((row) => ({ ...row, mine: row.id === player?.id, apart: false }))
    if (player && me && !shown.some(({ mine }) => mine)) shown.push({ ...player, ...me, mine: true, apart: shown.length > 0 })

    const uses = new Map<string, number>() // not an object: a player may be called "constructor"
    for (const { name } of shown) uses.set(name.toLowerCase(), (uses.get(name.toLowerCase()) ?? 0) + 1)
    const lines = shown.map(({ mine, apart, rank, name, tag, value }): Line => ({
      mine, apart,
      rank: rankText(rank),
      name: uses.get(name.toLowerCase())! > 1 ? `${name} #${tag}` : name,
      value: scores.format(this.#id, value)
    }))
    const best = scores.best(this.#id)
    const message = offline
      ? [text.offline, ...(best === null ? [] : [fill(text.yourBest, { score: scores.format(this.#id, best) })])]
      : shown.length === 0 ? [text.empty] : []

    this.#rows.classList.remove('stale')
    this.#rows.removeAttribute('aria-busy')
    const drawn = JSON.stringify([lines, message, this.#options.limit])
    if (drawn === this.#drawn) return
    const change = () => this.#replace(lines, message)
    if (this.#drawn === null) change()
    else glide(this.#box, change)
    this.#drawn = drawn
  }

  // The old rows fade out over the new ones as those fade in. Those that stay the same don't, or they would go
  // pale for a moment.
  #replace(lines: Line[], message: string[]) {
    const before = [this.#message.cloneNode(true) as HTMLElement, ...[this.#body, this.#spare].flatMap(({ children }) => [...children] as HTMLElement[])]
    const old = h('div', { class: 'rows ghost', 'aria-hidden': 'true' },
      before[0]!, h('table', {}, h('tfoot', {}, ...before.slice(1))))
    const { you } = inside(this.#scores).text
    this.#body.replaceChildren(
      ...lines.map(({ mine, apart, rank, name, value }, index) =>
        h('tr', { class: `${mine ? 'me' : ''} ${apart ? 'apart' : ''}`, part: `row${even(index)}${mine ? ' me' : ''}` },
          h('td', { part: 'rank' }, rank),
          h('td', { part: 'name' }, name, ...(mine ? [' ', h('span', { class: 'you', part: 'you' }, you)] : [])),
          h('td', { part: 'value' }, value)
        )
      )
    )
    this.#makeRoom(lines)
    this.#message.classList.remove('soon')
    this.#say(message)
    this.#rows.append(old)
    ;[this.#message, ...this.#body.children].forEach((element, index) => {
      const was = before[index]
      if (was?.outerHTML === element.outerHTML) was.style.visibility = 'hidden'
      else fade(element)
    })
    const leaving = fade(old, 1, 0)
    if (!leaving) return old.remove()
    leaving.onfinish = leaving.oncancel = () => old.remove()
  }
}
