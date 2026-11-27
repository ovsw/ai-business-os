/**
 * Copies one Basecamp project into one Magoris project.
 *
 *   MAGORIS_URL=https://app.magoris.com MAGORIS_TOKEN=tok_… \
 *     pnpm --filter @tracker/server basecamp-copy <Basecamp project link> [--dry-run] [--into <Magoris project>]
 *
 * Run from forge, where the Basecamp CLI is signed in: its token is taken
 * from `basecamp auth token` unless BASECAMP_TOKEN is set. Basecamp is only
 * read. The Magoris project is the one `--into` names (id, key, slug or
 * name), or the one with the Basecamp project's name, or a new one.
 * `--dry-run` reads both sides and prints what it would copy, writing
 * nothing. Running it again copies only what is not there yet.
 */
import { execFileSync } from 'node:child_process'
import { basecampApi, projectAddress, readProject } from './basecamp/basecamp.js'
import { copyProject, magorisOver, summary } from './basecamp/basecampCopy.js'

const USAGE =
  'Usage: pnpm --filter @tracker/server basecamp-copy <Basecamp project link> [--dry-run] [--into <Magoris project>]\n' +
  'Needs MAGORIS_URL and MAGORIS_TOKEN (a Magoris API token); BASECAMP_TOKEN, or the Basecamp CLI signed in.'

const args = process.argv.slice(2).filter((a) => a !== '--')
const dryRun = args.includes('--dry-run')
const intoAt = args.indexOf('--into')
const into = intoAt === -1 ? undefined : args[intoAt + 1]
const link = args.find((a, i) => !a.startsWith('--') && (intoAt === -1 || i !== intoAt + 1))
const where = link ? projectAddress(link) : null
const base = process.env.MAGORIS_URL
const token = process.env.MAGORIS_TOKEN
if (args.includes('--help') || !where || (intoAt !== -1 && !into) || !base || !token) {
  if (link && !where) console.error(`Not a Basecamp project link: ${link}`)
  if (!base || !token) console.error('MAGORIS_URL and MAGORIS_TOKEN must both be set.')
  console.error(USAGE)
  process.exit(args.includes('--help') ? 0 : 2)
}

let held = process.env.BASECAMP_TOKEN ?? null
const basecampToken = async (fresh = false) => {
  if (held && !fresh) return held
  /* A rejected BASECAMP_TOKEN stops the run: renewing from the CLI could carry on as someone else. */
  if (process.env.BASECAMP_TOKEN) throw new Error('Basecamp rejected BASECAMP_TOKEN (401). Set a valid token, or unset it to use the Basecamp CLI.')
  held = execFileSync('basecamp', ['auth', 'token'], { encoding: 'utf8' }).trim()
  return held
}

const api = basecampApi(basecampToken, 'Magoris basecamp-copy (https://github.com/ovsw/ai-business-os)')
const say = (s: string) => console.log(s)
try {
  say(`Reading Basecamp project ${where.project}${dryRun ? ' (dry run: nothing is written)' : ''}.`)
  const source = await readProject(api, where.account, where.project, say)
  say(
    `${source.name}: ${source.todos.length} open to-dos, ${source.cards.length} open cards, ${source.messages.length} messages, ` +
      `${source.documents.length} documents, ${source.uploads.length} files, ${source.folders.length} folders.`,
  )
  const { project, tally } = await copyProject(source, magorisOver(base, token), { dryRun, into, download: api.download, say })
  say('')
  say(`${dryRun ? 'Into' : 'In'} the Magoris project “${project.name}”${project.made ? (dryRun ? ' (to be made)' : ' (made now)') : ''}.`)
  for (const line of summary(tally, dryRun)) say(line)
} catch (e) {
  console.error(`\nStopped: ${e instanceof Error ? e.message : String(e)}`)
  console.error('What was copied stays; run the same command again to go on from there.')
  process.exit(1)
}
