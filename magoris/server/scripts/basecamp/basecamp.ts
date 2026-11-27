/**
 * One Basecamp project, read whole for the copy into Magoris.
 *
 * Only reads: every request here is a GET. What is read is what the copy
 * takes — open to-dos with their lists, open cards with their columns and
 * steps, message board posts, documents and uploaded files, each with its
 * comments — and nothing it leaves behind: no completed to-dos or cards, no
 * Campfire, no schedule.
 */

export type BcComment = { id: number; url: string; author: string; at: string; html: string }
type Written = { id: number; url: string; author: string; at: string; html: string; comments: BcComment[] }
export type BcTodo = Written & {
  title: string
  list: string
  group: string | null
  due_on: string | null
  assignees: string[]
}
export type BcStep = { title: string; done: boolean; due_on: string | null; assignees: string[] }
export type BcCard = Written & {
  title: string
  table: string
  column: string
  kind: 'triage' | 'not_now' | 'column'
  due_on: string | null
  assignees: string[]
  steps: BcStep[]
}
export type BcMessage = Written & { title: string; category: string | null; board: string }
export type BcDocument = Written & { title: string; folder: string[] }
export type BcUpload = Written & { filename: string; download: string; content_type: string; size: number; folder: string[] }
export type BcProject = {
  id: number
  url: string
  name: string
  description: string | null
  todos: BcTodo[]
  cards: BcCard[]
  messages: BcMessage[]
  documents: BcDocument[]
  uploads: BcUpload[]
  /** Every folder, as its path from the top of Docs & Files. */
  folders: string[][]
}

/** A page of Basecamp's answer and the address of the next, if any. */
export type Page = { json: unknown; next: string | null }
export type BasecampApi = { get: (url: string) => Promise<Page> }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** An https address of Basecamp's own, the only kind the token is sent to. */
export function isBasecamp(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && /(^|\.)basecamp(api)?\.com$/.test(u.hostname)
  } catch {
    return false
  }
}

/**
 * Basecamp's API with a token, a page at a time. A token that has run out
 * mid-copy is asked for again once (`token(true)`); Basecamp's "too many"
 * is waited out.
 */
export function basecampApi(
  token: (fresh?: boolean) => Promise<string>,
  userAgent: string,
): BasecampApi & {
  download: (url: string, max: number) => Promise<{ bytes: ArrayBuffer; type: string } | 'too_big' | null>
} {
  const ask = async (url: string): Promise<Response> => {
    for (let tries = 0, renewed = false; ; tries++) {
      /* The token goes to Basecamp only: a file's address is whatever its
         writer's text says, and a client's comment is not to collect it. */
      const ours = isBasecamp(url)
      const r = await fetch(url, {
        headers: { ...(ours ? { authorization: `Bearer ${await token(renewed)}` } : {}), 'user-agent': userAgent },
      })
      if (r.status === 401 && ours && !renewed) {
        renewed = true
        await r.body?.cancel().catch(() => {})
        continue
      }
      if ((r.status === 429 || r.status >= 500) && tries < 6) {
        await r.body?.cancel().catch(() => {})
        await sleep((Number(r.headers.get('retry-after')) || 2 ** tries) * 1000)
        continue
      }
      return r
    }
  }
  return {
    async get(url) {
      const r = await ask(url)
      if (!r.ok) throw new Error(`Basecamp answered ${r.status} for ${url}`)
      const next = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get('link') ?? '')?.[1] ?? null
      return { json: await r.json(), next }
    },
    async download(url, max) {
      /* Only Basecamp's own files: an address in someone's text is not fetched from the machine running the copy. */
      if (!isBasecamp(url)) return null
      const r = await ask(url)
      if (!r.ok) {
        await r.body?.cancel().catch(() => {})
        return null
      }
      if (Number(r.headers.get('content-length') ?? 0) > max) {
        await r.body?.cancel().catch(() => {})
        return 'too_big'
      }
      /* Counted as it comes, so a file with no length given stops at the ceiling, not in memory. */
      const parts: Uint8Array[] = []
      let size = 0
      if (r.body) {
        const reader = r.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > max) {
            await reader.cancel().catch(() => {})
            return 'too_big'
          }
          parts.push(value)
        }
      }
      const bytes = new Uint8Array(size)
      let at = 0
      for (const part of parts) {
        bytes.set(part, at)
        at += part.byteLength
      }
      return { bytes: bytes.buffer, type: r.headers.get('content-type') ?? 'application/octet-stream' }
    },
  }
}

/** A Basecamp project's address, as its account and project. */
export function projectAddress(link: string): { account: string; project: string } | null {
  const m = /^https:\/\/(?:3\.basecamp\.com|app\.basecamp\.com|3\.basecampapi\.com)\/(\d+)\/(?:projects|buckets)\/(\d+)/.exec(link.trim())
  return m ? { account: m[1]!, project: m[2]! } : null
}

type Json = Record<string, unknown>
type Person = { name?: string }
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v) || 0)
const nameOf = (p: unknown): string => str((p as Person | null)?.name) || 'someone'
const names = (ps: unknown): string[] => (Array.isArray(ps) ? ps.map(nameOf) : [])

/** Every page of a list. */
async function all(api: BasecampApi, url: string): Promise<Json[]> {
  const out: Json[] = []
  for (let next: string | null = url; next; ) {
    const page: Page = await api.get(next)
    if (Array.isArray(page.json)) out.push(...(page.json as Json[]))
    next = page.next
  }
  return out
}

async function commentsOf(api: BasecampApi, r: Json): Promise<BcComment[]> {
  const count = num(r.comments_count ?? r.comment_count)
  const url = str(r.comments_url)
  if (!count || !url) return []
  return (await all(api, url))
    .map((c) => ({ id: num(c.id), url: str(c.app_url), author: nameOf(c.creator), at: str(c.created_at), html: str(c.content) }))
    .sort((a, b) => a.at.localeCompare(b.at))
}

async function written(api: BasecampApi, r: Json, html: unknown): Promise<Written> {
  return {
    id: num(r.id),
    url: str(r.app_url),
    author: nameOf(r.creator),
    at: str(r.created_at),
    html: str(html),
    comments: await commentsOf(api, r),
  }
}

const KIND: Record<string, BcCard['kind']> = { 'Kanban::Triage': 'triage', 'Kanban::NotNowColumn': 'not_now' }

/**
 * The whole project. `say` is told what is being read, for a long one.
 */
export async function readProject(
  api: BasecampApi,
  account: string,
  project: string,
  say: (s: string) => void = () => {},
): Promise<BcProject> {
  const base = `https://3.basecampapi.com/${account}`
  const p = (await api.get(`${base}/projects/${project}.json`)).json as Json
  const dock = ((p.dock as Json[] | undefined) ?? []).filter((d) => d.enabled)
  const out: BcProject = {
    id: num(p.id),
    url: str(p.app_url),
    name: str(p.name),
    description: str(p.description) || null,
    todos: [],
    cards: [],
    messages: [],
    documents: [],
    uploads: [],
    folders: [],
  }

  for (const d of dock.filter((d) => d.name === 'todoset')) {
    say(`Reading the to-dos (${str(d.title)})`)
    const set = (await api.get(str(d.url))).json as Json
    /* To-dos of no list, kept on the to-do set itself, go first, under its
       name; then each list, and each of its groups. */
    const lists: Json[] = [{ title: str(set.title) || str(d.title) || 'To-dos', todos_url: str(set.todos_url) }]
    lists.push(...(await all(api, str(set.todolists_url))))
    const seen = new Set<number>()
    for (const list of lists) {
      const parts: { url: string; group: string | null }[] = [{ url: str(list.todos_url), group: null }]
      if (list.groups_url) for (const g of await all(api, str(list.groups_url))) parts.push({ url: str(g.todos_url), group: str(g.title) })
      for (const { url, group } of parts.filter((x) => x.url)) {
        for (const t of await all(api, url)) {
          if (t.completed || seen.has(num(t.id))) continue
          seen.add(num(t.id))
          out.todos.push({
            ...(await written(api, t, t.description)),
            title: str(t.content) || 'Untitled to-do',
            list: str(list.title),
            group,
            due_on: str(t.due_on) || null,
            assignees: names(t.assignees),
          })
        }
      }
    }
  }

  for (const d of dock.filter((d) => d.name === 'kanban_board')) {
    say(`Reading the cards (${str(d.title)})`)
    const table = (await api.get(str(d.url))).json as Json
    for (const col of (table.lists as Json[] | undefined) ?? []) {
      if (str(col.type) === 'Kanban::DoneColumn') continue
      const urls = [str(col.cards_url)]
      const hold = col.on_hold as Json | null | undefined
      if (hold?.cards_url) urls.push(str(hold.cards_url))
      for (const url of urls.filter(Boolean)) {
        for (const c of await all(api, url)) {
          if (c.completed) continue
          out.cards.push({
            ...(await written(api, c, c.content)),
            title: str(c.title) || 'Untitled card',
            table: str(table.title) || str(d.title),
            column: str(col.title) || 'Untitled column',
            kind: KIND[str(col.type)] ?? 'column',
            due_on: str(c.due_on) || null,
            assignees: names(c.assignees),
            steps: ((c.steps as Json[] | undefined) ?? []).map((s) => ({
              title: str(s.title) || 'Untitled step',
              done: !!s.completed,
              due_on: str(s.due_on) || null,
              assignees: names(s.assignees),
            })),
          })
        }
      }
    }
  }

  for (const d of dock.filter((d) => d.name === 'message_board')) {
    say(`Reading the messages (${str(d.title)})`)
    const board = (await api.get(str(d.url))).json as Json
    for (const m of await all(api, str(board.messages_url))) {
      out.messages.push({
        ...(await written(api, m, m.content)),
        title: str(m.subject) || 'Untitled message',
        category: str((m.category as Json | null)?.name) || null,
        board: str(d.title) || 'Message Board',
      })
    }
  }

  /* The first Docs & Files is the top of Magoris's Docs; another (the Wiki
     has three) is a folder of its own name. */
  const vaults = dock.filter((d) => d.name === 'vault')
  for (const [n, d] of vaults.entries()) {
    say(`Reading the files (${str(d.title)})`)
    const top: string[] = n === 0 ? [] : [str(d.title) || 'Docs & Files']
    if (top.length) out.folders.push(top)
    const walk = async (vault: Json, path: string[]) => {
      for (const doc of await all(api, str(vault.documents_url))) {
        out.documents.push({ ...(await written(api, doc, doc.content)), title: str(doc.title) || 'Untitled document', folder: path })
      }
      for (const u of await all(api, str(vault.uploads_url))) {
        out.uploads.push({
          ...(await written(api, u, u.description)),
          filename: str(u.filename) || str(u.title) || 'file',
          download: str(u.download_url),
          content_type: str(u.content_type) || 'application/octet-stream',
          size: num(u.byte_size),
          folder: path,
        })
      }
      for (const sub of await all(api, str(vault.vaults_url))) {
        const here = [...path, str(sub.title) || 'Untitled folder']
        out.folders.push(here)
        await walk(sub, here)
      }
    }
    await walk((await api.get(str(d.url))).json as Json, top)
  }
  return out
}
