// Makes dist/: index.js for bundlers, scorecade.js for a plain <script>, and the types.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { build, transform } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const { name, version, homepage } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
// Bytes, gzipped.
const MOST = 17 * 1024
// Node.js from nodejs.org, as on GitHub, has a zip library of its own that makes this file up to 75 bytes bigger than
// others do, such as the one in Homebrew's. So those leave room, or a build that is fine here would fail there.
const ROOM = process.config.variables.node_shared_zlib ? 80 : 0

// esbuild leaves the insides of strings alone, so the styles in ours are made smaller here.
const smallerStyles = {
  name: 'smaller-styles',
  setup: ({ onLoad }) => onLoad({ filter: /elements\/\w+\.ts$/ }, async ({ path }) => {
    const code = readFileSync(path, 'utf8')
    const [whole, before, css] = /(const css = )`([^`]*)`/.exec(code) ?? []
    if (!whole) return
    const { code: small } = await transform(css, { loader: 'css', minify: true, target: 'es2022' })
    return { loader: 'ts', contents: code.replace(whole, () => before + JSON.stringify(small.trim())) }
  })
}

rmSync(join(root, 'dist'), { recursive: true, force: true })
const shared = {
  absWorkingDir: root, bundle: true, target: 'es2022', charset: 'utf8', legalComments: 'none', plugins: [smallerStyles],
  banner: { js: `/*! ${name} ${version} | MIT | ${homepage.replace(/^https:\/\//, '').replace(/#.*/, '')} */` }
}
await Promise.all([
  build({ ...shared, entryPoints: ['src/index.ts'], format: 'esm', outfile: 'dist/index.js' }),
  // Sets the global itself, because esbuild's way of naming one adds code that a plain script has no use for.
  build({
    ...shared, format: 'iife', minify: true, outfile: 'dist/scorecade.js',
    stdin: { contents: `import { createScores, ScoreError } from './src/index.ts'\nglobalThis.Scorecade = { createScores, ScoreError }`, resolveDir: root }
  })
])

// Games paste the plain script into their pages, so it can't hold anything their own build looks for.
const plain = readFileSync(join(root, 'dist/scorecade.js'), 'utf8')
const marker = /<\/script|@@\w+@@|__\w+__/i.exec(plain)
if (marker) throw new Error(`dist/scorecade.js contains ${marker[0]}`)
const size = gzipSync(plain).length
if (size > MOST - ROOM) throw new Error(`dist/scorecade.js is ${size} bytes gzipped, and ${MOST - ROOM} is the most it may be with this Node.js`)

const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' })
console.log(`dist/scorecade.js: ${size} of ${MOST - ROOM} bytes gzipped`)
