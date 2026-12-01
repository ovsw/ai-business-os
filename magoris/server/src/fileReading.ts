/**
 * A PDF's text and a spreadsheet's cells, read for an agent off the thread
 * that answers everybody — `read_file`, the agents spec "Files".
 *
 * The file is somebody else's and the parsers are large: a PDF can be built
 * to loop, a workbook or a PDF's streams to inflate to gigabytes. So neither
 * is ever opened in the server's process. A worker process of its own pool
 * reads it (`fileTextWorker.ts`, the pool `markdownPool.ts` keeps), with
 * five seconds and 512 MB past what node starts with to do it in; past
 * either the worker is ended and replaced, and the file refused as too
 * complex. A process, not a thread: what the parsers inflate is held in
 * buffers outside the JavaScript heap, which a thread's memory limit does
 * not count, so a thread could take the whole server down with it. The
 * kernel's data limit on the process counts everything (Linux, where
 * Magoris runs). What comes back is bounded below, and says when it was cut.
 *
 * This file holds no parser — only the limits and the pool — so the main
 * thread never loads `unpdf` or SheetJS. `fileText.ts` is what the worker
 * runs.
 */

import { createPool, type Pool } from './mcp/markdownPool.js'

/** The most of a PDF or a workbook read at all; past it, the link alone. */
export const READ_DOC_BYTES = 10 * 1024 * 1024
/** The most of a PDF's pages read, in order from the first. */
export const PDF_PAGES = 50
/** The most sheets of a workbook read, in its own order. */
export const SHEETS = 5
/** The most rows and columns of each sheet, from its top left. */
export const SHEET_ROWS = 500
export const SHEET_COLUMNS = 50
/** The most characters handed over of either, whatever the counts above. */
export const TEXT_CHARS = 100_000
/** The memory a worker may take past what node starts with, heap and
    buffers together. */
export const WORKER_MB = 512

export type FileJob = { kind: 'pdf' | 'sheet'; bytes: Uint8Array }
export type Sheet = { name: string; rows: number; columns: number }
export type FileText =
  | { text: string; truncated: boolean; pages?: number; sheets?: Sheet[] }
  /* Not a file of that kind, damaged, or locked with a password. */
  | { error: 'unreadable' | 'locked' }

const WORKER = new URL(`./fileTextWorker.${import.meta.url.endsWith('.ts') ? 'ts' : 'js'}`, import.meta.url)

let shared: Pool<FileJob, FileText> | null = null

/**
 * One file read by a worker. Refused with `TooComplex` when it took more
 * than five seconds or more memory than a worker may, with `Busy` when too
 * much is waiting or `caller` already has two in hand.
 */
export function readFileText(job: FileJob, caller?: string): Promise<FileText> {
  shared ??= createPool<FileJob, FileText>({
    file: WORKER,
    label: 'files',
    /* Rarely wanted, and each holds a parser's worth of memory: two at
       most, started the first time a file is read. */
    size: 2,
    timeoutMs: 5_000,
    maxQueue: 16,
    queueWaitMs: 10_000,
    perCaller: 2,
    resourceLimits: { maxOldGenerationSizeMb: 256 },
    processMemoryMb: WORKER_MB,
  })
  return shared.read(job, caller)
}

/** For tests: the shared pool stopped, and another — or none — in its place. */
export async function setFilePool(next: Pool<FileJob, FileText> | null): Promise<void> {
  const p = shared
  shared = next
  await p?.close()
}
