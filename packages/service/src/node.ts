import { MAX_BODY, type Service } from './service.ts'

// What is used of Node.js's own request and response. Express and the like pass the same ones.
export interface NodeRequest {
  method?: string
  url?: string
  headers: Record<string, string | string[] | undefined>
  socket: { remoteAddress?: string }
  readableEnded: boolean
  on(event: string, listener: (value: any) => void): unknown
}
export interface NodeResponse {
  writeHead(status: number, headers: Record<string, string>): unknown
  end(body?: string): unknown
}
type FromRequest = (request: NodeRequest) => string | string[] | null | undefined

const HEADERS = ['origin', 'authorization', 'user-agent'] // all that the service reads

// With one of these the connection is a proxy's, and everyone behind it would look like the same visitor.
const PROXIED = ['forwarded', 'x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'fly-client-ip']
const ofConnection: FromRequest = ({ headers, socket }) => (PROXIED.some((name) => headers[name]) ? null : socket.remoteAddress)

/**
 * The service as a listener for Node.js: `createServer(nodeHandler(service))`, or `app.use('/scores', nodeHandler(service))`.
 * Behind a proxy, say where the visitor's address is: `{ address: (request) => request.headers['x-real-ip'] }`.
 */
export function nodeHandler(service: Service, { address = ofConnection }: { address?: FromRequest } = {}) {
  let told = false
  function addressOf(request: NodeRequest) {
    try {
      return address(request) as string
    } catch (error) {
      if (!told) console.error('Scorecade: the address function of nodeHandler failed.', error)
      told = true
      return null
    }
  }
  return async (request: NodeRequest, response: NodeResponse): Promise<void> => {
    try {
      const { method = 'GET' } = request
      const headers = HEADERS.flatMap((name): [string, string][] => (typeof request.headers[name] === 'string' ? [[name, request.headers[name]]] : []))
      const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(request)
      const answer = await service.fetch(new Request(new URL(request.url!, 'http://localhost'), { method, headers, body }), { address: addressOf(request) })
      response.writeHead(answer.status, Object.fromEntries(answer.headers))
      response.end(await answer.text())
    } catch {
      // Something no browser sends, or the visitor left halfway.
      response.writeHead(400, {})
      response.end()
    }
  }
}

// Up to just over the limit, which is enough for the service to refuse it. The rest is thrown away as it comes.
const readBody = (request: NodeRequest & { body?: unknown }) =>
  new Promise<Blob | string>((resolve, reject) => {
    // A framework got to it first.
    if (request.readableEnded) return resolve(typeof request.body === 'string' ? request.body : JSON.stringify(request.body ?? null))
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    const done = () => resolve(new Blob(chunks))
    request.on('data', (chunk: Uint8Array<ArrayBuffer>) => {
      if (size > MAX_BODY) return
      chunks.push(chunk)
      size += chunk.length
      if (size > MAX_BODY) done()
    })
    request.on('end', done)
    request.on('error', reject)
    request.on('close', reject)
  })
