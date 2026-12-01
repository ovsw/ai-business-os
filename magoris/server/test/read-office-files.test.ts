import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { app } from '../src/http/routes.js'
import { PDF_PAGES, SHEET_COLUMNS, SHEET_ROWS, setFilePool } from '../src/fileReading.js'
import { createPool } from '../src/mcp/markdownPool.js'
import { addPerson, bearerFor, closeDb, makeOwner } from './helpers.js'
import { pdfInflating, pdfOf, xlsxInflating, xlsxOf } from './fixtures-office.js'

after(async () => {
  await setFilePool(null)
  await closeDb()
})

/*
 * An agent reads a PDF's words and a spreadsheet's cells, cut to a size
 * and said to be cut, the agents spec "Files". A file
 * that will not open, or would hold a worker, is a note beside the link.
 */
const json = async (r: Response) => (await r.json()) as Record<string, unknown>
type Result = { content: { type: string; text?: string }[]; isError?: boolean }

async function setUp() {
  const owner = await makeOwner()
  const as = (token: string) => ({ 'content-type': 'application/json', authorization: `Bearer ${token}` })
  const { id: project } = (await json(
    await app.request('/api/projects', { method: 'POST', headers: as(owner.token), body: JSON.stringify({ name: 'Finance' }) }),
  )) as { id: string }
  const ben = await addPerson(owner.ctx, owner.workspaceId, 'member', [project])
  const made = await app.request('/api/tokens', {
    method: 'POST',
    headers: as(await bearerFor(ben.actorId, owner.workspaceId)),
    body: JSON.stringify({ name: 'Agent' }),
  })
  const token = (await json(made)).token as string
  let n = 0
  const read = async (fileId: string) => {
    const r = await json(
      await app.request('/mcp', {
        method: 'POST',
        headers: { ...as(token), accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: ++n,
          method: 'tools/call',
          params: { name: 'read_file', arguments: { file_id: fileId } },
        }),
      }),
    )
    const result = r.result as Result
    assert.notEqual(result.isError, true, result.content[0]?.text ?? '')
    const text = result.content[0]!.text!
    assert.ok(text.startsWith('<user_content source="file">'), text.slice(0, 80))
    return JSON.parse(/<user_content source="file">\n([\s\S]*)\n<\/user_content>/.exec(text)![1]!) as {
      text?: string
      truncated?: boolean
      pages?: number
      sheets?: { name: string; rows: number; columns: number }[]
      note?: string
      url: string
    }
  }
  const upload = async (name: string, bytes: Uint8Array<ArrayBuffer>, type: string) => {
    const form = new FormData()
    form.set('file', new File([bytes], name, { type }))
    const r = await app.request(`/api/projects/${project}/uploads`, {
      method: 'POST',
      headers: { authorization: `Bearer ${owner.token}` },
      body: form,
    })
    assert.equal(r.status, 201)
    return (await json(r)).id as string
  }
  return { read, upload }
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

test('read_file hands over a PDF as its words, page by page, and the first fifty of a long one', async () => {
  const { read, upload } = await setUp()
  const short = await read(await upload('brief.pdf', pdfOf(['Launch on Monday', 'Budget (draft)']), 'application/pdf'))
  assert.equal(short.text, '[Page 1]\nLaunch on Monday\n\n[Page 2]\nBudget (draft)')
  assert.equal(short.pages, 2)
  assert.equal(short.truncated, false)
  assert.ok(short.url)

  const long = await read(
    await upload('report.pdf', pdfOf(Array.from({ length: PDF_PAGES + 10 }, (_, i) => `Words of page ${i + 1}`)), 'application/pdf'),
  )
  assert.equal(long.pages, PDF_PAGES + 10)
  assert.equal(long.truncated, true)
  assert.ok(long.text!.includes(`Words of page ${PDF_PAGES}\n`), long.text!.slice(-200))
  assert.ok(!long.text!.includes(`Words of page ${PDF_PAGES + 1}`))
  assert.ok(long.text!.endsWith(`[Truncated: the first ${PDF_PAGES} of ${PDF_PAGES + 10} pages.]`), long.text!.slice(-100))
})

test('read_file hands over a workbook as CSV under each sheet name, cut to its rows and columns', async () => {
  const { read, upload } = await setUp()
  const book = await read(
    await upload(
      'budget.xlsx',
      xlsxOf({
        Budget: [
          ['Item', 'Cost'],
          ['Rent', 1200],
        ],
        Notes: [['Paid, late', 'yes']],
      }),
      XLSX_TYPE,
    ),
  )
  assert.equal(book.text, '## Budget\n\nItem,Cost\nRent,1200\n\n## Notes\n\n"Paid, late",yes')
  assert.deepEqual(book.sheets, [
    { name: 'Budget', rows: 2, columns: 2 },
    { name: 'Notes', rows: 1, columns: 2 },
  ])
  assert.equal(book.truncated, false)

  // Named for what it is even when the upload said nothing of its type.
  const rows = Array.from({ length: SHEET_ROWS + 100 }, (_, r) => Array.from({ length: SHEET_COLUMNS + 5 }, (_, c) => `r${r}c${c}`))
  const big = await read(await upload('big.xlsx', xlsxOf({ Log: rows }), 'application/octet-stream'))
  assert.equal(big.truncated, true)
  assert.deepEqual(big.sheets, [{ name: 'Log', rows: SHEET_ROWS + 100, columns: SHEET_COLUMNS + 5 }])
  assert.ok(
    big.text!.includes(`r0c${SHEET_COLUMNS - 1}`) &&
      !big.text!.includes(`r0c${SHEET_COLUMNS},`) &&
      !big.text!.includes(`r0c${SHEET_COLUMNS}\n`),
  )
  assert.ok(!big.text!.includes(`r${SHEET_ROWS}c0`))
  assert.match(big.text!, /\[Truncated: "Log": the first 500 of 600 rows and 50 of 55 columns\..*\]$/)
})

test('a sheet that starts below row 1 is cut where it is parsed, and says so', async () => {
  const { read, upload } = await setUp()
  // Rows 3 to 502: the sheet's rows past 500 are never parsed.
  const low = await read(
    await upload('low.xlsx', xlsxOf({ Log: Array.from({ length: SHEET_ROWS }, (_, r) => [`v${r + 3}`]) }, 'A3'), XLSX_TYPE),
  )
  assert.deepEqual(low.sheets, [{ name: 'Log', rows: SHEET_ROWS, columns: 1 }])
  assert.equal(low.truncated, true)
  assert.ok(low.text!.includes(`v${SHEET_ROWS}\n`) && !low.text!.includes(`v${SHEET_ROWS + 1}`), low.text!.slice(-200))
  assert.match(low.text!, new RegExp(`\\[Truncated: "Log": the first ${SHEET_ROWS - 2} of ${SHEET_ROWS} rows and 1 of 1 columns\\.\\]$`))

  // Rows 3 to 500: all of it, and not said to be cut.
  const fits = await read(
    await upload('fits.xlsx', xlsxOf({ Log: Array.from({ length: SHEET_ROWS - 2 }, (_, r) => [`v${r + 3}`]) }, 'A3'), XLSX_TYPE),
  )
  assert.equal(fits.truncated, false)
  assert.ok(fits.text!.endsWith(`v${SHEET_ROWS}`), fits.text!.slice(-50))
})

test('a PDF or workbook that inflates to gigabytes is stopped by the memory cap, and the server holds its memory', async () => {
  const { read, upload } = await setUp()
  // The real reader, with a cap of 128 MB and a clock too long to be what stops it.
  await setFilePool(
    createPool({
      file: new URL('../src/fileTextWorker.ts', import.meta.url),
      label: 'files',
      size: 1,
      timeoutMs: 60_000,
      resourceLimits: { maxOldGenerationSizeMb: 64 },
      processMemoryMb: 128,
    }),
  )
  try {
    const bombs = [
      { name: 'bomb.pdf', bytes: pdfInflating(4096), type: 'application/pdf', what: 'PDF' },
      { name: 'bomb.xlsx', bytes: xlsxInflating(4096), type: XLSX_TYPE, what: 'spreadsheet' },
    ]
    for (const bomb of bombs) {
      // A few megabytes stored, four gigabytes once inflated.
      assert.ok(bomb.bytes.length < 5 * 1024 * 1024, `${bomb.bytes.length}`)
      const id = await upload(bomb.name, bomb.bytes, bomb.type)
      const before = process.memoryUsage().rss
      const began = Date.now()
      const got = await read(id)
      const took = Date.now() - began
      assert.equal(got.note, `This ${bomb.what} is too complex to read here. Open the link.`)
      assert.ok(took < 15_000, `${bomb.name} took ${took} ms`)
      // None of it in this process, the server's.
      assert.ok(process.memoryUsage().rss - before < 64 * 1024 * 1024, 'the server grew')
    }
    const fine = await read(await upload('after.pdf', pdfOf(['Still standing']), 'application/pdf'))
    assert.equal(fine.text, '[Page 1]\nStill standing')
  } finally {
    await setFilePool(null)
  }
})

test('a CSV past the size read whole comes as its first lines, said to be cut', async () => {
  const { read, upload } = await setUp()
  const line = 'id,name,amount\n'
  const body = line + Array.from({ length: 12_000 }, (_, i) => `${i},Person ${i},${i * 3}`).join('\n')
  assert.ok(body.length > 200 * 1024)
  const csv = await read(await upload('people.csv', new TextEncoder().encode(body), 'text/csv'))
  assert.equal(csv.truncated, true)
  assert.ok(csv.text!.startsWith(line))
  const [kept, said] = csv.text!.split('\n\n[Truncated: ')
  assert.ok(body.startsWith(`${kept}\n`), 'cut at the end of a line')
  assert.match(said!, /^the first [\d,]+ lines, 200 KB of \d+ KB\.\]$/)
})

test('a damaged, false or locked file is a note beside the link, and the next file reads', async () => {
  const { read, upload } = await setUp()
  const broken = await read(await upload('broken.pdf', new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Catalog'), 'application/pdf'))
  assert.equal(broken.text, undefined)
  assert.equal(broken.note, 'This PDF could not be read. Open the link.')
  assert.ok(broken.url)

  const notPdf = await read(await upload('notes.pdf', new TextEncoder().encode('just words'), 'application/pdf'))
  assert.equal(notPdf.note, 'This is not a PDF that can be read. Open the link.')

  const zipped = await read(await upload('sheet.xlsx', new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9, 9]), XLSX_TYPE))
  assert.equal(zipped.note, 'This spreadsheet could not be read. Open the link.')

  const fine = await read(await upload('after.pdf', pdfOf(['Still here']), 'application/pdf'))
  assert.equal(fine.text, '[Page 1]\nStill here')
})

test('a file that would hold a worker or eat its memory is refused as too complex, and the worker replaced', async () => {
  const { read, upload } = await setUp()
  await setFilePool(
    createPool({
      file: new URL('./files-hostile-worker.ts', import.meta.url),
      label: 'files',
      size: 1,
      timeoutMs: 1_000,
      resourceLimits: { maxOldGenerationSizeMb: 64 },
      processMemoryMb: 128,
    }),
  )
  try {
    const spun = await read(await upload('spin.pdf', new TextEncoder().encode('%PDF-1.4 spin'), 'application/pdf'))
    assert.equal(spun.note, 'This PDF is too complex to read here. Open the link.')
    const hogged = await read(await upload('hog.xlsx', new TextEncoder().encode('hog'), XLSX_TYPE))
    assert.equal(hogged.note, 'This spreadsheet is too complex to read here. Open the link.')
    // The worker in its place reads as before.
    const fine = await read(await upload('fine.pdf', pdfOf(['After the storm']), 'application/pdf'))
    assert.equal(fine.text, '[Page 1]\nAfter the storm')
  } finally {
    await setFilePool(null)
  }
})
