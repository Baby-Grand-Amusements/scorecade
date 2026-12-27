import { readFileSync } from 'node:fs'

const text = readFileSync(new URL('../../README.md', import.meta.url), 'utf8')

/** The README's code blocks, so that tests can prove they work. */
export const blocks = [...text.matchAll(/^```(\w+)\n(.*?)^```/gms)].map(([, language, code]) => ({ language: language!, code: code! }))
export const blocksIn = (language: string) => blocks.filter((block) => block.language === language).map(({ code }) => code)
export const readme = text
