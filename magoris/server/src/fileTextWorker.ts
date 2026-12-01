/**
 * What each worker of the files pool runs — `fileReading.ts`.
 *
 * One file in, its text out, one at a time. A file the parsers cannot open
 * is answered as unreadable rather than letting the worker die over it: a
 * damaged PDF is the file's fault, not ours, and not worth a new worker.
 * A file that loops or swells is ended from outside, by the pool's clock
 * and the worker's memory cap.
 */

import { parentPort } from 'node:worker_threads'
import type { FileJob } from './fileReading.js'
import { textOf } from './fileText.js'

const port = parentPort
if (!port) throw new Error('fileTextWorker runs as a worker thread')

/* Nothing read here reaches the network, whatever a file asks for: the
   parsers are given no address, and this is the floor under that. */
const refused = () => Promise.reject(new Error('No network in the files worker.'))
globalThis.fetch = refused as typeof fetch

port.on('message', async (job: FileJob) => {
  try {
    port.postMessage({ ok: true, doc: await textOf(job) })
  } catch (e) {
    port.postMessage({ ok: false, error: e instanceof Error ? `${e.name}: ${e.message}` : String(e) })
  }
})
/* Said once its imports are in, so starting is never counted against a
   file's five seconds. */
port.postMessage('ready')
