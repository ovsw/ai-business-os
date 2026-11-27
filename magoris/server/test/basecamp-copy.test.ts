import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { BcProject } from '../scripts/basecamp/basecamp.js'
import { isBasecamp, projectAddress } from '../scripts/basecamp/basecamp.js'
import { backLink, basecampId, copyProject, type Download, type Magoris, type MFile, type MList } from '../scripts/basecamp/basecampCopy.js'
import type { Doc } from '../scripts/basecamp/basecampText.js'

/*
 * The copy against a Magoris kept in memory: what it makes, where, and that
 * a second run — or a run after one that stopped part-way — makes only what
 * is missing.
 */

type Task = {
  id: string
  project: string
  number: number
  parent_id: string | null
  title: string
  body: unknown
  list_id: string | null
  labels: string[]
  assignee_ids: string[]
  due_on: string | null
  done: boolean
  comments: unknown[]
}
type File = MFile & { project: string; body?: unknown; comments: unknown[]; size?: number; type?: string }

function fakeMagoris() {
  let n = 0
  const id = () => `id-${++n}`
  const projects: { id: string; name: string; key: string; slug: string }[] = [{ id: 'other', name: 'Other', key: 'OTH', slug: 'other' }]
  const lists: (MList & { project: string })[] = []
  const labels: { id: string; name: string; project: string }[] = []
  const tasks: Task[] = []
  const files: File[] = []
  const writes: string[] = []
  const m: Magoris = {
    projects: async () => projects,
    createProject: async (name) => {
      writes.push('project')
      const p = { id: id(), name, key: 'PHX', slug: name.toLowerCase() }
      projects.push(p)
      for (const [i, l] of ['Backlog', 'Todo', 'Done'].entries())
        lists.push({ id: id(), name: l, icon: ['backlog', 'open', 'done'][i]!, finishes: l === 'Done', intake: false, project: p.id })
      return p.id
    },
    lists: async (p) => lists.filter((l) => l.project === p),
    createList: async (p, name, icon) => {
      writes.push('list')
      const l = { id: id(), name, icon, finishes: false, intake: false, project: p }
      lists.push(l)
      return l.id
    },
    labels: async (p) => labels.filter((l) => l.project === p),
    createLabel: async (p, name) => {
      writes.push('label')
      const l = { id: id(), name, project: p }
      labels.push(l)
      return l.id
    },
    members: async () => [{ actor_id: 'ovi', name: 'Ovi Savescu' }],
    tasks: async (p) => tasks.filter((t) => t.project === p),
    task: async (tid) => {
      const t = tasks.find((x) => x.id === tid)!
      return {
        body: t.body,
        steps: tasks.filter((s) => s.parent_id === tid).map((s) => ({ id: s.id, title: s.title })),
        comments: t.comments.map((body) => ({ body })),
      }
    },
    createTask: async (p, t) => {
      writes.push('task')
      const made: Task = {
        id: id(),
        project: p,
        number: tasks.filter((x) => x.project === p).length + 1,
        parent_id: null,
        title: t.title,
        body: t.body,
        list_id: t.list_id ?? null,
        labels: t.labels ?? [],
        assignee_ids: t.assignee_ids ?? [],
        due_on: t.due_on ?? null,
        done: false,
        comments: [],
      }
      tasks.push(made)
      return { id: made.id, number: made.number }
    },
    createStep: async (parent, s) => {
      writes.push('step')
      const p = tasks.find((x) => x.id === parent)!
      const made: Task = {
        ...p,
        id: id(),
        number: tasks.length + 1,
        parent_id: parent,
        title: s.title,
        body: null,
        comments: [],
        done: false,
      }
      tasks.push(made)
      return made.id
    },
    finishStep: async (sid) => {
      tasks.find((x) => x.id === sid)!.done = true
    },
    commentTask: async (tid, body) => {
      writes.push('comment')
      tasks.find((x) => x.id === tid)!.comments.push(body)
    },
    files: async (p) => files.filter((f) => f.project === p),
    file: async (fid) => ({ body: files.find((f) => f.id === fid)!.body }),
    fileComments: async (fid) => files.find((f) => f.id === fid)!.comments.map((body) => ({ body })),
    createFolder: async (p, name, folder) => {
      writes.push('folder')
      const f: File = { id: id(), project: p, name, folder_id: folder, kind: 'folder', comments: [] }
      files.push(f)
      return f.id
    },
    createDoc: async (p, name, body, folder) => {
      writes.push('doc')
      const f: File = { id: id(), project: p, name, folder_id: folder, kind: 'document', body, comments: [] }
      files.push(f)
      return f.id
    },
    upload: async (p, name, bytes, type) => {
      writes.push('upload')
      const f: File = { id: id(), project: p, name, folder_id: null, kind: 'upload', comments: [], size: bytes.byteLength, type }
      files.push(f)
      return { id: f.id, name, content_type: type, size: bytes.byteLength, pixel_width: null, pixel_height: null }
    },
    moveFile: async (fid, folder) => {
      files.find((f) => f.id === fid)!.folder_id = folder
    },
    commentFile: async (fid, body) => {
      writes.push('comment')
      files.find((f) => f.id === fid)!.comments.push(body)
    },
  }
  return { m, projects, lists, labels, tasks, files, writes }
}

const at = '2026-08-13T04:57:19.221Z'
const url = (path: string) => `https://app.basecamp.com/1/buckets/2/${path}`
const comment = (cid: number, path: string, html: string) => ({
  id: cid,
  url: `${url(path)}#__recording_${cid}`,
  author: 'James Vercellino',
  at,
  html,
})
const source = (): BcProject => ({
  id: 2,
  url: url(''),
  name: 'PHXHomeLoan.com',
  description: 'A client site.',
  todos: [
    {
      id: 10,
      url: url('todos/10'),
      author: 'Ovi Savescu',
      at,
      html: '<div>Put a video on each page.<bc-attachment content-type="image/png" href="https://storage.3.basecamp.com/1/blobs/a/download/shot.png" filename="shot.png"></bc-attachment></div>',
      comments: [comment(11, 'todos/10', '<p>Before launch?</p>'), comment(12, 'todos/10', '<p>After.</p>')],
      title: 'Make new video content',
      list: 'Content Improvements',
      group: 'Do Last',
      due_on: '2026-11-01',
      assignees: ['Ovi Savescu', 'James Vercellino'],
    },
    {
      id: 20,
      url: url('todos/20'),
      author: 'Ovi Savescu',
      at,
      html: '',
      comments: [],
      title: 'Send the invoice',
      list: 'To-dos',
      group: null,
      due_on: null,
      assignees: [],
    },
  ],
  cards: [
    {
      id: 30,
      url: url('card_tables/cards/30'),
      author: 'Ovi Savescu',
      at,
      html: '<p>Card body</p>',
      comments: [comment(31, 'card_tables/cards/30', '<p>On it</p>')],
      title: 'Footer',
      table: 'Features Workflow',
      column: 'Building',
      kind: 'column',
      due_on: null,
      assignees: [],
      steps: [
        { title: 'Plan', done: true, due_on: null, assignees: [] },
        { title: 'Build', done: false, due_on: '2026-12-01', assignees: ['Ovi Savescu'] },
      ],
    },
    {
      id: 40,
      url: url('card_tables/cards/40'),
      author: 'Ovi Savescu',
      at,
      html: '',
      comments: [],
      title: 'Hero',
      table: 'Pages Workflow',
      column: 'Backlog',
      kind: 'triage',
      due_on: null,
      assignees: [],
      steps: [],
    },
  ],
  messages: [
    {
      id: 50,
      url: url('messages/50'),
      author: 'Ovi Savescu',
      at,
      html: '<p>Hi</p>',
      comments: [comment(51, 'messages/50', '<p>Hello</p>')],
      title: 'Mortgage calculator',
      category: 'Question',
      board: 'Message Board',
    },
  ],
  documents: [
    {
      id: 60,
      url: url('documents/60'),
      author: 'Ovi Savescu',
      at,
      html: '<p>Body</p>',
      comments: [],
      title: 'Team Info',
      folder: ['Brand Assets', 'Team'],
    },
  ],
  uploads: [
    {
      id: 70,
      url: url('uploads/70'),
      author: 'Ovi Savescu',
      at,
      html: '<p>The logo, transparent.</p>',
      comments: [comment(71, 'uploads/70', '<p>Thanks</p>')],
      filename: 'logo.png',
      download: 'https://3.basecampapi.com/1/buckets/2/uploads/70/download/logo.png',
      content_type: 'image/png',
      size: 3,
      folder: ['Logos'],
    },
  ],
  folders: [['Logos'], ['Brand Assets'], ['Brand Assets', 'Team'], ['Contracts']],
})

const downloads: string[] = []
const download: Download = async (u) => {
  downloads.push(u)
  return { bytes: new Uint8Array([1, 2, 3]).buffer, type: 'image/png' }
}
const firstLine = (body: unknown) => ((body as Doc).content[0]!.content ?? []).map((n) => n.text).join('')

test('a link to a Basecamp thing is its id, and a body is a copy when its first line links back', () => {
  assert.equal(basecampId('https://app.basecamp.com/6230954/buckets/47793039/todos/10226193375#__recording_10255446956'), '10255446956')
  assert.equal(basecampId('https://app.basecamp.com/6230954/buckets/47793039/card_tables/cards/10087968327'), '10087968327')
  assert.equal(
    backLink({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'From Basecamp', marks: [{ type: 'link', attrs: { href: url('todos/9') } }] }],
        },
      ],
    }),
    '9',
  )
  /* A link to Basecamp further down is something the writer linked, not the copy's own line. */
  assert.equal(
    backLink({
      type: 'doc',
      content: [
        { type: 'paragraph' },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'From Basecamp', marks: [{ type: 'link', attrs: { href: url('todos/9') } }] }],
        },
      ],
    }),
    null,
  )
  assert.deepEqual(projectAddress('https://app.basecamp.com/6230954/projects/47793039'), { account: '6230954', project: '47793039' })
  assert.deepEqual(projectAddress('https://3.basecamp.com/6230954/buckets/47793039/todos/1'), { account: '6230954', project: '47793039' })
  assert.equal(projectAddress('https://example.com/6230954/projects/1'), null)
  /* The token is sent to Basecamp's own addresses and nowhere else. */
  assert.equal(isBasecamp('https://storage.app.basecamp.com/1/blobs/a/download/x.png'), true)
  assert.equal(isBasecamp('https://3.basecampapi.com/1/projects/2.json'), true)
  assert.equal(isBasecamp('https://basecamp.com.evil.test/x'), false)
  assert.equal(isBasecamp('http://3.basecampapi.com/1'), false)
})

test('a dry run reads and counts, and writes nothing', async () => {
  const f = fakeMagoris()
  const { tally, project } = await copyProject(source(), f.m, { dryRun: true, download })
  assert.deepEqual(f.writes, [])
  assert.equal(project.made, true)
  assert.deepEqual(
    [tally.todos.new, tally.cards.new, tally.steps.new, tally.messages.new, tally.documents.new, tally.files.new, tally.comments.new],
    [2, 2, 2, 1, 1, 1, 5],
  )
  assert.equal(tally.folders.new, 5)
  /* Backlog is one of a new project's own lists; Building is not. */
  assert.equal(tally.lists, 1)
  assert.equal(tally.labels, 4)
  assert.equal(tally.inline, 1)
})

test('everything goes where it belongs, linked back, and a second run copies nothing', async () => {
  const f = fakeMagoris()
  downloads.length = 0
  const first = await copyProject(source(), f.m, { dryRun: false, download })
  const p = f.projects.find((x) => x.name === 'PHXHomeLoan.com')!
  assert.equal(first.project.id, p.id)
  const list = (lid: string | null) => f.lists.find((l) => l.id === lid)?.name
  const label = (ids: string[]) => ids.map((i) => f.labels.find((l) => l.id === i)?.name)
  const top = f.tasks.filter((t) => !t.parent_id)

  /* Made last first: a new task lands at the top of its list, so the list reads in Basecamp's order. */
  assert.deepEqual(
    top.map((t) => t.title),
    ['Send the invoice', 'Make new video content', 'Hero', 'Footer'],
  )
  const video = top.find((t) => t.title === 'Make new video content')!
  assert.equal(list(video.list_id), 'Todo')
  assert.deepEqual(label(video.labels), ['Content Improvements'])
  assert.deepEqual(video.assignee_ids, ['ovi'])
  assert.equal(video.due_on, '2026-11-01')
  assert.equal(firstLine(video.body), 'From Basecamp · to-do in “Content Improvements › Do Last”, written by Ovi Savescu on 13 August 2026')
  assert.equal(backLink(video.body), '10')
  const content = (video.body as Doc).content
  assert.equal(firstLine({ content: [content[1]] }), 'Assigned in Basecamp to James Vercellino.')
  /* The picture in its text, uploaded and put in its place. */
  const picture = content.find((n) => n.type === 'attachment')!
  assert.equal(f.files.find((x) => x.id === picture.attrs!.fileId)?.name, 'shot.png')
  assert.deepEqual(
    video.comments.map((c) => backLink(c)),
    ['11', '12'],
  )

  const footer = top.find((t) => t.title === 'Footer')!
  assert.equal(list(footer.list_id), 'Building')
  assert.deepEqual(label(footer.labels), ['Features Workflow'])
  const steps = f.tasks.filter((t) => t.parent_id === footer.id)
  assert.deepEqual(
    steps.map((s) => [s.title, s.done]),
    [
      ['Plan', true],
      ['Build', false],
    ],
  )
  assert.equal(list(top.find((t) => t.title === 'Hero')!.list_id), 'Backlog')

  const folderPath = (fid: string | null): string => {
    const folder = f.files.find((x) => x.id === fid)
    return folder ? `${folderPath(folder.folder_id)}/${folder.name}` : ''
  }
  const msg = f.files.find((x) => x.name === 'Mortgage calculator')!
  assert.equal(msg.kind, 'document')
  assert.equal(folderPath(msg.folder_id), '/Message Board')
  assert.equal(firstLine(msg.body), 'From Basecamp · message (Question), posted by Ovi Savescu on 13 August 2026')
  assert.equal(backLink(msg.comments[0]), '51')
  assert.equal(folderPath(f.files.find((x) => x.name === 'Team Info')!.folder_id), '/Brand Assets/Team')
  const logo = f.files.find((x) => x.name === 'logo.png')!
  assert.equal(folderPath(logo.folder_id), '/Logos')
  assert.equal(firstLine(logo.comments[0]), 'From Basecamp · uploaded by Ovi Savescu on 13 August 2026')
  assert.deepEqual(
    logo.comments.map((c) => backLink(c)),
    ['70', '71'],
  )
  assert.ok(f.files.some((x) => x.kind === 'folder' && x.name === 'Contracts'))
  assert.deepEqual(downloads.sort(), [
    'https://3.basecampapi.com/1/buckets/2/uploads/70/download/logo.png',
    'https://storage.3.basecamp.com/1/blobs/a/download/shot.png',
  ])

  const writes = f.writes.length
  const again = await copyProject(source(), f.m, { dryRun: false, download })
  assert.equal(f.writes.length, writes, 'the second run wrote nothing')
  const t = again.tally
  assert.deepEqual(
    [t.todos.new, t.cards.new, t.steps.new, t.messages.new, t.documents.new, t.files.new, t.comments.new, t.folders.new, t.lists, t.labels],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  )
  assert.deepEqual(
    [t.todos.there, t.cards.there, t.steps.there, t.messages.there, t.documents.there, t.files.there, t.comments.there, t.folders.there],
    /* Four folders: the board's folder is only looked for when a post still has to be copied into it. */
    [2, 2, 2, 1, 1, 1, 5, 4],
  )
})

test('a card in a column named like a finishing list stays open, and a blank step is not copied twice', async () => {
  const f = fakeMagoris()
  const s = source()
  s.cards[0]!.column = 'Done'
  s.cards[0]!.steps.push({ title: '   ', done: false, due_on: null, assignees: [] })
  await copyProject(s, f.m, { dryRun: false, download })
  const footer = f.tasks.find((t) => t.title === 'Footer')!
  const list = f.lists.find((l) => l.id === footer.list_id)!
  assert.equal(list.name, 'Done')
  assert.equal(list.finishes, false)
  const again = await copyProject(s, f.m, { dryRun: false, download })
  assert.equal(again.tally.steps.new, 0)
  assert.equal(again.tally.steps.there, 3)
})

test('without --into, only a project of the Basecamp name is reused, not one whose key matches', async () => {
  const f = fakeMagoris()
  const s = source()
  s.name = 'OTH'
  const { project } = await copyProject(s, f.m, { dryRun: true, download })
  assert.equal(project.made, true)
})

test('after a run that stopped part-way, the next one makes only what is missing', async () => {
  const f = fakeMagoris()
  await copyProject(source(), f.m, { dryRun: false, download })
  /* As if it had stopped after the video's first comment and before the card's last step. */
  const video = f.tasks.find((t) => t.title === 'Make new video content')!
  video.comments.pop()
  const build = f.tasks.findIndex((t) => t.title === 'Build')
  f.tasks.splice(build, 1)
  const before = f.writes.length
  const { tally } = await copyProject(source(), f.m, { dryRun: false, download })
  assert.deepEqual(f.writes.slice(before), ['comment', 'step'])
  assert.equal(tally.comments.new, 1)
  assert.equal(tally.steps.new, 1)
  assert.deepEqual(
    video.comments.map((c) => backLink(c)),
    ['11', '12'],
  )
})

test('--into names the project to add to, and one it cannot see stops the run', async () => {
  const f = fakeMagoris()
  await copyProject(source(), f.m, { dryRun: false, into: 'OTH', download })
  assert.equal(f.writes.includes('project'), false)
  assert.ok(f.tasks.every((t) => t.project === 'other'))
  await assert.rejects(copyProject(source(), f.m, { dryRun: true, into: 'NOPE', download }), /No Magoris project “NOPE”/)
})

test('a file Basecamp will not hand over is left behind with its link, not a broken copy', async () => {
  const f = fakeMagoris()
  const { tally } = await copyProject(source(), f.m, { dryRun: false, download: async () => null })
  assert.equal(
    f.files.some((x) => x.kind === 'upload'),
    false,
  )
  assert.equal(tally.files.new, 0)
  assert.equal(tally.left.length, 2)
  const video = f.tasks.find((t) => t.title === 'Make new video content')!
  const link = (video.body as Doc).content.find((n) => n.content?.[0]?.text === 'shot.png (in Basecamp)')
  assert.ok(link, 'the picture is a link to Basecamp instead')
})
