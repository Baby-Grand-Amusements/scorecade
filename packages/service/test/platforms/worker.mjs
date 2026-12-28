// For Cloudflare's runtime. d1-store is the example in the README.
import { d1Store } from 'd1-store'
import { visit } from './visit.mjs'

export default {
  async fetch(request, { DB }) {
    const empty = async () => {
      await DB.batch(['people', 'browsers', 'connections', 'bests', 'runs'].map((table) => DB.prepare(`DELETE FROM ${table}`)))
      return d1Store(DB)
    }
    try {
      return new Response(await visit(empty))
    } catch (error) {
      return new Response(String(error?.stack ?? error), { status: 500 })
    }
  }
}
