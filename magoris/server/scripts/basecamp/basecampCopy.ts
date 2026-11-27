/**
 * A Basecamp project copied into a Magoris project, through Magoris's own
 * API as the person whose token it holds.
 *
 * What goes where:
 * - an open to-do is a task in the project's to-do list (its Basecamp list a
 *   label); an open card is a task in the list of its column's name (its
 *   card table a label), its steps the task's subtasks;
 * - a message board post is a document in a folder of the board's name; a
 *   document is a document; an uploaded file is uploaded, each in the folder
 *   of its Basecamp folder;
 * - each one's comments are its comments; a file in any of their text is
 *   uploaded too.
 *
 * Every copied thing begins with a line linking to its Basecamp original,
 * "From Basecamp", and saying who wrote it and when: in its body, or for an
 * uploaded file in its first comment. That line is also how a second run
 * knows what is here already, so running it again copies nothing twice and
 * goes on from wherever a stopped run got to. Nothing is ever written to
 * Basecamp.
 */
import { STARTING_LISTS } from '@tracker/shared-schema'
import type { BcCard, BcComment, BcProject, BcStep, BcTodo } from './basecamp.js'
import { basecampBlocks, inlineFiles, swapFiles, type Doc, type InlineFile, type Node } from './basecampText.js'

export const FROM = 'From Basecamp'
/** Magoris's own ceiling on one file. */
export const MAX_FILE = 50 * 1024 * 1024

type Id = string
export type MList = { id: Id; name: string; icon: string; finishes: boolean; intake: boolean }
export type MFile = { id: Id; name: string; folder_id: Id | null; kind: string }
export type MUpload = {
  id: Id
  name: string
  content_type: string | null
  size: number | null
  pixel_width: number | null
  pixel_height: number | null
}
export type NewTask = { title: string; body: Doc; list_id?: Id; due_on?: string; labels?: Id[]; assignee_ids?: Id[] }

/** The part of Magoris's API the copy uses. */
export type Magoris = {
  projects(): Promise<{ id: Id; name: string; key: string; slug: string }[]>
  createProject(name: string, description: string | null): Promise<Id>
  lists(project: Id): Promise<MList[]>
  createList(project: Id, name: string, icon: string): Promise<Id>
  labels(project: Id): Promise<{ id: Id; name: string }[]>
  createLabel(project: Id, name: string): Promise<Id>
  members(project: Id): Promise<{ actor_id: Id; name: string }[]>
  tasks(project: Id): Promise<{ id: Id; parent_id: Id | null; number: number }[]>
  task(id: Id): Promise<{ body: unknown; steps: { id: Id; title: string }[]; comments: { body: unknown }[] }>
  createTask(project: Id, task: NewTask): Promise<{ id: Id; number: number }>
  createStep(task: Id, step: { title: string; due_on?: string; assignee_ids?: Id[] }): Promise<Id>
  finishStep(step: Id): Promise<void>
  commentTask(task: Id, body: Doc): Promise<void>
  files(project: Id): Promise<MFile[]>
  file(id: Id): Promise<{ body: unknown }>
  fileComments(id: Id): Promise<{ body: unknown }[]>
  createFolder(project: Id, name: string, folder: Id | null): Promise<Id>
  createDoc(project: Id, name: string, body: Doc, folder: Id | null): Promise<Id>
  upload(project: Id, name: string, bytes: ArrayBuffer, type: string): Promise<MUpload>
  moveFile(id: Id, folder: Id | null): Promise<void>
  commentFile(id: Id, body: Doc): Promise<void>
}

export type Download = (url: string, max: number) => Promise<{ bytes: ArrayBuffer; type: string } | 'too_big' | null>

export type Counts = { new: number; there: number }
export type Tally = {
  todos: Counts
  cards: Counts
  messages: Counts
  documents: Counts
  files: Counts
  comments: Counts
  steps: Counts
  folders: Counts
  lists: number
  labels: number
  /** Files in the text, uploaded with what holds them. */
  inline: number
  /** What could not come: too big, or Basecamp would not hand it over. */
  left: string[]
}

const counts = (): Counts => ({ new: 0, there: 0 })
export const emptyTally = (): Tally => ({
  todos: counts(),
  cards: counts(),
  messages: counts(),
  documents: counts(),
  files: counts(),
  comments: counts(),
  steps: counts(),
  folders: counts(),
  lists: 0,
  labels: 0,
  inline: 0,
  left: [],
})

/* ------------------------------------------------------------ the back-link */

/** Basecamp's id of the thing a link opens: a comment's, when it names one. */
export function basecampId(href: string): string | null {
  const comment = /#__recording_(\d+)/.exec(href)?.[1]
  if (comment) return comment
  return (
    (href.split(/[?#]/)[0] ?? '')
      .split('/')
      .filter((s) => /^\d+$/.test(s))
      .at(-1) ?? null
  )
}

/** The Basecamp id a body's first line links back to, if it is a copy. */
export function backLink(body: unknown): string | null {
  const href = backHref(body)
  return href ? basecampId(href) : null
}

function backHref(body: unknown): string | null {
  const first = (body as Doc | null)?.content?.[0]
  for (const n of first?.content ?? []) {
    if (n.text !== FROM) continue
    const href = n.marks?.find((m) => m.type === 'link')?.attrs?.href
    if (typeof href === 'string') return href
  }
  return null
}

export const day = (at: string): string => {
  const d = new Date(at)
  return Number.isNaN(d.getTime())
    ? 'an unknown date'
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
}

/** The first line of every copy. */
export function header(url: string, said: string): Node {
  return {
    type: 'paragraph',
    content: [
      { type: 'text', text: FROM, marks: [{ type: 'link', attrs: { href: url } }] },
      { type: 'text', text: ` · ${said}` },
    ],
  }
}

const doc = (content: Node[]): Doc => ({ type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] })
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
const quoted = (s: string) => `“${s}”`
const fold = (s: string) => s.trim().toLowerCase()

/* ------------------------------------------------------------- the copy */

export type CopyOptions = {
  dryRun: boolean
  /** A Magoris project's id, key, slug or name; otherwise the one named as the Basecamp project, or a new one. */
  into?: string | undefined
  download: Download
  say?: (line: string) => void
}

/** What is in the Magoris project already: each copy by the Basecamp ids its body and comments link back to. */
type Held = { id: Id; keys: Set<string>; steps: string[] }

export async function copyProject(
  source: BcProject,
  m: Magoris,
  o: CopyOptions,
): Promise<{ project: { id: Id | null; name: string; made: boolean }; tally: Tally }> {
  const say = o.say ?? (() => {})
  const tally = emptyTally()
  const wanted = fold(o.into ?? source.name)
  const all = await m.projects()
  /* `--into` may name a project any way; without it, only a project of the same name is the one. */
  const found = o.into
    ? (all.find((p) => p.id === o.into) ?? all.find((p) => [p.name, p.key, p.slug].some((x) => fold(x) === wanted)))
    : all.find((p) => fold(p.name) === wanted)
  if (o.into && !found) throw new Error(`No Magoris project ${quoted(o.into)} that this token can see.`)
  let projectId: Id | null = found?.id ?? null
  const name = found?.name ?? cut(source.name, 200)
  let key = found?.key ?? ''
  const made = !found
  if (!found) {
    say(o.dryRun ? `Would make the Magoris project ${quoted(name)}.` : `Making the Magoris project ${quoted(name)}.`)
    if (!o.dryRun) {
      projectId = await m.createProject(name, source.description ? cut(source.description, 2000) : null)
      key = (await m.projects()).find((p) => p.id === projectId)?.key ?? ''
    }
  } else say(`Copying into the Magoris project ${quoted(found.name)}.`)

  /* What is here already. */
  const held = new Map<string, Held>()
  const hold = (id: Id, bodies: unknown[], steps: string[] = []) => {
    const keys = new Set(bodies.map(backLink).filter((k): k is string => !!k))
    const own = backLink(bodies[0])
    if (own) held.set(own, { id, keys, steps })
  }
  const folders = new Map<string, Id | null>([['', null]])
  /* Folders that were here before this run, each counted once when a source folder reuses it. */
  const before = new Set<string>()
  let lists: MList[] = []
  let labels: { id: Id; name: string }[] = []
  let members: { actor_id: Id; name: string }[] = []
  if (projectId) {
    say('Reading what is in the Magoris project already.')
    for (const t of await m.tasks(projectId)) {
      if (t.parent_id) continue
      const read = await m.task(t.id)
      hold(
        t.id,
        [read.body, ...read.comments.map((c) => c.body)],
        read.steps.map((s) => s.title),
      )
    }
    const files = await m.files(projectId)
    for (const f of files) {
      if (f.kind === 'document') {
        const [read, comments] = await Promise.all([m.file(f.id), m.fileComments(f.id)])
        hold(f.id, [read.body, ...comments.map((c) => c.body)])
      } else if (f.kind === 'upload') {
        const comments = await m.fileComments(f.id)
        /* A file's own line is a comment too: the one whose link is the
           file's, not a comment's (`#__recording_`), whatever order the
           pages come in. */
        const own = comments.find((c) => !backHref(c.body)?.includes('#__recording_') && backLink(c.body))
        if (own) hold(f.id, [own.body, ...comments.filter((c) => c !== own).map((c) => c.body)])
      }
    }
    /* Folders by their path of names. */
    const byId = new Map(files.filter((f) => f.kind === 'folder').map((f) => [f.id, f]))
    const pathOf = (f: MFile, depth = 0): string =>
      depth > 20 ? f.name : `${f.folder_id && byId.has(f.folder_id) ? `${pathOf(byId.get(f.folder_id)!, depth + 1)}/` : ''}${fold(f.name)}`
    for (const f of byId.values())
      if (!folders.has(pathOf(f))) {
        folders.set(pathOf(f), f.id)
        before.add(pathOf(f))
      }
    lists = await m.lists(projectId)
    labels = await m.labels(projectId)
    members = await m.members(projectId)
  } else if (o.dryRun) {
    /* A project still to be made starts with Magoris's own lists. */
    lists = STARTING_LISTS.map((l) => ({ id: `dry:${l.name}`, name: l.name, icon: l.icon, finishes: l.finishes, intake: false }))
  } else throw new Error('The project was not made.')

  const pid = projectId as Id
  const handle = (n: number) => (key ? `${key}-${n}` : `#${n}`)

  /* ---- where things go, made the first time they are needed ---- */
  const folderFor = async (path: string[]): Promise<Id | null> => {
    let parent: Id | null = null
    for (let i = 0; i < path.length; i++) {
      const at = path
        .slice(0, i + 1)
        .map(fold)
        .join('/')
      if (folders.has(at)) {
        if (before.delete(at)) tally.folders.there++
        parent = folders.get(at) ?? null
        continue
      }
      tally.folders.new++
      say(`${o.dryRun ? 'would make' : '+'} folder ${quoted(path.slice(0, i + 1).join(' / '))}`)
      const id: Id | null = o.dryRun ? `dry:${at}` : await m.createFolder(pid, cut(path[i]!, 300), parent)
      folders.set(at, id)
      parent = id
    }
    return parent
  }
  const labelFor = async (name: string): Promise<Id> => {
    const n = cut(name.trim() || 'Basecamp', 40)
    const had = labels.find((l) => fold(l.name) === fold(n))
    if (had) return had.id
    tally.labels++
    say(`${o.dryRun ? 'would make' : '+'} label ${quoted(n)}`)
    const id = o.dryRun ? `dry:${n}` : await m.createLabel(pid, n)
    labels.push({ id, name: n })
    return id
  }
  const listFor = async (name: string, icon: string): Promise<Id> => {
    const n = cut(name.trim() || 'Untitled', 200)
    /* Never a list that finishes work: a card in an open column is open. */
    const had = lists.find((l) => !l.finishes && fold(l.name) === fold(n))
    if (had) return had.id
    tally.lists++
    say(`${o.dryRun ? 'would make' : '+'} list ${quoted(n)}`)
    const id = o.dryRun ? `dry:${n}` : await m.createList(pid, n, icon)
    lists.push({ id, name: n, icon, finishes: false, intake: false })
    return id
  }
  /* To-dos go where a project's new work waits: its first open list. */
  const todoList = (): Id | undefined =>
    (lists.find((l) => l.icon === 'open' && !l.finishes && !l.intake) ?? lists.find((l) => !l.finishes && !l.intake))?.id
  const people = (names: string[]) => {
    const ids: Id[] = []
    const others: string[] = []
    for (const n of names) {
      const p = members.find((x) => fold(x.name) === fold(n))
      if (p && !ids.includes(p.actor_id)) ids.push(p.actor_id)
      else if (!p) others.push(n)
    }
    return { ids: ids.slice(0, 10), others }
  }

  /* ---- a body's files, uploaded ---- */
  const withFiles = async (nodes: Node[], where: string): Promise<Node[]> => {
    const files = inlineFiles(nodes)
    if (!files.length) return nodes
    tally.inline += files.length
    if (o.dryRun) return nodes
    const done = new Map<InlineFile, Node>()
    for (const f of files) done.set(f, await uploadInline(f, where))
    return swapFiles(nodes, (f) => done.get(f)!)
  }
  const linkTo = (f: InlineFile): Node => ({
    type: 'paragraph',
    content: [{ type: 'text', text: `${f.filename} (in Basecamp)`, marks: [{ type: 'link', attrs: { href: f.href } }] }],
  })
  const uploadInline = async (f: InlineFile, where: string): Promise<Node> => {
    const got = await o.download(f.href, MAX_FILE)
    if (!got || got === 'too_big') {
      tally.left.push(`${f.filename} in ${where}: ${got === 'too_big' ? 'over 50 MB' : 'Basecamp did not hand it over'}`)
      return linkTo(f)
    }
    const up = await m.upload(pid, f.filename, got.bytes, f.contentType || got.type)
    return {
      type: 'attachment',
      attrs: {
        fileId: up.id,
        name: up.name,
        kind: up.content_type?.startsWith('image/') ? 'image' : 'file',
        size: up.size,
        pixelWidth: up.pixel_width,
        pixelHeight: up.pixel_height,
      },
    }
  }

  /* ---- comments, the ones not here yet ---- */
  const comments = async (have: Held | null, list: BcComment[], post: (body: Doc) => Promise<void>, what: string) => {
    let n = 0
    for (const c of list) {
      if (have?.keys.has(String(c.id))) {
        tally.comments.there++
        continue
      }
      n++
      tally.comments.new++
      const body = await withFiles([header(c.url, `${c.author}, ${day(c.at)}`), ...basecampBlocks(c.html)], `a comment on ${what}`)
      if (o.dryRun) continue
      await post(doc(body))
    }
    return n
  }
  const commentNote = (n: number) => (n ? ` (${n} comment${n === 1 ? '' : 's'})` : '')

  /* ---- to-dos and cards ---- */
  const taskOf = async (
    item: BcTodo | BcCard,
    kind: 'to-do' | 'card',
    where: string,
    place: { list_id?: Id | undefined; labels: Id[] },
  ): Promise<{ id: Id; number: number } | null> => {
    const who = people(item.assignees)
    const lines: Node[] = [header(item.url, `${kind} in ${where}, written by ${item.author} on ${day(item.at)}`)]
    if (who.others.length)
      lines.push({ type: 'paragraph', content: [{ type: 'text', text: `Assigned in Basecamp to ${who.others.join(', ')}.` }] })
    const body = await withFiles([...lines, ...basecampBlocks(item.html)], `${kind} ${quoted(item.title)}`)
    if (o.dryRun) return null
    return m.createTask(pid, {
      title: cut(item.title.trim() || `Untitled ${kind}`, 300),
      body: doc(body),
      ...(place.list_id ? { list_id: place.list_id } : {}),
      ...(item.due_on ? { due_on: item.due_on } : {}),
      labels: place.labels,
      ...(who.ids.length ? { assignee_ids: who.ids } : {}),
    })
  }
  const stepsOf = async (task: Id | null, steps: BcStep[], have: string[]) => {
    const left = [...have]
    let n = 0
    for (const s of steps) {
      const title = cut(s.title.trim() || 'Untitled step', 300)
      const at = left.findIndex((t) => fold(t) === fold(title))
      if (at !== -1) {
        left.splice(at, 1)
        tally.steps.there++
        continue
      }
      n++
      tally.steps.new++
      if (o.dryRun || !task) continue
      const who = people(s.assignees)
      const id = await m.createStep(task, {
        title,
        ...(s.due_on ? { due_on: s.due_on } : {}),
        ...(who.ids.length ? { assignee_ids: who.ids } : {}),
      })
      if (s.done) await m.finishStep(id)
    }
    return n
  }

  /* New tasks land at the top of their list: made last first, they read in Basecamp's order. */
  for (const t of [...source.todos].reverse()) {
    const have = held.get(String(t.id)) ?? null
    const where = t.group ? `${t.list} › ${t.group}` : t.list
    if (have) {
      tally.todos.there++
      const n = await comments(have, t.comments, (b) => m.commentTask(have.id, b), `to-do ${quoted(t.title)}`)
      if (n) say(`${o.dryRun ? 'would add' : '+'} ${n} comment${n === 1 ? '' : 's'} on to-do ${quoted(t.title)}`)
      continue
    }
    tally.todos.new++
    const label = await labelFor(t.list)
    const made = await taskOf(t, 'to-do', quoted(where), { list_id: todoList(), labels: [label] })
    const n = await comments(null, t.comments, (b) => m.commentTask(made!.id, b), `to-do ${quoted(t.title)}`)
    say(
      o.dryRun
        ? `would copy to-do ${quoted(t.title)}${commentNote(n)}`
        : `+ ${handle(made!.number)} ← to-do ${quoted(t.title)}${commentNote(n)}`,
    )
  }

  const ICON: Record<BcCard['kind'], string> = { triage: 'backlog', not_now: 'stopped', column: 'open' }
  const iconOf = (c: BcCard) =>
    c.kind !== 'column'
      ? ICON[c.kind]
      : /review/i.test(c.column)
        ? 'review'
        : /progress|doing|building|started/i.test(c.column)
          ? 'doing'
          : 'open'
  for (const c of [...source.cards].reverse()) {
    const have = held.get(String(c.id)) ?? null
    if (have) {
      tally.cards.there++
      const s = await stepsOf(have.id, c.steps, have.steps)
      const n = await comments(have, c.comments, (b) => m.commentTask(have.id, b), `card ${quoted(c.title)}`)
      if (s || n) say(`${o.dryRun ? 'would add' : '+'} ${s} step(s) and ${n} comment(s) on card ${quoted(c.title)}`)
      continue
    }
    tally.cards.new++
    const list = await listFor(c.column, iconOf(c))
    const label = await labelFor(c.table)
    const made = await taskOf(c, 'card', `${quoted(c.table)} › ${quoted(c.column)}`, { list_id: list, labels: [label] })
    const s = await stepsOf(made?.id ?? null, c.steps, [])
    const n = await comments(null, c.comments, (b) => m.commentTask(made!.id, b), `card ${quoted(c.title)}`)
    const more = `${s ? ` (${s} step${s === 1 ? '' : 's'})` : ''}${commentNote(n)}`
    say(o.dryRun ? `would copy card ${quoted(c.title)}${more}` : `+ ${handle(made!.number)} ← card ${quoted(c.title)}${more}`)
  }

  /* ---- messages and documents ---- */
  const written = async (
    item: { id: number; url: string; author: string; at: string; html: string; comments: BcComment[]; title: string },
    kind: 'message' | 'document',
    folder: string[],
    said: string,
  ) => {
    const counted = kind === 'message' ? tally.messages : tally.documents
    const have = held.get(String(item.id)) ?? null
    if (have) {
      counted.there++
      const n = await comments(have, item.comments, (b) => m.commentFile(have.id, b), `${kind} ${quoted(item.title)}`)
      if (n) say(`${o.dryRun ? 'would add' : '+'} ${n} comment${n === 1 ? '' : 's'} on ${kind} ${quoted(item.title)}`)
      return
    }
    counted.new++
    const into = await folderFor(folder)
    let id: Id | null = null
    const body = await withFiles([header(item.url, said), ...basecampBlocks(item.html)], `${kind} ${quoted(item.title)}`)
    if (!o.dryRun) {
      id = await m.createDoc(pid, cut(item.title.trim() || `Untitled ${kind}`, 300), doc(body), into)
    }
    const n = await comments(null, item.comments, (b) => m.commentFile(id!, b), `${kind} ${quoted(item.title)}`)
    say(`${o.dryRun ? 'would copy' : '+'} ${kind} ${quoted(item.title)}${commentNote(n)}`)
  }
  for (const msg of source.messages) {
    await written(
      msg,
      'message',
      [msg.board],
      `message${msg.category ? ` (${msg.category})` : ''}, posted by ${msg.author} on ${day(msg.at)}`,
    )
  }
  for (const d of source.documents) await written(d, 'document', d.folder, `document, written by ${d.author} on ${day(d.at)}`)
  /* Every folder, even an empty one: it is part of how the project was kept. */
  for (const f of source.folders) await folderFor(f)

  /* ---- uploaded files ---- */
  for (const u of source.uploads) {
    const have = held.get(String(u.id)) ?? null
    if (have) {
      tally.files.there++
      const n = await comments(have, u.comments, (b) => m.commentFile(have.id, b), `file ${quoted(u.filename)}`)
      if (n) say(`${o.dryRun ? 'would add' : '+'} ${n} comment${n === 1 ? '' : 's'} on file ${quoted(u.filename)}`)
      continue
    }
    if (u.size > MAX_FILE) {
      tally.left.push(`${u.filename}: over 50 MB — ${u.url}`)
      continue
    }
    const into = await folderFor(u.folder)
    if (o.dryRun) {
      tally.files.new++
      tally.inline += inlineFiles(basecampBlocks(u.html)).length
      const n = await comments(null, u.comments, async () => {}, `file ${quoted(u.filename)}`)
      say(`would copy file ${quoted(u.filename)}${commentNote(n)}`)
      continue
    }
    const got = await o.download(u.download, MAX_FILE)
    if (!got || got === 'too_big') {
      tally.left.push(`${u.filename}: ${got === 'too_big' ? 'over 50 MB' : 'Basecamp did not hand it over'} — ${u.url}`)
      continue
    }
    tally.files.new++
    const up = await m.upload(pid, u.filename, got.bytes, u.content_type || got.type)
    if (into) await m.moveFile(up.id, into)
    /* Its own line straight after, so a stop between the two leaves as little as can be without one. */
    const first = await withFiles(
      [header(u.url, `uploaded by ${u.author} on ${day(u.at)}`), ...basecampBlocks(u.html)],
      `file ${quoted(u.filename)}`,
    )
    await m.commentFile(up.id, doc(first))
    const n = await comments(null, u.comments, (b) => m.commentFile(up.id, b), `file ${quoted(u.filename)}`)
    say(`+ file ${quoted(u.filename)}${commentNote(n)}`)
  }

  return { project: { id: projectId, name, made }, tally }
}

/** The counts, as the last lines a run prints. */
export function summary(t: Tally, dryRun: boolean): string[] {
  const verb = dryRun ? 'Would copy' : 'Copied'
  const row = (label: string, c: Counts) =>
    `  ${label.padEnd(10)} ${String(c.new).padStart(4)} new, ${String(c.there).padStart(4)} here already`
  const lines = [
    `${verb}:`,
    row('to-dos', t.todos),
    row('cards', t.cards),
    row('steps', t.steps),
    row('messages', t.messages),
    row('documents', t.documents),
    row('files', t.files),
    row('comments', t.comments),
    row('folders', t.folders),
    `  ${'lists'.padEnd(10)} ${String(t.lists).padStart(4)} new`,
    `  ${'labels'.padEnd(10)} ${String(t.labels).padStart(4)} new`,
    `  ${'in text'.padEnd(10)} ${String(t.inline).padStart(4)} files inside the bodies and comments above`,
    'Left behind on purpose: completed to-dos and cards, Campfire chat, the schedule.',
  ]
  if (t.left.length) lines.push(`Could not copy (${t.left.length}):`, ...t.left.map((l) => `  ${l}`))
  return lines
}

/* --------------------------------------------------------- over HTTP */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Magoris's REST API with a person's token (`docs/api.md`), its "too many" waited out. */
export function magorisOver(base: string, token: string): Magoris {
  const root = base.replace(/\/$/, '')
  const call = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    for (let tries = 0; ; tries++) {
      const r = await fetch(`${root}/api${path}`, {
        ...init,
        headers: {
          ...(init.body instanceof FormData ? {} : { 'content-type': 'application/json' }),
          'x-api-version': '1',
          authorization: `Bearer ${token}`,
        },
      })
      if ((r.status === 429 || r.status === 503) && tries < 10) {
        await r.body?.cancel().catch(() => {})
        await sleep(Math.max(1, Number(r.headers.get('retry-after')) || 30) * 1000)
        continue
      }
      const said = (await r.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } }
      if (!r.ok)
        throw new Error(
          `Magoris refused ${init.method ?? 'GET'} ${path}: ${said.error?.code ?? r.status}${said.error?.message ? ` — ${said.error.message}` : ''}`,
        )
      return said
    }
  }
  const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) })
  const paged = async <T>(path: string, field: string): Promise<T[]> => {
    const out: T[] = []
    for (let cursor: string | null = null, first = true; first || cursor; first = false) {
      const sep = path.includes('?') ? '&' : '?'
      const said: Record<string, unknown> = await call(`${path}${sep}limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      out.push(...((said[field] as T[]) ?? []))
      cursor = (said.next_cursor as string | null) ?? null
    }
    return out
  }
  const commentsFrom = async (path: string, first: { body: unknown }[], earlier: string | null) => {
    const out = [...first]
    for (let before = earlier; before; ) {
      const said: { comments: { body: unknown }[]; next_cursor: string | null } = await call(`${path}?before=${encodeURIComponent(before)}`)
      out.push(...said.comments)
      before = said.next_cursor
    }
    return out
  }
  return {
    async projects() {
      return paged('/projects', 'projects')
    },
    async createProject(name, description) {
      return (await post<{ id: Id }>('/projects', { name, ...(description ? { description } : {}) })).id
    },
    async lists(project) {
      return (await call<{ lists: MList[] }>(`/projects/${project}/lists`)).lists
    },
    async createList(project, name, icon) {
      return (await post<{ id: Id }>(`/projects/${project}/lists`, { name, icon })).id
    },
    async labels(project) {
      return (await call<{ labels: { id: Id; name: string }[] }>(`/projects/${project}/labels`)).labels
    },
    async createLabel(project, name) {
      return (await post<{ id: Id }>(`/projects/${project}/labels`, { name })).id
    },
    async members(project) {
      return (await call<{ members: { actor_id: Id; name: string }[] }>(`/projects/${project}/members`)).members
    },
    async tasks(project) {
      return paged(`/projects/${project}/tasks`, 'tasks')
    },
    async task(id) {
      const said = await call<{
        task: { body: unknown }
        steps: { id: Id; title: string }[]
        comments: { body: unknown }[]
        comments_earlier: string | null
      }>(`/tasks/${id}`)
      return {
        body: said.task.body,
        steps: said.steps,
        comments: await commentsFrom(`/tasks/${id}/comments`, said.comments, said.comments_earlier),
      }
    },
    async createTask(project, task) {
      return post(`/projects/${project}/tasks`, task)
    },
    async createStep(task, step) {
      return (await post<{ id: Id }>(`/tasks/${task}/steps`, step)).id
    },
    async finishStep(step) {
      await call(`/steps/${step}`, { method: 'PATCH', body: JSON.stringify({ done: true }) })
    },
    async commentTask(task, body) {
      await post(`/tasks/${task}/comments`, { body })
    },
    async files(project) {
      return paged(`/projects/${project}/files`, 'files')
    },
    async file(id) {
      return { body: (await call<{ file: { body: unknown } }>(`/files/${id}`)).file.body }
    },
    async fileComments(id) {
      const said = await call<{ comments: { body: unknown }[]; next_cursor: string | null }>(`/files/${id}/comments`)
      return commentsFrom(`/files/${id}/comments`, said.comments, said.next_cursor)
    },
    async createFolder(project, name, folder) {
      return (await post<{ id: Id }>(`/projects/${project}/files`, { name, is_folder: true, ...(folder ? { folder_id: folder } : {}) })).id
    },
    async createDoc(project, name, body, folder) {
      return (await post<{ id: Id }>(`/projects/${project}/files`, { name, body, ...(folder ? { folder_id: folder } : {}) })).id
    },
    async upload(project, name, bytes, type) {
      const form = new FormData()
      form.set('file', new File([bytes], name, { type }))
      const { id } = await call<{ id: Id }>(`/projects/${project}/uploads`, { method: 'POST', body: form })
      const { file } = await call<{ file: MUpload & { size_bytes: number | string | null } }>(`/files/${id}`)
      return {
        id,
        name: file.name,
        content_type: file.content_type,
        size: file.size_bytes === null ? null : Number(file.size_bytes),
        pixel_width: file.pixel_width,
        pixel_height: file.pixel_height,
      }
    },
    async moveFile(id, folder) {
      await call(`/files/${id}`, { method: 'PATCH', body: JSON.stringify({ folder_id: folder }) })
    },
    async commentFile(id, body) {
      await post(`/files/${id}/comments`, { body })
    },
  }
}
