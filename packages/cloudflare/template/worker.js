// The scoring service with your settings. It rarely needs a change.
import { createWorker } from '@scorecade/cloudflare'
import config from './scores.config.js'

export default createWorker(config)
