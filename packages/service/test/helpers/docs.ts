import { readFileSync } from 'node:fs'

const read = (path: string) => {
  const text = readFileSync(new URL(path, import.meta.url), 'utf8')
  const blocks = [...text.matchAll(/^```(\w+)\n(.*?)^```/gms)].map(([, language, code]) => ({ language: language!, code: code! }))
  return { text, blocks, blocksIn: (language: string) => blocks.filter((block) => block.language === language).map(({ code }) => code) }
}
export const readme = read('../../README.md')
export const api = read('../../../../docs/api.md')
