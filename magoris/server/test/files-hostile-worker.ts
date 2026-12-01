/**
 * A files worker for `read-office-files.test.ts`: the real reader, except
 * for a file whose bytes say `spin`: one that never finishes. What a PDF
 * built to loop would do, without having to build one.
 */

import type { FileJob } from '../src/fileReading.js'
import { textOf } from '../src/fileText.js'

const send = process.send!.bind(process)
process.on('message', async (job: FileJob) => {
  const said = Buffer.from(job.bytes).toString('latin1')
  if (said.includes('spin')) for (;;);
  send({ ok: true, doc: await textOf(job) })
})
process.on('disconnect', () => process.exit(0))
send('ready')
