/**
 * Whether what came back for a file of the app is that file. A host with no 404 page (Cloudflare Pages, for a single page
 * app) answers a file it does not have with the app's page and status 200. Kept as a script it would be served from then
 * on, online too, and the app would not start until the next deploy. Refusing it fails the install, and the worker that
 * is there, with its files, stays until the next attempt.
 */
export function isTheFile(
  address: string,
  answer: Pick<Response, 'status' | 'headers'>,
): boolean {
  if (answer.status !== 200) return false
  const isPage = (answer.headers.get('content-type') ?? '').includes('text/html')
  return !isPage || new URL(address).pathname.endsWith('.html')
}
