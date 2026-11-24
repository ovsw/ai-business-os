import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { parseEnv } from 'node:util'
import { inlineScripts, pageHeaders } from '../shared-schema/src/headers.js'

/*
 * Where the server is. The port a development server was given in
 * `.env.dev`, when there is one; `PORT` in the shell wins, and 8787 is what
 * the server takes when nobody said. Fixed at 8787, this proxy sent a
 * developer's every call to whatever else stood there — on a machine with
 * the app installed, the installed app and its database. The built app the
 * browser tests run against does not read the file: `pnpm check` starts its
 * own server, on `PORT` or 8787.
 */
const devEnv = new URL('../.env.dev', import.meta.url)
const devPort = existsSync(devEnv) ? parseEnv(readFileSync(devEnv, 'utf8')).PORT : undefined
const shipped = `http://localhost:${process.env.PORT ?? 8787}`
const developed = `http://localhost:${process.env.PORT ?? devPort ?? 8787}`

// Proxy to the server so that there is no CORS and cookies and headers behave
// the same as they do in production behind one domain.
const proxyTo = (api: string) => ({
  '/api': api,
  '/ws': { target: api.replace('http', 'ws'), ws: true },
  '/auth': api,
  /* An agent signing in from elsewhere, and its MCP server — the page that
     asks, `/oauth/authorize`, is the app's and not proxied. */
  '/oauth/register': api,
  '/oauth/token': api,
  '/.well-known/oauth': api,
  '/mcp': api,
  /* A board's own MCP server; the board's page is the app's. */
  '^/b/[0-9A-Za-z]+/mcp$': api,
  /* The link at the foot of a digest — `docs/specs/notifications.md`. */
  '/digest/off': api,
  /* A room's incoming webhooks, at the address its settings show. */
  '/hooks/rooms': api,
})

/*
 * The headers production sends, on the built app the browser tests run
 * against — so a policy that would refuse something the app does fails a
 * test here instead of a page in production. `shared-schema/src/headers.ts`.
 */
function guarded(): Record<string, string> {
  try {
    const page = readFileSync(new URL('./dist/index.html', import.meta.url), 'utf8')
    return pageHeaders({
      scriptHashes: inlineScripts(page).map((s) => `sha256-${createHash('sha256').update(s).digest('base64')}`),
      production: false,
    })
  } catch {
    return {}
  }
}

/*
 * Your own server's page is the app's alone.
 * What a link to usetuff.com unfurls as — its headline, its
 * price, its picture — and Safari's offer of the App Store app, which talks
 * only to usetuff.com, are the site's. A tree without `cloud/` is the
 * community edition, and they come out of `index.html` here, as `pnpm web`
 * serves it and as it is built; the service's page is left as written.
 */
const service = existsSync(new URL('./src/cloud', import.meta.url))
function ownServerPage(): Plugin {
  return {
    name: 'own-server-page',
    transformIndexHtml: (html) =>
      service
        ? html
        : html
            .replace(/[ \t]*<meta (?:property="og:[^"]*"|name="twitter:[^"]*"|name="apple-itunes-app")[^>]*>\n?/g, '')
            .replace(/<meta name="description" content="[^"]*"/, '<meta name="description" content="Tasks, chat and docs for a team and its AI agents."'),
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), ownServerPage()],
  server: { port: 5180, proxy: proxyTo(developed) },
  /*
   * The built app, on the same port and behind the same proxy.
   *
   * The browser tests ran against the dev server, which is also compiling
   * modules on demand and holding an HMR socket while it answers every API
   * call. On a slow machine that surface gives way: CI logged twenty
   * `ECONNRESET`s from the proxy and twenty-three tests failed waiting on
   * requests that never came back. Tests of what ships should run against
   * what ships.
   */
  preview: { port: 5180, proxy: proxyTo(shipped), headers: guarded() },
})
