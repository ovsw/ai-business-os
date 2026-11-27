import type { Attached } from './upload.js'

/**
 * A rich-text body, in and out.
 *
 * The four entities all keep their prose as a document rather than as a
 * string, because a body carries mentions and links and those are structure,
 * not punctuation. Everything the web writes is still one paragraph of plain
 * text, so this is the pair of functions that stands between the two — and
 * it stood in two files, one per screen that has a body, which is two
 * chances for the shapes to drift apart from each other.
 */
/** Something # or @ named on a plain line: the words it was written as, and the node it stands for. */
export type Named = { label: string; node: { type: 'taskref' | 'docref' | 'mention'; attrs: Record<string, unknown> } }

/**
 * A line of words, with what # and @ named in it made into the nodes they are.
 *
 * Longest first, and only where the words end there: `@Sam` is not the
 * start of `@Samantha`, and with both on a line the shorter one took the
 * longer one's first letters and left "antha" behind it.
 */
function line(text: string, named: readonly Named[]): unknown[] {
  let parts: unknown[] = [{ type: 'text', text }]
  for (const n of [...named].sort((a, b) => b.label.length - a.label.length)) {
    parts = parts.flatMap((p) => {
      const t = p as { type: string; text?: string }
      if (t.type !== 'text' || !t.text) return [p]
      const at = whole(t.text, n.label)
      if (at < 0) return [p]
      const before = t.text.slice(0, at)
      const after = t.text.slice(at + n.label.length)
      return [...(before ? [{ type: 'text', text: before }] : []), n.node, ...(after ? [{ type: 'text', text: after }] : [])]
    })
  }
  return parts
}

/** Where `label` stands in `text` as a whole — not followed by more of a word. */
function whole(text: string, label: string): number {
  for (let at = text.indexOf(label); at >= 0; at = text.indexOf(label, at + 1)) {
    const next = text.slice(at + label.length, at + label.length + 2)
    if (!/^[\p{L}\p{N}_]/u.test(next)) return at
  }
  return -1
}

export const asDoc = (text: string, attached: readonly Attached[] = [], named: readonly Named[] = []) => ({
  type: 'doc',
  content: [
    ...(text ? [{ type: 'paragraph', content: line(text, named) }] : []),
    /*
     * A file is a node in the body, not a field beside it.
     *
     * It is how a picture already lives in a task's description, so a comment
     * or a message carrying one needs nothing new to store it and nothing new
     * to draw it — `docs/specs/rich-text.md`. A separate "attachments" column
     * would be a second place a file can be, with its own lifetime and its
     * own question about who may see it.
     */
    ...attached.map((a) => ({
      type: 'attachment',
      attrs: {
        fileId: a.id,
        name: a.name,
        kind: a.kind,
        /* Its size and a blurred glance, so a reader keeps its room and
           shows it at once — `measure` in `data/upload.ts`. */
        ...(a.pixelWidth && a.pixelHeight ? { pixelWidth: a.pixelWidth, pixelHeight: a.pixelHeight } : {}),
        ...(a.blur ? { blur: a.blur } : {}),
      },
    })),
  ],
})

/** What was written, as a person typed it, for a field to be edited in. */
export function plain(body: unknown): string {
  const doc = body as { content?: { content?: Inline[] }[] }
  return doc?.content?.map((p) => p.content?.map((t) => t.text ?? namedAs(t)?.label ?? '').join('') ?? '').join('\n') ?? ''
}

type Inline = { type?: string; text?: string; attrs?: Record<string, unknown> }

/**
 * A person, a task or a document named inline, as the words a line shows
 * it by — the same words the comment line writes it as, so an edit that
 * leaves them alone keeps the thing they stand for. A comment that named
 * somebody lost the name entirely the first time it was edited: the node
 * has no text, and the field was filled from the text.
 * `docs/specs/task-mentions.md`.
 */
function namedAs(t: Inline): Named | null {
  const a = t.attrs ?? {}
  if (t.type === 'mention') return { label: `@${String(a.label ?? '')}`, node: t as Named['node'] }
  if (t.type === 'taskref') {
    return { label: `${a.key ? `${String(a.key)}-` : '#'}${String(a.number ?? '')} ${String(a.title ?? '')}`, node: t as Named['node'] }
  }
  if (t.type === 'docref') return { label: String(a.title ?? ''), node: t as Named['node'] }
  return null
}

/* What the line a comment is written on can hold — `ui/ChatComposer.tsx`:
   words, their marks, the two lists, a quote, code, and who or what they
   name. */
const LINE_NODES = new Set([
  'paragraph',
  'text',
  'hardBreak',
  'bulletList',
  'orderedList',
  'listItem',
  'blockquote',
  'codeBlock',
  'mention',
  'taskref',
  'docref',
])
const LINE_MARKS = new Set(['bold', 'italic', 'underline', 'strike', 'code', 'link'])

type Block = { type?: string; marks?: { type?: string }[]; content?: Block[] }

function fits(n: Block): boolean {
  return LINE_NODES.has(n.type ?? '') && (n.marks ?? []).every((m) => LINE_MARKS.has(m.type ?? '')) && (n.content ?? []).every(fits)
}

/**
 * A body in two: what the line can be given to change, and the rest.
 *
 * Editing a comment means editing what somebody wrote on the line. A body
 * can also hold a picture, a link's card, or — written by a tool — a heading
 * or a table, and the line knows none of those: handed one, it would open
 * empty, and the edit would save that. They stay beside the line, each with
 * a way to take it out, and go after the words when the edit is kept.
 */
export function lineParts(body: unknown): { words: unknown[]; extras: unknown[] } {
  const all = ((body as { content?: Block[] } | null)?.content ?? []) as Block[]
  return { words: all.filter(fits), extras: all.filter((n) => !fits(n)) }
}

/** Without the empty lines before and after what was written. */
export function trimmed(content: readonly unknown[]): unknown[] {
  const blank = (n: unknown) => {
    const b = n as Block
    return b.type === 'paragraph' && !(b.content ?? []).length
  }
  let from = 0
  let to = content.length
  while (from < to && blank(content[from])) from++
  while (to > from && blank(content[to - 1])) to--
  return content.slice(from, to)
}

/** A body with a link's card under its words, when one was kept. */
export function withCard<T extends { content: unknown[] }>(doc: T, card: { url: string } | null | undefined): T {
  return card ? { ...doc, content: [...doc.content, { type: 'preview', attrs: card }] } : doc
}
