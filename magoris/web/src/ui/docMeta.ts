/*
 * What a row in Files says under its name, and what a pinned card says under
 * it. A written document's row says who wrote it and when it last changed —
 * "Yuri · Updated 2m ago" — since every row in Docs is a document and the
 * word "Document" took the place of what a reader scans the list for. An
 * upload keeps what it is and its size, then who put it there.
 *
 * `what` is the row's kind in words (see `what` in Docs.tsx); `updated` is
 * "Updated 2m ago" already in words, or null when the row has no change time.
 */

type Row = { kind: string; author_name?: string | null }

export function rowMeta(f: Row, what: string, updated: string | null): string {
  if (f.kind === 'document') return [f.author_name, updated ?? what].filter(Boolean).join(' · ')
  return f.author_name && f.kind !== 'folder' ? `${what} · ${f.author_name}` : what
}

export function cardMeta(f: Row, what: string, updated: string | null): string {
  return [f.kind !== 'folder' ? f.author_name : null, updated ?? what].filter(Boolean).join(' · ')
}
