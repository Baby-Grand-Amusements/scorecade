// A scoring service on Node.js.
//
//   echo "SCORES_SECRET=$(openssl rand -hex 32)" >> .env
//   npm run dev       while working on your game: pages on localhost may use it too
//   npm start         for real
import { createServer } from 'node:http'
import { createService } from '@scorecade/service'
import { nodeHandler } from '@scorecade/service/node'
import { config, store } from './scores.mjs'

const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT ?? 8787)
const service = createService({ config, store, dev, secret: process.env.SCORES_SECRET })

// Behind a proxy or on a host, the visitor's address is in a header, and nothing is saved until you say which:
// nodeHandler(service, { address: (request) => request.headers['x-real-ip'] })
// Then also listen with .listen(port, '127.0.0.1', …), so that nobody gets around the proxy and writes that header.
createServer(nodeHandler(service)).listen(port, () => console.log(`Scores at http://localhost:${port}`))

const cleanUp = () => service.cleanup().catch(console.error)
cleanUp()
setInterval(cleanUp, 86_400_000) // once a day
