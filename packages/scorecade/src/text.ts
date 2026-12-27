import { isObject, mistake } from './boards.ts'

/** Every word the components show. Change any of it with the `text` option. Keep the gaps, such as `{score}`. */
export const TEXT = {
  today: 'Today',
  week: 'Week',
  all: 'All time',
  periods: 'Period',
  boards: 'Board',
  rank: 'Rank',
  player: 'Player',
  score: 'Score',
  you: 'you',
  loading: 'Loading scores…',
  empty: 'No scores yet. Be the first!',
  offline: 'Scores are napping. Your best still counts here.',
  yourBest: 'Your best: {score}',

  sending: 'Sending your score…',
  askName: 'Nice run! Want it on the board?',
  rankToday: "You're #{rank} today.",
  boardRankToday: '{board}: #{rank} today.',
  onBoard: "You're on the board.",
  newBest: 'New best!',
  sentLater: 'Saved on this device. It will be sent later.',
  kept: 'This score stays on this device.',

  nameLabel: 'Your name on the board',
  namePublic: "Everyone can see this. Don't use your full name.",
  nameOnDevice: 'Names stay on this device.',
  nameFormat: 'Use 2 to 16 letters from A to Z. Spaces, - and _ are fine, and up to 6 numbers.',
  nameRefused: 'Try a different name.',
  nameSlowDown: 'Wait a moment, then try again.',
  save: 'Save',
  skip: 'Skip',
  cancel: 'Cancel',
  playingAs: 'Playing as {name}',
  changeName: 'Change name',
  someoneElse: 'Someone else playing?',
  orPlayAs: 'Or play as',

  remove: 'Remove my scores',
  removeSure: 'Remove your name and all your scores?',
  removeYes: 'Remove',
  removeNo: 'Keep them',
  removed: 'Your scores are removed.',
  notRemoved: 'Scores are napping, so nothing was removed. Try again later.',
  unlinked: 'This device is unlinked. The scores stay with the device that first used the name.'
}

export type Text = { [Key in keyof typeof TEXT]: string }

export function readText(input: unknown): Text {
  if (input === undefined) return TEXT
  if (!isObject(input)) throw mistake(`text needs to be a list of wordings, such as { empty: 'No scores yet' }.`)
  for (const [key, value] of Object.entries(input)) {
    if (!Object.hasOwn(TEXT, key)) throw mistake(`text has no wording called "${key}". It can have: ${Object.keys(TEXT).join(', ')}.`)
    if (typeof value !== 'string') throw mistake(`text "${key}" needs to be a string.`)
  }
  return { ...TEXT, ...input }
}

export const fill = (template: string, values: Record<string, string>) =>
  template.replace(/\{(\w+)\}/g, (gap, name: string) => values[name] ?? gap)
