/**
 * A server of its own between the page and the dev server, for the check that has to know what arrived after the page
 * has gone. It answers the To review list, notes the decisions in the order they came, and passes everything else on.
 *
 * A decision gets no answer: a page that closes cannot wait for one, and a quick answer would let the second send
 * follow the first and hide that it had waited.
 *
 * `page.route` cannot count these. It holds each request until this process has answered it, and Chromium drops some
 * of those it holds as their page goes away, though the app sent them all.
 */
import { createServer, request } from 'node:http'

/** `list` is what the card is answered with, and `decisions` what has been decided, oldest first. */
export async function startReviewServer(
  upstream,
  list,
) {
  const decisions = []
  const server = createServer((req, res) => {
    if (req.url.startsWith('/api/recommendations?')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      return res.end(JSON.stringify(list))
    }
    const [, decision] = /^\/api\/recommendations\/[^/?]+\/([^/?]+)$/.exec(req.url) ?? []
    if (decision) return decisions.push(decision)
    const onward = request(new URL(req.url, upstream), { method: req.method, headers: req.headers }, (from) => {
      res.writeHead(from.statusCode, from.headers)
      from.pipe(res)
    })
    // The dev server has gone, or the page that asked has.
    onward.on('error', () => res.destroy())
    req.pipe(onward)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    decisions,
    close: () => {
      server.closeAllConnections()
      return new Promise((resolve) => server.close(resolve))
    },
  }
}
