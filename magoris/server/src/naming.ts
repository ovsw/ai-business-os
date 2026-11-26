import type { Tx } from './db.js'

/*
 * Who a body names, as mentions — `docs/specs/task-mentions.md`.
 *
 * A mention is the node a person's `@` writes when they pick a name from the
 * list: `{ type: 'mention', attrs: { id, label } }`. A name typed out and not
 * picked was four letters that woke nobody, and an agent writing Markdown
 * has no list to pick from at all: it writes `@` and an id, or `@` and a
 * name. Both are made into the node here, with the name as its label.
 *
 * Names are matched whole and longest first, so "STB-R PM" is not cut at its
 * space and "Ana" is not found inside "Anabel". Nothing in code or in a link
 * is touched, `a@b` is an address, and what names nobody offered stays as it
 * was written.
 */

/** Somebody a body may name. */
export type Nameable = { actor_id: string; name: string }

type Node = { type?: unknown; text?: unknown; marks?: unknown; attrs?: unknown; content?: unknown }

const plain = (n: Node): n is Node & { text: string } =>
  n.type === 'text' &&
  typeof n.text === 'string' &&
  !(Array.isArray(n.marks) && n.marks.some((m: { type?: unknown }) => m?.type === 'code' || m?.type === 'link'))

/** Deep enough for any body a person writes; a bound on what a crafted one costs. */
const DEEPEST = 200

/** Whether the body has an `@` in words that could become a mention — the question before asking who is here. */
export function typesAt(body: unknown): boolean {
  const look = (n: unknown, depth: number): boolean => {
    if (!n || typeof n !== 'object' || depth > DEEPEST) return false
    const node = n as Node
    if (node.type === 'codeBlock') return false
    if (plain(node) && node.text.includes('@')) return true
    return Array.isArray(node.content) && node.content.some((k) => look(k, depth + 1))
  }
  return look(body, 0)
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
/* A letter, a digit or an underscore, in any script: what would make the name part of a longer word. */
const WORD = /[\p{L}\p{N}_]/u

/**
 * The body with every `@id` and `@Name` of somebody in `people` made into a
 * mention. A new body; the one given is not changed. A body with nothing to
 * make is given back as it came.
 */
export function namesAsMentions<T>(body: T, people: readonly Nameable[]): T {
  const usable = people.filter((x) => typeof x.actor_id === 'string' && typeof x.name === 'string' && x.name.trim())
  if (usable.length === 0 || !typesAt(body)) return body
  const byId = new Map(usable.map((x) => [x.actor_id.toLowerCase(), x]))
  const byName = [...usable].sort((a, b) => b.name.length - a.name.length)

  const split = (k: Node & { text: string }): Node[] => {
    const t = k.text
    const out: Node[] = []
    let from = 0
    let at = t.indexOf('@')
    while (at !== -1) {
      const rest = t.slice(at + 1)
      const before = at === 0 ? '' : t[at - 1]!
      let who: Nameable | undefined
      let took = 0
      /* Not an address: `a@b` names nobody. */
      if (!WORD.test(before)) {
        const id = ID.exec(rest)?.[0]
        if (id) {
          who = byId.get(id.toLowerCase())
          took = who ? id.length : 0
        } else {
          const lower = rest.toLowerCase()
          who = byName.find((x) => lower.startsWith(x.name.toLowerCase()) && !WORD.test(rest[x.name.length] ?? ''))
          took = who ? who.name.length : 0
        }
      }
      if (who) {
        if (at > from) out.push({ ...k, text: t.slice(from, at) })
        out.push({ type: 'mention', attrs: { id: who.actor_id, label: who.name } })
        from = at + 1 + took
      }
      at = t.indexOf('@', at + 1 + took)
    }
    if (out.length === 0) return [k]
    if (from < t.length) out.push({ ...k, text: t.slice(from) })
    return out
  }
  const swap = (n: unknown, depth: number): unknown => {
    if (!n || typeof n !== 'object' || depth > DEEPEST) return n
    const node = n as Node
    if (node.type === 'codeBlock' || !Array.isArray(node.content)) return n
    return {
      ...node,
      content: node.content.flatMap((k: unknown) =>
        k && typeof k === 'object' && plain(k as Node) ? split(k as Node & { text: string }) : [swap(k, depth + 1)],
      ),
    }
  }
  return swap(body, 0) as T
}

/**
 * A body saved over HTTP with the names typed in it made into mentions.
 *
 * Offered, as the list under `@` offers them: the members of this workspace
 * the writer can see, and of those only the project's people for something
 * on a project — the assignee picker's rule — or the room's for a line said
 * in one. Who is then told is still asked of the database by `notify`, as
 * them.
 */
export async function typedMentions<T>(
  tx: Tx,
  workspaceId: string,
  body: T,
  among: { project?: string | null; room?: string | null } = {},
): Promise<T> {
  if (!typesAt(body)) return body
  const people = await tx<Nameable[]>`
    select m.actor_id::text as actor_id, a.name
    from membership m join actor a on a.id = m.actor_id
    where m.workspace_id = ${workspaceId} and m.deleted_at is null and m.joined_at is not null
      /* Not a feedback page's actor, which nobody picks. */
      and not page_actor(m.actor_id)
      ${
        among.project
          ? tx`and (m.role = 'owner' or exists (
                select 1 from project_member pm
                where pm.project_id = ${among.project} and pm.actor_id = m.actor_id and pm.deleted_at is null))`
          : tx``
      }
      ${among.room ? tx`and m.actor_id in (select actor_id from room_people(${among.room}))` : tx``}`
  return namesAsMentions(body, people)
}
