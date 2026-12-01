/**
 * A files worker for `read-office-files.test.ts` whose memory cannot be
 * measured the first `FILES_UNMEASURED_FAILS` times: run as the pool's
 * probe, with no pool to talk to, it is killed before it can say what it
 * holds — counted in the file `FILES_UNMEASURED` names. Run as a worker,
 * it answers any file with the data limit the kernel keeps on it.
 */

import { readFileSync, writeFileSync } from 'node:fs'

const send = process.send?.bind(process)
if (!send) {
  const counter = process.env.FILES_UNMEASURED!
  const tries = Number(readFileSync(counter, 'utf8') || '0') + 1
  writeFileSync(counter, String(tries))
  if (tries <= Number(process.env.FILES_UNMEASURED_FAILS)) process.kill(process.pid, 'SIGKILL')
  process.exit(0)
}
process.on('message', () => {
  const limit = /^Max data size.*$/m.exec(readFileSync('/proc/self/limits', 'utf8'))?.[0] ?? ''
  send({ ok: true, doc: { text: limit, truncated: false } })
})
process.on('disconnect', () => process.exit(0))
send('ready')
