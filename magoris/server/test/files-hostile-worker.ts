/**
 * A files worker for `read-office-files.test.ts`: the real reader, except
 * for a file whose bytes say `spin` — one that never finishes — or `hog`,
 * one that eats memory until it is stopped. What a PDF built to loop or a
 * workbook built to swell would do, without having to build one.
 */

import { parentPort } from 'node:worker_threads'
import type { FileJob } from '../src/fileReading.js'
import { textOf } from '../src/fileText.js'

const port = parentPort!
port.on('message', async (job: FileJob) => {
  const said = Buffer.from(job.bytes).toString('latin1')
  if (said.includes('spin')) for (;;);
  if (said.includes('hog')) {
    const kept: number[][] = []
    for (;;) kept.push(new Array(1_000_000).fill(kept.length))
  }
  port.postMessage({ ok: true, doc: await textOf(job) })
})
port.postMessage('ready')
