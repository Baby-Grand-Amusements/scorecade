// The owner's commands, such as: node mod.mjs recent
// They work on scores.db directly, also while the server is running.
import { createInterface } from 'node:readline/promises'
import { moderate } from '@scorecade/service/mod'
import { config, store } from './scores.mjs'

async function confirm(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await prompt.question(`${question} [y/N] `)
  prompt.close()
  return /^y(es)?$/i.test(answer.trim())
}

process.exitCode = await moderate(process.argv.slice(2), { config, store, confirm })
