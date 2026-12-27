import { type Scores, inside } from '../client.ts'
import { fill, type Text } from '../text.ts'
import type { NameResult, Ranks, RunResult } from '../types.ts'
import { fade, glide, h, letGo, rankText, ScoresElement } from './dom.ts'

const PRESSES = ['Enter', ' ', 'Escape']

// <score-entry game="…"> shows how the last run did, and asks for a name when one is needed.
export class ScoreEntry extends ScoresElement {
  static observedAttributes = ['game']

  #scores!: Scores
  #text!: Text
  #box!: HTMLElement
  #result!: HTMLElement
  #form!: HTMLElement
  #input!: HTMLInputElement
  #problem!: HTMLElement
  #save!: HTMLElement
  #others!: HTMLElement
  #skip!: HTMLElement
  #someoneElse!: HTMLElement
  #forget!: HTMLElement
  #sure!: HTMLElement
  #known!: HTMLElement
  #who!: HTMLElement

  #editing = false // the player asked to change their name
  #asking = false // "remove my scores" is waiting for an answer
  #saving = false
  #settled = false // it has been on screen for a moment, so changes should be smooth
  #undo: (() => void) | null = null // takes back "Someone else playing?" until they play or choose a name
  #note = '' // the last thing done here, shown until the next run

  #listening = false
  #pressed = new Set<string>()
  #released: (() => void) | undefined
  #acting = false // a button was pressed with a key that is still down

  protected build(scores: Scores) {
    const { text, onDevice } = inside(scores)
    this.#scores = scores
    this.#text = text
    this.#editing = this.#asking = false
    this.#undo = null
    this.#note = ''
    this.#result = h('p', { part: 'message', role: 'status', 'aria-live': 'polite' })
    this.#input = h('input', {
      id: 'name', part: 'input', type: 'text', maxlength: 16, autocomplete: 'off', autocapitalize: 'off',
      autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-describedby': 'rule problem'
    })
    this.#problem = h('p', { id: 'problem', part: 'message', role: 'status', 'aria-live': 'polite' })
    this.#save = h('button', { type: 'submit', class: 'main', part: 'button' }, text.save)
    this.#others = h('div', { class: 'links' })
    this.#skip = this.#link(text.skip, () => this.#leave())
    this.#someoneElse = this.#link(text.someoneElse, () => this.#newPlayer())
    this.#forget = this.#link(text.remove, () => this.#update({ asking: true }))
    this.#form = h('form', { part: 'form', hidden: true, novalidate: true, onsubmit: (event) => this.#submit(event) },
      h('label', { for: 'name' }, text.nameLabel),
      h('div', { class: 'line' }, this.#input, this.#save),
      this.#problem,
      h('p', { id: 'rule', class: 'quiet small' }, onDevice ? text.nameOnDevice : text.namePublic),
      this.#others,
      h('div', { class: 'links' }, this.#skip, this.#someoneElse, this.#forget)
    )
    this.#sure = h('div', { class: 'sure', hidden: true, role: 'group', 'aria-label': text.remove },
      h('p', {}, text.removeSure),
      h('div', { class: 'line' },
        h('button', { type: 'button', class: 'main', part: 'button', onclick: this.#onceUp(() => this.#remove()) }, text.removeYes),
        this.#link(text.removeNo, () => this.#leave())
      )
    )
    this.#who = h('span', { class: 'quiet' })
    this.#known = h('div', { class: 'links' }, this.#who,
      this.#link(text.changeName, () => this.#edit()),
      this.#link(text.someoneElse, () => this.#newPlayer())
    )
    this.#box = this.box(this.#result, this.#form, this.#sure, this.#known)
    this.#listen()
  }

  protected join(scores: Scores) {
    scores.addEventListener('change', this.#onChange)
    this.#show()
    // Whatever changes before it is first seen, or along with it, needs no animation.
    this.#settled = false
    requestAnimationFrame(() => requestAnimationFrame(() => { this.#settled = true }))
  }

  protected leave(scores: Scores) {
    this.#pressed.clear()
    this.#noKeysDown()
    scores.removeEventListener('change', this.#onChange)
  }

  /** How tall it is with the name form open, whether or not it is open now. */
  fullHeight(): number {
    const copy = this.#box.cloneNode(true) as HTMLElement
    const [result, form, sure, known] = copy.children as unknown as HTMLElement[]
    copy.className = 'box'
    copy.style.cssText = `position: absolute; visibility: hidden; width: ${this.#box.offsetWidth}px`
    result!.textContent ||= this.#text.askName
    form!.hidden = false
    sure!.hidden = known!.hidden = true
    this.#box.after(copy)
    const height = copy.offsetHeight
    copy.remove()
    return height
  }

  #onChange = () => {
    if (this.#sending) {
      this.#note = ''
      this.#undo = null
    }
    this.#render()
  }
  get #sending() {
    const { latest } = this.#scores
    return latest?.status === 'waiting' && latest.reason === 'sending'
  }

  #link(text: string, act: () => void) {
    return h('button', { type: 'button', class: 'link', part: 'link', onclick: this.#onceUp(act) }, text)
  }

  // Keys. Hiding the form while Enter is still down would send its repeats and its release to the game.

  #listen() {
    if (this.#listening) return
    this.#listening = true
    // Only the keys that press buttons. macOS never reports some releases, such as Caps Lock going
    // on or a key let go while Command is down, and waiting for one would leave the form stuck.
    this.addEventListener('keydown', (event) => {
      if (PRESSES.includes(event.key)) this.#pressed.add(event.key)
      if (event.key === 'Escape') this.#escape(event)
    })
    this.addEventListener('keyup', ({ key }) => {
      if (key === 'Meta') this.#pressed.clear()
      this.#pressed.delete(key)
      this.#noKeysDown()
    })
    this.addEventListener('focusout', () => {
      this.#pressed.clear()
      this.#noKeysDown()
    })
  }
  #noKeysDown() {
    if (this.#pressed.size === 0) this.#released?.()
  }
  #keysUp() {
    return this.#pressed.size === 0 ? undefined : new Promise<void>((resolve) => { this.#released = resolve })
  }
  // Waits for the key that pressed a button. Taps go straight through, since phones only open
  // the keyboard while a tap is being handled.
  #onceUp(act: () => void) {
    return async () => {
      if (this.#acting) return
      if (this.#pressed.size > 0) {
        this.#acting = true
        await this.#keysUp()
        this.#acting = false
      }
      act()
    }
  }

  // Never closes the dialog around the form. Closing the form instead would throw a first score away,
  // so then it only leaves the box.
  #escape(event: Event) {
    const inBox = this.shadowRoot!.activeElement === this.#input
    if (!inBox && !this.#asking) return
    event.preventDefault()
    const first = !this.#asking && !this.#scores.player && !this.#undo
    this.#onceUp(() => {
      if (!first) return this.#leave()
      this.#input.blur()
      letGo(this)
    })()
  }

  // Drawing

  #update({ editing = false, asking = false, note = '', undo = null }: { editing?: boolean; asking?: boolean; note?: string; undo?: (() => void) | null } = {}) {
    this.#editing = editing
    this.#asking = asking
    this.#note = note
    this.#undo = undo
    this.#render('')
    if (!editing && !asking) letGo(this)
  }

  // The box changes size smoothly, and whatever is new in it fades in.
  #render(problem = this.#problem.textContent!) {
    const parts = [this.#form, this.#sure, this.#known]
    const hidden = parts.map((part) => part.hidden)
    const said = this.#result.textContent
    const change = () => {
      if (this.#problem.textContent !== problem) this.#problem.textContent = problem
      this.#show()
    }
    if (!this.#settled) return change()
    glide(this.#box, change)
    parts.forEach((part, index) => hidden[index] && !part.hidden && fade(part))
    if (this.#result.textContent !== said && !this.#result.classList.contains('soon')) fade(this.#result)
  }

  // Everything is built once and then shown or hidden, so typing is never interrupted.
  #show() {
    const { latest, player, players } = this.#scores
    const text = this.#text
    const needsName = latest?.status === 'needs-name'
    // While a newer run is on its way, an open form stays open.
    const wanted = needsName || (this.#sending && !this.#form.hidden)
    const form = !this.#asking && ((!player && wanted) || this.#editing || this.#saving)

    const says = this.#note || this.#describe(latest)
    if (this.#result.textContent !== says) this.#result.textContent = says
    this.#result.classList.toggle('soon', !this.#note && this.#sending)
    this.#form.hidden = !form
    this.#sure.hidden = !this.#asking
    this.#known.hidden = !player || form || this.#asking
    this.#who.textContent = player ? fill(text.playingAs, { name: player.name }) : ''
    // Emptied rather than hidden: screen readers only announce changes to text that is already there.
    this.#box.classList.toggle('empty', !says && !form && !this.#asking && !player)

    this.#skip.textContent = player || this.#undo || !needsName ? text.cancel : text.skip
    this.#someoneElse.hidden = !player
    this.#forget.hidden = !player || !inside(this.#scores).canForget
    const others = players.flatMap(({ name, active }, index) => (name && !active ? [{ name, index }] : []))
    this.#others.hidden = others.length === 0
    const names = JSON.stringify(others)
    if (this.#others.dataset.names !== names) {
      this.#others.dataset.names = names
      this.#others.replaceChildren(
        h('span', { class: 'quiet' }, text.orPlayAs),
        ...others.map(({ name, index }) => this.#link(name, () => this.#switch(index)))
      )
    }
  }

  #describe(latest: RunResult | null): string {
    const { sending, askName, sentLater, offline, kept } = this.#text
    switch (latest?.status) {
      case 'needs-name':
        return askName
      case 'saved':
        return this.#ranks(latest.boards)
      case 'waiting':
        return latest.reason === 'sending' ? sending : sentLater
      case 'kept':
        return { offline, 'no-score': '', 'below-min': kept, skipped: kept, refused: kept }[latest.reason]
      default:
        return ''
    }
  }

  #ranks(boards: Record<string, Ranks>) {
    const { onBoard, rankToday, boardRankToday, newBest } = this.#text
    const ranked = Object.entries(boards).filter(([, { today }]) => today)
    const template = Object.keys(boards).length === 1 ? rankToday : boardRankToday
    const says = ranked.map(([id, { today }]) => fill(template, { board: this.#scores.boards[id]?.name ?? id, rank: rankText(today!) }))
    if (says.length === 0) says.push(onBoard)
    if (Object.values(boards).some((ranks) => ranks.newBest)) says.push(newBest)
    return says.join(' ')
  }

  // What the buttons do

  #edit() {
    this.#input.value = this.#scores.player?.name ?? ''
    this.#update({ editing: true })
    this.#input.focus() // they just asked for it
    this.#input.select()
  }

  #newPlayer() {
    const undo = this.#scores.newPlayer()
    this.#input.value = ''
    this.#update({ editing: true, undo })
    this.#input.focus()
  }

  #switch(index: number) {
    this.#scores.switchPlayer(index)
    this.#update()
  }

  #leave() {
    if (this.#undo) this.#undo()
    else if (!this.#scores.player) this.#scores.skip()
    this.#update()
  }

  async #submit(event: Event) {
    event.preventDefault()
    if (this.#saving) return
    this.#saving = true
    this.#save.setAttribute('aria-disabled', 'true')
    const answer = await this.#scores.setName(this.#input.value)
    await this.#keysUp()
    this.#saving = false
    this.#save.removeAttribute('aria-disabled')
    if (answer.ok) return this.#update()
    // Set again even if it is the same, so that it is read out again.
    glide(this.#box, () => { this.#problem.textContent = this.#wrong(answer) })
    fade(this.#problem)
  }

  #wrong({ reason }: NameResult & { ok: false }) {
    const { nameFormat, nameRefused, nameSlowDown, offline } = this.#text
    return { format: nameFormat, refused: nameRefused, 'slow-down': nameSlowDown, offline }[reason]
  }

  async #remove() {
    const answer = await this.#scores.forgetPlayer()
    this.#input.value = ''
    const { notRemoved, unlinked, removed } = this.#text
    this.#update({ note: !answer.ok ? notRemoved : answer.unlinked ? unlinked : removed })
  }
}
