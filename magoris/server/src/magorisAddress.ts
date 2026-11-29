/**
 * Reading a Magoris address: where a project, or a task, an announcement or a
 * file in it, opens — `{site}/{workspace}/{project}[/{tab}[/{number}]]`.
 * Slack previews what people paste (`slack.ts`), and the agent tools take
 * what an agent is handed (`mcp/tools.ts`, ovsw/ai-business-os#203); both
 * read it here, so they agree on what one is.
 */

export type Address = {
  ws: string
  project: string
  kind: 'project' | 'task' | 'post' | 'file'
  number: number | null
  /* An address can name the thing by its id where the number goes, as the
     web app writes one when it does not know the number (`route.ts`). */
  id: string | null
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/i
const TABS = new Set(['tasks', 'posts', 'files', 'messages', 'activity', 'settings'])
const NUMBERED: Record<string, Address['kind']> = { tasks: 'task', posts: 'post', files: 'file' }
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * What an address points at, when it is one of `site`'s: http or https, the
 * site's own host or `www.` before it. A query and a fragment are never part
 * of it. `loose` is for an address an agent is handed rather than one Slack
 * shows: segments after the number are ignored rather than refused, and an
 * id may stand where the number goes.
 */
export function readAddress(raw: string, site: string | null, { loose = false }: { loose?: boolean } = {}): Address | null {
  if (!site) return null
  let u: URL
  try {
    u = new URL(raw.trim())
  } catch {
    return null
  }
  const home = new URL(site).hostname.toLowerCase()
  const host = u.hostname.toLowerCase()
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || (host !== home && host !== `www.${home}`)) return null
  const [ws, project, tab, n, more] = u.pathname.split('/').filter(Boolean)
  if (!ws || !project || !SLUG.test(ws) || !SLUG.test(project) || (more !== undefined && !loose)) return null
  const at = { ws, project, number: null, id: null }
  if (tab === undefined) return { ...at, kind: 'project' }
  if (n === undefined) return TABS.has(tab) ? { ...at, kind: 'project' } : null
  const kind = NUMBERED[tab]
  if (!kind) return null
  if (/^\d{1,9}$/.test(n)) return { ...at, kind, number: Number(n) }
  return loose && ID.test(n) ? { ...at, kind, id: n.toLowerCase() } : null
}
