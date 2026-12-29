import { type Scores, inside, isSending } from '../client.ts'
import { fill, type Text } from '../text.ts'
import type { NameResult, Ranks, RunResult } from '../types.ts'
import { fade, glide, h, heightOf, letGo, rankText, ScoresElement } from './dom.ts'

const PRESSES = ['Enter', ' ', 'Escape']
const LONGEST_PRESS_MS = 5_000

// <score-entry game="…" compact> shows how the last run did, and asks for a name when one is needed.
export class ScoreEntry extends ScoresElement {
  static observedAttributes = ['game', 'compact']

  #scores!: Scores
  #text!: Text
  #box!: HTMLElement
  #result!: HTMLElement
  #form!: HTMLElement
  #label!: HTMLElement
  #line!: HTMLElement
  #links!: HTMLElement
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
  #saving: Promise<void> | null = null
  #name: string | undefined // of the player that all this is about
  #settled = false // it has been on screen for a moment, so changes should be smooth
  #undo: (() => void) | null = null // takes back "Someone else playing?" until they play or choose a name
  #note = '' // the last thing done here, shown until the next run

  #pressed = new Set<string>()
  #released: (() => void)[] = []
  #acting = false // a button was pressed that has to wait
  #code = '' // of the key pressed last in here, while it is down

  protected build(scores: Scores) {
    const { text, onDevice } = inside(scores)
    const { nameFormat, nameRefused, nameSlowDown, offline } = text
    this.#scores = scores
    this.#text = text
    this.#editing = this.#asking = false
    this.#undo = null
    this.#note = ''
    this.#result = h('p', { part: 'message result', role: 'status', 'aria-live': 'polite' })
    this.#input = h('input', {
      id: 'name', part: 'input', type: 'text', maxlength: 16, autocomplete: 'off', autocapitalize: 'off',
      autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-describedby': 'rule problem'
    })
    this.#problem = h('p', { id: 'problem', part: 'message problem', role: 'status', 'aria-live': 'polite' })
    this.#save = h('button', { type: 'submit', class: 'main', part: 'button' }, text.save)
    this.#others = h('div', { class: 'links' })
    this.#skip = this.#link(text.skip, () => this.#leave())
    this.#someoneElse = this.#link(text.someoneElse, () => this.#newPlayer())
    this.#forget = this.#link(text.remove, () => this.#update({ asking: true }))
    this.#form = h('form', { part: 'form', hidden: true, novalidate: true, onsubmit: (event) => this.#submit(event) },
      this.#label = h('label', { for: 'name', part: 'label' }, text.nameLabel),
      this.#line = h('div', { class: 'line' }, this.#input, this.#save),
      h('div', { class: 'note' }, this.#problem, h('p', { id: 'rule', class: 'quiet small', part: 'hint' }, onDevice ? text.nameOnDevice : text.namePublic),
        ...(onDevice ? [nameFormat] : [nameFormat, nameRefused, nameSlowDown, offline]).map((says) => h('p', { class: 'spare', part: 'message problem' }, says))),
      this.#others,
      this.#links = h('div', { class: 'links' }, this.#someoneElse, this.#forget)
    )
    this.#sure = h('div', { class: 'sure', hidden: true, role: 'group', 'aria-label': text.remove },
      h('p', {}, text.removeSure),
      h('div', { class: 'line' },
        h('button', { type: 'button', class: 'main', part: 'button', onclick: this.#onceUp(() => this.#remove()) }, text.removeYes),
        this.#link(text.removeNo, () => this.#leave())
      )
    )
    this.#who = h('span', { class: 'quiet', part: 'player' })
    this.#known = h('div', { class: 'links' }, this.#who,
      this.#link(text.changeName, () => this.#edit()),
      this.#link(text.someoneElse, () => this.#newPlayer())
    )
    this.#box = this.box(this.#result, this.#form, this.#sure, this.#known)
  }

  protected join(scores: Scores) {
    scores.addEventListener('change', this.#onChange)
    this.changed()
    // Whatever changes before it is first seen, or along with it, needs no animation.
    this.#settled = false
    requestAnimationFrame(() => requestAnimationFrame(() => { this.#settled = true }))
  }

  protected changed() {
    this.#arrange()
    this.#show()
  }

  // Compact, the way out is next to Save, and the label is where the name will be.
  get #compact() {
    return this.hasAttribute('compact')
  }
  #arrange() {
    const compact = this.#compact
    if (compact) this.#line.append(this.#skip)
    else this.#links.prepend(this.#skip)
    this.#label.classList.toggle('sr', compact)
    if (compact) this.#input.placeholder = this.#text.nameHere
    else this.#input.removeAttribute('placeholder')
  }

  protected leave(scores: Scores) {
    this.#allUp()
    scores.removeEventListener('change', this.#onChange)
  }

  /**
   * How tall it is with the name form open, whether or not it is open now. Without the names of other players,
   * or a panel that fits its place perfectly wouldn't any more once a family has played.
   * Compact, that is only for someone who will be asked for a name. For others it opens if they want it to.
   */
  fullHeight(): number {
    // Nobody without a name can open it after a round without a score.
    const { latest, player } = this.#scores
    if (this.empty ? latest : this.#compact && (player || (latest && !this.#sending && latest.status !== 'needs-name'))) return 0
    // Or with what it says to a player, if that wraps and is taller. A name can have 16 letters.
    return Math.max(...[true, false].map((asks) => heightOf(this.#box, (copy) => {
      const [result, form, sure, known] = copy.children as unknown as HTMLElement[]
      copy.className = 'box'
      result!.textContent ||= this.#text.askName
      known!.firstElementChild!.textContent = fill(this.#text.playingAs, { name: 'n'.repeat(16) })
      form!.hidden = !asks
      const links = form!.lastElementChild as HTMLElement
      if (!this.#compact) {
        links.hidden = false
        links.firstElementChild!.textContent = this.#text.cancel // as it says once they have a name
        for (const link of links.children) (link as HTMLElement).hidden = false
      }
      ;(links.previousElementSibling as HTMLElement).hidden = true
      known!.hidden = asks
      sure!.hidden = true
    })))
  }

  /** It has nothing to say. */
  get empty() {
    return this.#box.classList.contains('empty')
  }
  /** How tall it is by itself, however tall its place is. */
  ownHeight = () => heightOf(this.#box)

  #onChange = () => {
    if (!this.#sending) return this.#render()
    this.#note = ''
    this.#undo = null
    this.#render('')
  }
  get #sending() {
    return isSending(this.#scores.latest)
  }

  #link(text: string, act: () => void) {
    return h('button', { type: 'button', class: 'link', part: 'link', onclick: this.#onceUp(act) }, text)
  }

  // Keys. Hiding the form while Enter is still down would send its repeats and its release to the game.

  constructor() {
    super()
    // Only the keys that press buttons. macOS never reports some releases, such as Caps Lock going
    // on or a key let go while Command is down, and waiting for one would leave the form stuck.
    this.addEventListener('keydown', (event) => {
      const { key, code, repeat } = event
      if (!repeat) this.#code = code
      else if (code !== this.#code && key.length === 1) event.preventDefault() // a letter still down from play
      if (PRESSES.includes(key)) this.#pressed.add(key)
      if (key === 'Escape') this.#escape(event)
    })
    this.addEventListener('keyup', ({ key, code }) => {
      if (key === 'Meta') this.#pressed.clear()
      this.#pressed.delete(key)
      if (code === this.#code) this.#code = ''
      this.#noKeysDown()
    })
    this.addEventListener('focusout', this.#allUp)
  }
  #allUp = () => {
    this.#pressed.clear()
    this.#code = ''
    this.#noKeysDown()
  }
  #noKeysDown() {
    if (this.#pressed.size === 0) this.#released.splice(0).forEach((go) => go())
  }
  // A game may keep a release to itself, so it doesn't wait forever.
  #keysUp() {
    if (this.#pressed.size === 0) return
    return new Promise<void>((resolve) => {
      const timer = setTimeout(this.#allUp, LONGEST_PRESS_MS)
      this.#released.push(() => {
        clearTimeout(timer)
        resolve()
      })
    })
  }
  // Waits for the key that pressed a button, and for a name that is being saved. Other taps go straight through,
  // since phones only open the keyboard while a tap is being handled.
  #onceUp(act: () => void) {
    return async () => {
      if (this.#acting) return
      if (this.#pressed.size > 0 || this.#saving) {
        this.#acting = true
        await this.#keysUp()
        await this.#saving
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
    if (editing || asking) return
    // Safari leaves the keyboard with what is hidden now, so the next letters would go into the box.
    ;(this.shadowRoot!.activeElement as HTMLElement | null)?.blur()
    letGo(this)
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
    if (this.#saving) return
    const { latest, player, players } = this.#scores
    const text = this.#text
    // Someone else plays now, perhaps because the game says so. What was typed here wasn't about them.
    if (player?.name !== this.#name) {
      this.#name = player?.name
      this.#editing = this.#asking = false
      this.#undo = null
      this.#input.value = ''
    }
    const needsName = latest?.status === 'needs-name'
    // While a newer run is on its way, an open form stays open.
    const wanted = needsName || (this.#sending && !this.#form.hidden)
    const form = !this.#asking && ((!player && wanted) || this.#editing)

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
    this.#links.hidden = this.#compact && !player
    this.#forget.hidden = !player || !inside(this.#scores).canForget
    const others = players.flatMap(({ name, active }, index) => (name && !active ? [[name, index] as const] : []))
    this.#others.hidden = others.length === 0
    const names = JSON.stringify(others)
    if (this.#others.dataset.names !== names) {
      this.#others.dataset.names = names
      this.#others.replaceChildren(
        h('span', { class: 'quiet' }, text.orPlayAs),
        ...others.map((other) => this.#link(other[0], () => this.#switch(...other)))
      )
    }
  }

  #describe(latest: RunResult | null): string {
    const { sending, askName, sentLater, kept } = this.#text
    switch (latest?.status) {
      case 'needs-name':
        return askName
      case 'saved':
        return this.#ranks(latest.boards)
      case 'waiting':
        return latest.reason === 'sending' ? sending : sentLater
      case 'kept':
        return latest.reason === 'no-score' ? '' : kept // why, if the storage is down, is on the board
      default:
        return ''
    }
  }

  #ranks(boards: Record<string, Ranks>) {
    const { onBoard, rankToday, boardRankToday, newBest } = this.#text
    const ranked = Object.entries(boards).filter(([, { today }]) => today)
    const template = Object.keys(boards).length === 1 ? rankToday : boardRankToday
    // Right after the board that it is about.
    const says = ranked.flatMap(([id, ranks]) =>
      [fill(template, { board: this.#scores.boards[id]?.name ?? id, rank: rankText(ranks.today!) }), ranks.newBest && newBest])
    if (says.length === 0) says.push(onBoard, Object.values(boards).some((ranks) => ranks.newBest) && newBest)
    return says.filter(Boolean).join(' ')
  }

  // What the buttons do

  #edit() {
    this.#input.value = this.#scores.player?.name ?? ''
    this.#update({ editing: true })
    this.#input.focus() // they just asked for it
    this.#input.select()
  }

  // A score that is already saved isn't theirs, and they may well think so: the button is right below it.
  #newPlayer() {
    const { player, latest } = this.#scores
    this.#name = undefined // so that the form stays open
    const undo = this.#scores.newPlayer()
    this.#input.value = ''
    const stays = player && latest?.status === 'saved' && !this.#scores.latest
    this.#update({ editing: true, undo, note: stays ? fill(this.#text.staysWith, { name: player.name }) : '' })
    this.#input.focus()
  }

  // They may have another place in the list by now, if a name was being saved. Two can have the same one.
  #switch(name: string, index: number) {
    this.#together((scores) => {
      const names = scores.players.map((player) => player.name)
      scores.switchPlayer(names[index] === name ? index : names.indexOf(name))
    }, () => this.#update())
  }

  #leave() {
    if (this.#undo) this.#undo()
    else if (!this.#scores.player) this.#scores.skip()
    this.#update()
  }

  #submit(event: Event) {
    event.preventDefault()
    const input = this.#input
    this.#together((scores) => scores.setName(input.value), (answer) => {
      if (answer.ok) return this.#update()
      // Set again even if it is the same, so that it is read out again.
      glide(this.#box, () => {
        this.#show()
        this.#problem.textContent = this.#wrong(answer)
      })
      fade(this.#problem)
    })
  }

  // The form stays as it is until the boards are up to date as well, so that all of it changes in the same frame.
  #together<T>(change: (scores: Scores) => T | Promise<T>, done: (answer: T) => void) {
    const scores = this.#scores
    this.#saving ??= (async () => {
      await this.#keysUp()
      this.#save.setAttribute('aria-disabled', 'true')
      const answer = await change(scores)
      await inside(scores).shown()
      await this.#keysUp()
      this.#saving = null
      this.#save.removeAttribute('aria-disabled')
      done(answer)
    })()
  }

  #wrong({ reason }: NameResult & { ok: false }) {
    const { nameFormat, nameRefused, nameSlowDown, offline } = this.#text
    return { format: nameFormat, refused: nameRefused, 'slow-down': nameSlowDown, offline }[reason]
  }

  async #remove() {
    const answer = await this.#scores.forgetPlayer()
    const { notRemoved, unlinked, removed } = this.#text
    this.#update({ note: !answer.ok ? notRemoved : answer.unlinked ? unlinked : removed })
  }
}
