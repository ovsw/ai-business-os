/**
 * Small office files made in the test rather than kept as binaries — a PDF
 * with a line of words on each page, a workbook of sheets — for `read_file`.
 */
import { constants, crc32, deflateRawSync } from 'node:zlib'
import * as XLSX from 'xlsx'

/** A PDF of one page per string, each page's words in Helvetica. */
export function pdfOf(pages: string[]): Uint8Array<ArrayBuffer> {
  /* Object n is objects[n - 1]: the catalogue, the page tree, the font. */
  const objects: string[] = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const kids: number[] = []
  for (const words of pages) {
    const escaped = words.replace(/[\\()]/g, (c) => `\\${c}`)
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    const content = objects.length
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${content} 0 R >>`)
    kids.push(objects.length)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

/** A workbook of named sheets, each an array of rows, starting at `origin`
    (A1 unless said). */
export function xlsxOf(sheets: Record<string, (string | number)[][]>, origin = 'A1'): Uint8Array<ArrayBuffer> {
  const book = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = XLSX.utils.sheet_add_aoa(XLSX.utils.aoa_to_sheet([]), rows, { origin })
    /* Its range from `origin`, as a spreadsheet app writes it, not from A1. */
    sheet['!ref'] = XLSX.utils.encode_range({ s: XLSX.utils.decode_cell(origin), e: XLSX.utils.decode_range(sheet['!ref']!).e })
    XLSX.utils.book_append_sheet(book, sheet, name)
  }
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
}

const MB = 1 << 20

/* `mb` megabytes of spaces as raw deflate, in about a kilobyte for each:
   one megabyte flushed whole, repeated, and an empty last block. */
function spacesDeflated(mb: number): Buffer {
  const block = deflateRawSync(Buffer.alloc(MB, 0x20), { finishFlush: constants.Z_FULL_FLUSH })
  return Buffer.concat([...Array<Buffer>(mb).fill(block), Buffer.from([3, 0])])
}

/** A PDF of a few megabytes whose one page's content inflates to `mb`
    megabytes of spaces. */
export function pdfInflating(mb: number): Uint8Array<ArrayBuffer> {
  /* zlib's header, the deflate, and a checksum PDF readers do not check. */
  const stream = Buffer.concat([Buffer.from([0x78, 0x9c]), spacesDeflated(mb), Buffer.alloc(4)])
  const objects = [
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>'),
    Buffer.concat([Buffer.from(`<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`), stream, Buffer.from('\nendstream')]),
  ]
  const parts = [Buffer.from('%PDF-1.4\n')]
  let at = parts[0]!.length
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(at)
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')])
    parts.push(part)
    at += part.length
  })
  let tail = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) tail += `${String(o).padStart(10, '0')} 00000 n \n`
  tail += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`
  parts.push(Buffer.from(tail))
  return new Uint8Array(Buffer.concat(parts))
}

/** A workbook's zip of a few megabytes whose sheet inflates to `mb`
    megabytes of spaces, its sizes and checksum declared truly. */
export function xlsxInflating(mb: number): Uint8Array<ArrayBuffer> {
  const types = Buffer.from(
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>',
  )
  const one = Buffer.alloc(MB, 0x20)
  let sum = 0
  for (let i = 0; i < mb; i++) sum = crc32(one, sum)
  const entries = [
    { name: '[Content_Types].xml', data: types, method: 0, size: types.length, crc: crc32(types) },
    { name: 'xl/worksheets/sheet1.xml', data: spacesDeflated(mb), method: 8, size: Math.min(mb * MB, 0xffffffff), crc: sum },
  ]
  const local: Buffer[] = []
  const central: Buffer[] = []
  let at = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const head = Buffer.alloc(30)
    head.writeUInt32LE(0x04034b50, 0)
    head.writeUInt16LE(20, 4)
    head.writeUInt16LE(e.method, 8)
    head.writeUInt32LE(e.crc >>> 0, 14)
    head.writeUInt32LE(e.data.length, 18)
    head.writeUInt32LE(e.size, 22)
    head.writeUInt16LE(name.length, 26)
    local.push(head, name, e.data)
    const dir = Buffer.alloc(46)
    dir.writeUInt32LE(0x02014b50, 0)
    dir.writeUInt16LE(20, 4)
    dir.writeUInt16LE(20, 6)
    dir.writeUInt16LE(e.method, 10)
    dir.writeUInt32LE(e.crc >>> 0, 16)
    dir.writeUInt32LE(e.data.length, 20)
    dir.writeUInt32LE(e.size, 24)
    dir.writeUInt16LE(name.length, 28)
    dir.writeUInt32LE(at, 42)
    central.push(dir, name)
    at += 30 + name.length + e.data.length
  }
  const dir = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(dir.length, 12)
  end.writeUInt32LE(at, 16)
  return new Uint8Array(Buffer.concat([...local, dir, end]))
}
