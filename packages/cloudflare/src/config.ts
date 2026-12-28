import { createService, type ServiceConfig, type Store } from '@scorecade/service'

/** Throws what the service would say about these settings, without starting it. */
export function checkConfig(config: ServiceConfig): void {
  createService({ config, secret: '-'.repeat(32), store: { saveRun() {} } as unknown as Store })
}
