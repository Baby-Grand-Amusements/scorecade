import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import type { ServiceConfig } from '@scorecade/service'
import { build, type BuildFailure, type BuildOptions } from 'esbuild'
import { checkConfig } from './config.ts'

export interface Settings {
  token: string
  accountId: string
  /** What the Worker and its database are called. */
  name: string
  /** An address of the developer's own, and its zone. Without them the service is on workers.dev. */
  domain: string | null
  zoneId: string | null
}

export interface Project {
  folder: string
  /** What is in .env. */
  settings(): Settings
  /** What is in scores.config.js. */
  config(): Promise<ServiceConfig>
  /** Makes dist/worker.js, and says which files it is made of. */
  bundle(): Promise<{ code: string; files: string[] }>
}

const CONFIG = 'scores.config.js'
const HEX = /^[0-9a-f]{32}$/
const HEX_MEANS = '32 of the characters 0-9 and a-f'

/** The folder that `init` made. */
export function openProject(place: string): Project {
  const folder = resolve(place)
  if (!existsSync(join(folder, CONFIG))) throw new Error(`There is no ${CONFIG} here. Run this in the folder that "npx @scorecade/cloudflare init" made.`)

  // One file with everything in it. Whatever Node.js can't read, such as a game's own TypeScript, is
  // turned into something it can.
  async function pack(name: string, options: BuildOptions) {
    try {
      const { outputFiles, metafile } = await build({
        ...options, absWorkingDir: folder, entryPoints: [name], bundle: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false, metafile: true, logLevel: 'silent'
      })
      return { code: outputFiles![0]!.text, files: Object.keys(metafile!.inputs).map((file) => resolve(folder, file)) }
    } catch (error) {
      const [first] = (error as BuildFailure).errors ?? []
      throw first ? new Error(`${first.location?.file ?? name}: ${first.text}${first.location ? ` (line ${first.location.line})` : ''}`) : error
    }
  }

  return {
    folder,

    settings() {
      let text: string
      try {
        text = readFileSync(join(folder, '.env'), 'utf8')
      } catch {
        throw new Error('There is no .env here yet. Copy .env.example to .env and fill in its first two lines.')
      }
      const env = parseEnv(text)
      const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: accountId = '', SCORES_NAME: name, SCORES_DOMAIN: domain, CLOUDFLARE_ZONE_ID: zoneId } = env
      if (!token) throw new Error('CLOUDFLARE_API_TOKEN is missing from .env. The README says how to make one.')
      if (!/^[\w.~+/=-]+$/.test(token)) throw new Error('CLOUDFLARE_API_TOKEN in .env has a character that no token has. Copy it again.')
      if (!HEX.test(accountId))
        throw new Error(`CLOUDFLARE_ACCOUNT_ID in .env needs to be ${HEX_MEANS}. It is in the address of your Cloudflare dashboard, after dash.cloudflare.com/.`)
      if (name && !/^[a-z0-9]([a-z0-9-]{0,52}[a-z0-9])?$/.test(name)) throw new Error('SCORES_NAME in .env needs to be lowercase letters, numbers and dashes.')
      if (domain && !/^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}$/.test(domain)) throw new Error('SCORES_DOMAIN in .env needs to be only a name, such as scores.example.com.')
      if (domain && !HEX.test(zoneId ?? '')) throw new Error(`CLOUDFLARE_ZONE_ID in .env needs to be ${HEX_MEANS}, because there is a SCORES_DOMAIN. It is on the domain's overview page.`)
      if (zoneId && !domain) throw new Error('There is a CLOUDFLARE_ZONE_ID in .env, but no SCORES_DOMAIN. Fill in both for an address of your own, or neither.')
      return { token, accountId, name: name || 'scorecade', domain: domain || null, zoneId: zoneId || null }
    },

    async config() {
      const { code } = await pack(CONFIG, { platform: 'node' })
      let config: ServiceConfig | undefined
      try {
        ;({ default: config } = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`))
      } catch (error) {
        throw new Error(`${CONFIG}: ${(error as Error)?.message ?? error}`)
      }
      if (!config) throw new Error(`${CONFIG} needs to export its settings, as in: export default { … }`)
      try {
        checkConfig(config)
      } catch (error) {
        throw new Error(`${CONFIG}: ${(error as Error).message.replace(/^Scorecade: /, '')}`)
      }
      return config
    },

    async bundle() {
      const packed = await pack('worker.js', { conditions: ['workerd', 'worker', 'browser'] })
      mkdirSync(join(folder, 'dist'), { recursive: true })
      writeFileSync(join(folder, 'dist/worker.js'), packed.code)
      return packed
    }
  }
}

/** What infra/variables.tf asks for, in the way OpenTofu finds it. */
export const variables = ({ accountId, name, domain, zoneId }: Settings): Record<string, string> => ({
  TF_VAR_account_id: accountId, TF_VAR_name: name, ...(domain && { TF_VAR_domain: domain }), ...(zoneId && { TF_VAR_zone_id: zoneId })
})
