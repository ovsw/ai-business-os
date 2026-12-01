/**
 * A PDF's words and a workbook's cells, as text an agent can read —
 * `read_file`, the agents spec "Files".
 *
 * Run by `fileTextWorker.ts` only: the main thread never opens somebody
 * else's PDF or workbook (`fileReading.ts` says why). Each is cut to the
 * limits there, and the text says where it was cut, so a model never takes
 * the first fifty pages for the whole of a report.
 *
 * Neither parser is given a way out: no fonts, no files and no network are
 * named to PDF.js, and SheetJS is handed bytes and nothing it could fetch
 * with. Neither carries `eval` or `new Function` in the versions pinned
 * (PDF.js 5 dropped the compiled path its old `isEvalSupported` guarded).
 */

import { getDocumentProxy } from 'unpdf'
import * as XLSX from 'xlsx'
import { type FileJob, type FileText, PDF_PAGES, SHEET_COLUMNS, SHEET_ROWS, SHEETS, type Sheet, TEXT_CHARS } from './fileReading.js'

/** What a file says: its text, or why it has none. A file it cannot open
    is `unreadable`, never a thrown error. */
export async function textOf(job: FileJob): Promise<FileText> {
  try {
    return job.kind === 'pdf' ? await pdfText(job.bytes) : sheetText(job.bytes)
  } catch (e) {
    if ((e as { name?: string }).name === 'PasswordException') return { error: 'locked' }
    /* Not the file being damaged: the worker's memory cap reached. */
    if (e instanceof RangeError && /alloc/i.test(e.message)) throw e
    return { error: 'unreadable' }
  }
}

/* Runs of spaces as one, a line's edges trimmed, no more than one blank
   line in a row — what unpdf's merge does, kept here per page. */
const tidy = (t: string) =>
  t
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** The words of a PDF's first pages, each headed with its number. */
async function pdfText(bytes: Uint8Array): Promise<FileText> {
  /* A plain Uint8Array: the pool's channel hands a Buffer, which PDF.js refuses. */
  const pdf = await getDocumentProxy(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
    useSystemFonts: false,
    disableFontFace: true,
    enableXfa: false,
    /* No font, character map or WebAssembly is fetched from anywhere. */
    standardFontDataUrl: undefined,
    cMapUrl: undefined,
    useWorkerFetch: false,
    useWasm: false,
    verbosity: 0,
  })
  try {
    const pages = pdf.numPages
    const parts: string[] = []
    let chars = 0
    let cut: string | null = null
    for (let n = 1; n <= Math.min(pages, PDF_PAGES); n++) {
      const page = await pdf.getPage(n)
      const content = await page.getTextContent()
      page.cleanup()
      const words = tidy(content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(''))
      const part = `[Page ${n}]\n${words}`
      if (chars + part.length > TEXT_CHARS) {
        parts.push(part.slice(0, Math.max(0, TEXT_CHARS - chars)))
        cut = `Truncated at ${TEXT_CHARS.toLocaleString('en')} characters, on page ${n} of ${pages}.`
        break
      }
      parts.push(part)
      chars += part.length + 2
    }
    if (!cut && pages > PDF_PAGES) cut = `Truncated: the first ${PDF_PAGES} of ${pages} pages.`
    const text = parts.join('\n\n')
    return { text: cut ? `${text}\n\n[${cut}]` : text, truncated: cut !== null, pages }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

/** A workbook's first sheets as CSV, each under its name. */
function sheetText(bytes: Uint8Array): FileText {
  const book = XLSX.read(bytes, {
    type: 'array',
    /* Rows past these are not parsed at all, so a sheet of a million rows
       costs what five hundred do. One more to know there were more.
       Counted from the sheet's row 1, not from its first row used: so is
       the cut below. */
    sheetRows: SHEET_ROWS + 1,
    dense: true,
    cellFormula: false,
    cellHTML: false,
    cellStyles: false,
    bookVBA: false,
    bookFiles: false,
    WTF: false,
  })
  const names = book.SheetNames
  const sheets: Sheet[] = []
  const parts: string[] = []
  const cuts: string[] = []
  let chars = 0
  for (const name of names.slice(0, SHEETS)) {
    const sheet = book.Sheets[name]
    const whole = sheet?.['!fullref'] ?? sheet?.['!ref']
    if (!sheet || !whole) {
      sheets.push({ name, rows: 0, columns: 0 })
      parts.push(`## ${name}\n\n(empty)`)
      continue
    }
    const all = XLSX.utils.decode_range(whole)
    const rows = all.e.r - all.s.r + 1
    const columns = all.e.c - all.s.c + 1
    /* Cut to the top left before it is written out: to the sheet's row
       500, as parsed, however far down its first row is. */
    const end = { r: Math.min(all.e.r, SHEET_ROWS - 1), c: Math.min(all.e.c, all.s.c + SHEET_COLUMNS - 1) }
    const shownRows = Math.max(0, end.r - all.s.r + 1)
    const shownColumns = end.c - all.s.c + 1
    sheet['!ref'] = XLSX.utils.encode_range({ s: all.s, e: end })
    sheets.push({ name, rows, columns })
    if (shownRows < rows || shownColumns < columns) {
      cuts.push(`"${name}": the first ${shownRows} of ${rows} rows and ${shownColumns} of ${columns} columns.`)
    }
    const csv = shownRows ? XLSX.utils.sheet_to_csv(sheet, { blankrows: false, strip: true }) : ''
    const part = `## ${name}\n\n${csv}`
    if (chars + part.length > TEXT_CHARS) {
      parts.push(part.slice(0, Math.max(0, TEXT_CHARS - chars)))
      cuts.push(`Cut at ${TEXT_CHARS.toLocaleString('en')} characters, in "${name}".`)
      chars = TEXT_CHARS
      break
    }
    parts.push(part)
    chars += part.length + 2
  }
  if (names.length > SHEETS) cuts.push(`The first ${SHEETS} of ${names.length} sheets.`)
  const text = parts.join('\n\n')
  return {
    text: cuts.length ? `${text}\n\n[Truncated: ${cuts.join(' ')}]` : text,
    truncated: cuts.length > 0,
    sheets,
  }
}
