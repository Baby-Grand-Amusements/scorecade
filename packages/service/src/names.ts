import { DataSet, RegExpMatcher, englishDataset, englishRecommendedTransformers, pattern } from 'obscenity'
import { foldName, tidyName } from '../../scorecade/src/names.ts'
import type { ServiceConfig } from './types.ts'

// Words the English dataset leaves out or can't match. Letters other than b, e, g, l, o and s
// are written once: the matcher squeezes repeats before comparing, so "jizz" arrives as "jiz".
// `|` marks the edge of a word.
const BLOCK = [
  pattern`phuck`, pattern`phuk|`, pattern`biatch`, pattern`dumbass`, pattern`jackass`, pattern`buthole`,
  pattern`jiz`, pattern`milf`, pattern`|boner`, pattern`schlong`, pattern`scrotum`, pattern`rimjob`, pattern`bukake`,
  pattern`queef`, pattern`|clit|`, pattern`|clits|`, pattern`clitoris`, pattern`|nonce|`, pattern`|stfu|`,
  pattern`nazi|`, pattern`nazis|`, pattern`hitler`, pattern`himler`, pattern`goebbels`, pattern`swastika`,
  pattern`|spic|`, pattern`|spics|`, pattern`|coon|`, pattern`|coons|`, pattern`|gook`, pattern`|paki|`, pattern`|pakis|`,
  pattern`beaner`, pattern`wetback`, pattern`raghead`, pattern`towelhead`,
  pattern`|pedo|`, pattern`|pedos|`, pattern`pedophil`, pattern`paedo`, pattern`molest`,
  pattern`|kys|`, pattern`kilyourself`, pattern`killyourself`, pattern`kilurself`, pattern`killurself`,
  pattern`siegheil`, pattern`whitepower`, pattern`killjews`, pattern`killthejews`, pattern`gasjews`, pattern`gasthejews`,
  pattern`|hitier` // "hltler", once its l is read as an i
]

// Real words and names the dataset trips over.
const ALLOW = [
  'shiitake', 'pussycat', 'pussy cat', 'fukuoka', 'fukui', 'fagan', 'van dyke', 'vandyke', 'tit mouse', 'titmouse'
]

// Squeezing repeats would hide these, and digits here are not letters in disguise.
const EXACT = /k{3}|1488/i

// Whole names that could pass for the people who run the boards. "The Admin", "Adm1n" and "Admins 2" count too.
const OFFICIAL = ['admin', 'administrator', 'moderator', 'mod', 'owner', 'staff', 'official', 'support', 'support team', 'system']
// These do with any word beside them, as in "Site Admin".
const TITLES = ['admin', 'administrator', 'moderator', 'mod', 'staff', 'official']
const DIGITS: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's' }
const squeeze = (name: string) => foldName(name).replace(/[ _-]/g, '')
const withoutThe = (name: string) => name.replace(/^the/, '')
const asLetters = (name: string) => name.replace(/[01345]/g, (digit) => DIGITS[digit]!)
// A small L and a capital i look the same in many fonts.
const look = (name: string) => withoutThe(name).replaceAll('l', 'i')
function sounds(name: string, reserved: string[]) {
  const plain = squeeze(name)
  const bare = plain.replace(/\d+$/, '')
  const readings = [plain, bare, bare.replace(/s$/, '')].flatMap((text) => [text, asLetters(text)]).map(look)
  return reserved.some((word) => readings.includes(look(squeeze(word))))
}
const isReserved = (name: string, more: string[]) =>
  sounds(name, [...OFFICIAL, ...more]) || name.split(/[ _-]+/).some((word) => sounds(word, TITLES))

const words = new DataSet().addAll(englishDataset)
for (const term of BLOCK) words.addPhrase((phrase) => phrase.addPattern(term))
words.addPhrase((phrase) => ALLOW.reduce((all, term) => all.addWhitelistedTerm(term), phrase))
const matcher = new RegExpMatcher({ ...words.build(), ...englishRecommendedTransformers })

function isRude(name: string) {
  const spaced = name.replace(/[_-]/g, ' ')
  const joined = name.replace(/[ _-]/g, '')
  if (EXACT.test(joined)) return true
  // Without what is often put around a word, as in "xXwordXx" or "theword99". Not the start of "therapist".
  const bare = joined.replace(/^[\dx]+|[\dx]+$/gi, '').replace(/^the(?!rap)/i, '').replace(/^x+/i, '')
  // Every letter twice.
  const single = /^(?:(.)\1)+$/i.test(bare) ? bare.replace(/(.)\1/gi, '$1') : bare
  // The package reads 0, 1, 3, 4, 5, 6 and 7 as letters, but not these two.
  const letters = (text: string) => text.replaceAll('8', 'b').replaceAll('9', 'g')
  // Some use l for i, and q for g. An l beside an i is a real one, as in "flicker" or "sharklike".
  const lookalikes = (text: string) => letters(text).replace(/(?<!i)l(?!i)/gi, 'i').replace(/q/gi, 'g')
  return [spaced, joined, bare, single].flatMap((text) => [text, letters(text), lookalikes(text)]).concat(name)
    .some((text) => matcher.hasMatch(text))
}

/** The name to store, or null if it isn't allowed. Which rule it broke is never explained. */
export async function cleanName(input: unknown, { reservedNames = [], allowName }: Pick<ServiceConfig, 'reservedNames' | 'allowName'>) {
  const name = tidyName(input)
  if (!name || isReserved(name, reservedNames)) return null
  const allowed = allowName ? await allowName(name) : !isRude(name)
  return allowed ? { name, fold: foldName(name) } : null
}
