/**
 * What each worker of the files pool runs — `fileReading.ts`. A process
 * of its own, not a thread, so the memory cap on it holds for the
 * parsers' buffers too.
 *
 * One file in, its text out, one at a time. A file the parsers cannot open
 * is answered as unreadable rather than letting the worker die over it: a
 * damaged PDF is the file's fault, not ours, and not worth a new worker.
 * A file that loops or swells is ended from outside, by the pool's clock
 * and the memory cap; one whose buffer the cap refuses ends here.
 */

import type { FileJob } from './fileReading.js'
import { textOf } from './fileText.js'

const send = process.send?.bind(process)
if (!send) throw new Error('fileTextWorker runs as a process of the files pool')

/* Nothing read here reaches the network, whatever a file asks for: the
   parsers are given no address, and this is the floor under that. */
const refused = () => Promise.reject(new Error('No network in the files worker.'))
globalThis.fetch = refused as typeof fetch

process.on('message', async (job: FileJob) => {
  try {
    send({ ok: true, doc: await textOf(job) })
  } catch (e) {
    /* A buffer past the cap (`textOf` lets only that through): the pool
       hears the process end mid-file, and calls the file too complex. */
    if (e instanceof RangeError) process.exit(1)
    send({ ok: false, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })
  }
})
/* The server gone: so is its worker. */
process.on('disconnect', () => process.exit(0))
/* Said once its imports are in, so starting is never counted against a
   file's five seconds. */
send('ready')
