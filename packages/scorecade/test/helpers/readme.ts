import { readFileSync } from 'node:fs'

const read = (path: string) => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8')
export const GUIDES = ['results-screen', 'styling', 'sharing', 'reference'].map((name) => `docs/${name}.md`)

/** The README and the guides it leads to. */
export const docs = ['packages/scorecade/README.md', ...GUIDES].map(read).join('\n')
/** Their code blocks, or those of one page, so that tests can prove they work. */
export const blocksIn = (language: string, text = docs) =>
  [...text.matchAll(/^```(\w+)\n(.*?)^```/gms)].filter((block) => block[1] === language).map((block) => block[2]!)
export const readme = read('packages/scorecade/README.md')
export const frontPage = read('README.md')
