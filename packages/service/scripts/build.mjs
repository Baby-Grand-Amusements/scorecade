// Makes dist/: one file for each export, with what they share in chunks, and the types.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const { name, version, dependencies, exports } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const files = Object.values(exports).flatMap(({ default: file }) => file ?? []).map((file) => /^\.\/dist\/(\w+)\.js$/.exec(file)[1])

rmSync(join(root, 'dist'), { recursive: true, force: true })
await build({
  absWorkingDir: root, bundle: true, splitting: true, format: 'esm', target: 'es2022', charset: 'utf8', legalComments: 'none',
  // Nothing else may stay outside. A module of one platform would fail here, and has no place in this package.
  platform: 'neutral', external: Object.keys(dependencies),
  entryPoints: files.map((file) => `src/${file}.ts`), outdir: 'dist', chunkNames: 'shared-[hash]',
  banner: { js: `/*! ${name} ${version} | MIT | github.com/dills122/scorecade */` }
})
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' })
