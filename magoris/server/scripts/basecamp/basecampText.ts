/**
 * Basecamp's rich text as the document the editor keeps.
 *
 * Built as nodes, not as Markdown first: Magoris's Markdown has no escapes,
 * so a to-do that said `*not* this` or began with `#` would have come out
 * italic or as a heading. Basecamp writes a small set of tags (Trix and
 * Lexxy: `div`, `p`, `br`, `strong`, `em`, `del`, `a`, `h1`–`h3`, lists,
 * `blockquote`, `pre`, `hr`, tables) and its own `bc-attachment` for
 * mentions, embeds and files. Any other tag is dropped and its words kept.
 *
 * A file in the text comes out as an `attachment` node carrying where
 * Basecamp keeps it (`attrs.basecamp`); the copy uploads it and swaps that
 * for the uploaded file, or for a link when it cannot.
 */

export type Mark = { type: string; attrs?: Record<string, unknown> }
export type Node = {
  type: string
  attrs?: Record<string, unknown>
  content?: Node[]
  text?: string
  marks?: Mark[]
}
export type Doc = { type: 'doc'; content: Node[] }
/** A file in Basecamp's text, still in Basecamp. */
export type InlineFile = { href: string; filename: string; contentType: string; size: number | null; caption: string }

type El = { name: string; attrs: Record<string, string>; children: Tree[] }
type Tree = El | string

const VOID = new Set(['br', 'img', 'hr', 'input', 'meta', 'link', 'source', 'wbr', 'col'])
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…' }

export const decode = (s: string): string =>
  s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]{2,8});/gi, (all, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    }
    return ENTITY[e.toLowerCase()] ?? all
  })

function attrsOf(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  for (const m of tag.matchAll(re)) out[m[1]!.toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '')
  return out
}

/** A forgiving tree: an unclosed tag ends with its parent, a stray close is ignored. */
export function parse(html: string): El {
  const root: El = { name: '#root', attrs: {}, children: [] }
  const stack: El[] = [root]
  const text = html
  let i = 0
  while (i < text.length) {
    const lt = text.indexOf('<', i)
    if (lt === -1) {
      stack.at(-1)!.children.push(decode(text.slice(i)))
      break
    }
    if (lt > i) stack.at(-1)!.children.push(decode(text.slice(i, lt)))
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt)
      i = end === -1 ? text.length : end + 3
      continue
    }
    /* The end of the tag, past any `>` inside a quoted attribute. */
    let gt = lt + 1
    let quote: string | null = null
    for (; gt < text.length; gt++) {
      const ch = text[gt]
      if (quote) {
        if (ch === quote) quote = null
      } else if (ch === '"' || ch === "'") quote = ch
      else if (ch === '>') break
    }
    const tag = text.slice(lt + 1, gt)
    i = gt + 1
    if (tag.startsWith('/')) {
      const name = tag.slice(1).trim().toLowerCase()
      const at = stack.findLastIndex((e) => e.name === name)
      if (at > 0) stack.length = at
      continue
    }
    if (tag.startsWith('!') || tag.startsWith('?')) continue
    const name = (/^[a-zA-Z][-a-zA-Z0-9]*/.exec(tag)?.[0] ?? '').toLowerCase()
    if (!name) {
      stack.at(-1)!.children.push(decode(text.slice(lt, gt + 1)))
      continue
    }
    const el: El = { name, attrs: attrsOf(tag.slice(name.length)), children: [] }
    stack.at(-1)!.children.push(el)
    if (!VOID.has(name) && !tag.endsWith('/')) stack.push(el)
  }
  return root
}

const textOf = (t: Tree): string => (typeof t === 'string' ? t : t.children.map(textOf).join(''))
const find = (t: Tree, name: string): El | null => {
  if (typeof t === 'string') return null
  if (t.name === name) return t
  for (const c of t.children) {
    const f = find(c, name)
    if (f) return f
  }
  return null
}
const safe = (href: string | undefined): href is string => !!href && /^(https?:|mailto:)/i.test(href)

const BLOCK = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'ul',
  'ol',
  'li',
  'blockquote',
  'pre',
  'hr',
  'table',
  'figure',
  'figcaption',
  'section',
  'article',
  'header',
  'footer',
  'details',
  'summary',
])

type Attachment = { block: Node } | { inline: Node[] }

/** What one `bc-attachment` is: a mention's name, an embed's link, a rule, or a file. */
function attachment(el: El): Attachment {
  const a = el.attrs
  const type = a['content-type'] ?? ''
  if (type === 'application/vnd.basecamp.mention') {
    const name = (textOf(find(el, 'figcaption') ?? el).trim() || find(el, 'img')?.attrs.alt || 'someone').replace(/\s+/g, ' ')
    return { inline: [{ type: 'text', text: `@${name}` }] }
  }
  if (type === 'application/vnd.basecamp.horizontal-rule') return { block: { type: 'horizontalRule' } }
  const caption = (a.caption || '').trim()
  const href = a.href
  if (safe(href) && !type.startsWith('embed/') && !type.startsWith('application/vnd.basecamp.')) {
    const file: InlineFile = {
      href,
      filename: (a.filename || caption || 'file').trim(),
      contentType: type || 'application/octet-stream',
      size: a.filesize ? Number(a.filesize) || null : null,
      caption,
    }
    return { block: { type: 'attachment', attrs: { basecamp: file } } }
  }
  /* An embed (a video, a link card): its address, as a link. */
  const iframe = find(el, 'iframe')?.attrs.src
  const to = [iframe, href, a.url].find(safe)
  const words = caption || (a.filename && a.filename !== 'Add a caption...' ? a.filename : '') || to || ''
  if (!to) return { inline: words ? [{ type: 'text', text: words }] : [] }
  return { block: { type: 'paragraph', content: [{ type: 'text', text: words, marks: [{ type: 'link', attrs: { href: to } }] }] } }
}

const MARK: Record<string, string> = {
  strong: 'bold',
  b: 'bold',
  em: 'italic',
  i: 'italic',
  del: 'strike',
  s: 'strike',
  strike: 'strike',
  code: 'code',
}

function withMark(marks: Mark[], m: Mark): Mark[] {
  return marks.some((x) => x.type === m.type) ? marks : [...marks, m]
}

/**
 * The blocks of a run of children. Words and inline tags gather into the
 * paragraph being written; a block tag ends it and writes its own.
 */
function blocks(children: Tree[], pre = false): Node[] {
  const out: Node[] = []
  let line: Node[] = []
  const flush = () => {
    /* Spaces at the edges of a paragraph are the markup's, not the writer's. */
    while (line.length && line[0]!.type === 'hardBreak') line.shift()
    while (line.length && line.at(-1)!.type === 'hardBreak') line.pop()
    const first = line[0]
    if (first?.text !== undefined) first.text = first.text.replace(/^\s+/, '')
    const last = line.at(-1)
    if (last?.text !== undefined) last.text = last.text.replace(/\s+$/, '')
    const kept = line.filter((n) => n.type !== 'text' || n.text)
    if (kept.length) out.push({ type: 'paragraph', content: kept })
    line = []
  }
  const inline = (t: Tree, marks: Mark[]) => {
    if (typeof t === 'string') {
      const text = pre ? t : t.replace(/\s+/g, ' ')
      if (!text) return
      /* One space between two runs, not two. */
      const prev = line.at(-1)
      const said = prev?.text !== undefined && /\s$/.test(prev.text) && text.startsWith(' ') ? text.slice(1) : text
      if (said) line.push(marks.length ? { type: 'text', text: said, marks } : { type: 'text', text: said })
      return
    }
    const name = t.name
    if (name === 'br') return void line.push({ type: 'hardBreak' })
    if (name === 'bc-attachment') {
      const a = attachment(t)
      if ('inline' in a) {
        for (const n of a.inline) line.push(marks.length ? { ...n, marks } : n)
        return
      }
      flush()
      out.push(a.block)
      return
    }
    if (BLOCK.has(name) || name === 'iframe') {
      flush()
      out.push(...block(t))
      return
    }
    if (name === 'script' || name === 'style') return
    if (name === 'img') {
      const src = t.attrs.src
      const alt = (t.attrs.alt || t.attrs.title || '').trim()
      if (safe(src)) line.push({ type: 'text', text: alt || src, marks: withMark(marks, { type: 'link', attrs: { href: src } }) })
      return
    }
    let next = marks
    if (MARK[name]) next = withMark(marks, { type: MARK[name] })
    if (name === 'a' && safe(t.attrs.href)) next = withMark(marks, { type: 'link', attrs: { href: t.attrs.href } })
    for (const c of t.children) inline(c, next)
  }
  for (const c of children) inline(c, [])
  flush()
  return out
}

const paragraphsOr = (nodes: Node[]): Node[] => (nodes.length ? nodes : [{ type: 'paragraph' }])

function block(el: El): Node[] {
  switch (el.name) {
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6': {
      /* Its words are the heading; a file or other block inside it follows, in order. */
      const out: Node[] = []
      for (const n of blocks(el.children)) {
        if (n.type !== 'paragraph') out.push(n)
        else if (n.content?.length) {
          const last = out.at(-1)
          if (last?.type === 'heading') last.content!.push({ type: 'hardBreak' }, ...n.content)
          else out.push({ type: 'heading', attrs: { level: Math.min(3, Number(el.name[1])) }, content: [...n.content] })
        }
      }
      return out
    }
    case 'ul':
    case 'ol': {
      const items = el.children
        .filter((c): c is El => typeof c !== 'string' && c.name === 'li')
        .map((li) => ({ type: 'listItem', content: paragraphsOr(blocks(li.children)) }))
      return items.length ? [{ type: el.name === 'ul' ? 'bulletList' : 'orderedList', content: items }] : []
    }
    case 'blockquote': {
      const inner = blocks(el.children)
      return inner.length ? [{ type: 'blockquote', content: inner }] : []
    }
    case 'pre': {
      const code = textOf(el).replace(/\n$/, '')
      return code ? [{ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: code }] }] : []
    }
    case 'hr':
      return [{ type: 'horizontalRule' }]
    case 'table':
      return table(el)
    case 'iframe':
      return safe(el.attrs.src)
        ? [{ type: 'paragraph', content: [{ type: 'text', text: el.attrs.src, marks: [{ type: 'link', attrs: { href: el.attrs.src } }] }] }]
        : []
    default:
      return blocks(el.children)
  }
}

function table(el: El): Node[] {
  const rows: El[] = []
  const walk = (t: Tree) => {
    if (typeof t === 'string') return
    if (t.name === 'tr') rows.push(t)
    else if (t.name !== 'table' || t === el) t.children.forEach(walk)
  }
  walk(el)
  const made = rows
    .map((tr) => ({
      type: 'tableRow',
      content: tr.children
        .filter((c): c is El => typeof c !== 'string' && (c.name === 'td' || c.name === 'th'))
        .map((cell) => ({ type: cell.name === 'th' ? 'tableHeader' : 'tableCell', content: paragraphsOr(blocks(cell.children)) })),
    }))
    .filter((r) => r.content.length)
  return made.length ? [{ type: 'table', content: made }] : []
}

/** Basecamp's HTML as the blocks of a body. */
export function basecampBlocks(html: string | null | undefined): Node[] {
  if (!html) return []
  return blocks(parse(html).children)
}

/** The files a body still holds in Basecamp, in order. */
export function inlineFiles(nodes: Node[]): InlineFile[] {
  const out: InlineFile[] = []
  const walk = (n: Node) => {
    const f = n.type === 'attachment' ? (n.attrs?.basecamp as InlineFile | undefined) : undefined
    if (f) out.push(f)
    n.content?.forEach(walk)
  }
  nodes.forEach(walk)
  return out
}

/** Each file still in Basecamp, swapped for what `swap` makes of it. */
export function swapFiles(nodes: Node[], swap: (f: InlineFile) => Node): Node[] {
  return nodes.map((n) => {
    const f = n.type === 'attachment' ? (n.attrs?.basecamp as InlineFile | undefined) : undefined
    if (f) return swap(f)
    return n.content ? { ...n, content: swapFiles(n.content, swap) } : n
  })
}
