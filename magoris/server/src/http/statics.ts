import type { Context, Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'

/*
 * The built files, served from disk — the app's bundle, its icons, the
 * pages the build wrote — and the two guards in front of them, which hold
 * whatever the version of `@hono/node-server` underneath.
 *
 * `serveStatic` has decoded the path a second time, after the router
 * decoded it once (GHSA-rmxm-3fg6-px4f): a middleware that matches the
 * once-decoded path and a file found by the twice-decoded one can then
 * disagree about which address it was. The page's guard rails are added by
 * a middleware that leaves `/api`, `/auth` and `/ws` alone, so a file
 * reached through an address that starts with one of those would go out
 * without them.
 */

/**
 * Whether an address spells a dot, a slash, a backslash, a percent sign or
 * a nul in percent-encoding, or still has a `.` or `..` segment, or a
 * backslash — read from the address as sent, before anything decoded it.
 * Nothing the app links to is written that way (a slug is `[a-z0-9-]`, a
 * file is a number, a share token is base64url), and every way to make two
 * decoders disagree about a path is.
 */
export function oddPath(url: string): boolean {
  /* The query and the fragment go first, and a scheme counts only at the
     very start: `/%2e/app.js?next=http://x/` is a path with a query, not
     an address whose path begins after that `://`. */
  const bare = url.split(/[?#]/, 1)[0] ?? ''
  const absolute = /^[a-z][a-z\d+.-]*:\/\//i.exec(bare)
  const start = absolute ? bare.indexOf('/', absolute[0].length) : 0
  if (start < 0) return false
  const path = bare.slice(start)
  return /%(?:2e|2f|5c|25|00)/i.test(path) || /(?:^|\/)\.{1,2}(?:\/|$)/.test(path) || path.includes('\\')
}

/**
 * The files under `root`, behind both guards: an odd address is not found
 * before anything looks on disk, and every file found carries the page's
 * guard rails itself, from `headersFor`, whatever its address starts with.
 * The middleware that adds them by path still runs after, and writes the
 * same set or a narrower one for a page of the site.
 */
export function serveFiles(app: Hono<any>, root: string, headersFor: (c: Context) => Record<string, string>): void {
  app.use('/*', async (c, next) => {
    /* The address as it was sent, where the adapter kept it: by the time it
       is `c.req.url` a `%2e` or `.` segment is already folded away, so
       `/%2e/app.js` would read as `/app.js` here. */
    const sent = (c.env as { incoming?: { url?: string } } | undefined)?.incoming?.url
    if (!oddPath(c.req.url) && !(sent && oddPath(sent))) return next()
    return c.req.path.startsWith('/api/') ? c.json({ error: { code: 'not_found' } }, 404) : c.text('Not found', 404)
  })
  const files = serveStatic({ root })
  app.use('/*', async (c, next) => {
    /* Written on the answer the file came back as: a header set on the
       context while `serveStatic` builds its answer is not on it. */
    const found = await files(c, next)
    if (found instanceof Response) for (const [k, v] of Object.entries(headersFor(c))) found.headers.set(k, v)
    return found
  })
}
