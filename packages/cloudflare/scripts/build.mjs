// Makes dist/: the Worker's half, the command, and the types.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const { name, version, dependencies } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const banner = `/*! ${name} ${version} | MIT | github.com/dills122/scorecade */`
const options = {
  absWorkingDir: root, bundle: true, format: 'esm', target: 'es2022', charset: 'utf8', legalComments: 'none', outdir: 'dist',
  external: Object.keys(dependencies).flatMap((dependency) => [dependency, `${dependency}/*`])
}

rmSync(join(root, 'dist'), { recursive: true, force: true })
await Promise.all([
  // This half runs on Cloudflare, so nothing of Node.js may get into it.
  build({ ...options, platform: 'neutral', entryPoints: ['src/index.ts'], banner: { js: banner } }),
  build({ ...options, platform: 'node', entryPoints: ['src/cli.ts'], banner: { js: `#!/usr/bin/env node\n${banner}` } })
])
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript/package.json')), 'bin/tsc')
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' })
