/**
 * An agent's seat on one project, made from the command line of the server:
 *
 *   pnpm --filter @tracker/server agent:seat <project> "<agent name>" [--webhook <https url>] [--as <email>] [--workspace <slug>]
 *
 * and on the Magoris server, from the running release with its settings:
 *
 *   cd /srv/magoris/current && env $(grep -vE '^#|^$' /etc/magoris.env | xargs) \
 *     node --conditions=compiled server/dist/agentSeat.js STB "STB-R PM" --webhook https://hooks.magoris.com/hooks/tuff/stb-r-pm
 *
 * `<project>` is the project's key (`STB`) or its name (`STB-R`). The agent is
 * connected exactly as the agents page connects one (`connectAgent`), by the
 * person `--as` names or else the workspace's first owner, on that project
 * only. With `--webhook`, Magoris calls that address when the agent is given a
 * task or mentioned, sending as its Authorization header the value of
 * `AGENT_WEBHOOK_AUTHORIZATION` when that is set (a key goes in the
 * environment, never on the command line). Without it the agent comes for
 * its work through MCP.
 *
 * Prints one line of JSON: `{"agent_id", "project", "token"}`, the token shown
 * this once. When the workspace already has a connected agent with that name,
 * nothing is made and the line is `{"agent_id", "project", "existing": true}`,
 * so a script that runs it twice makes one agent. Exit 1 when refused, 2 for
 * a wrong command line. Under `src/` so that the build compiles it; nothing
 * imports this file.
 */
import postgres from 'postgres'
import { commandContext } from './auth/context.js'
import { closeDb } from './db.js'
import { env } from './env.js'
import { connectAgent } from './http/agents.js'

const USAGE = 'Usage: agent:seat <project key or name> "<agent name>" [--webhook <https url>] [--as <email>] [--workspace <slug>]'

function parse(
  argv: string[],
): { project: string; name: string; webhook: string | null; as: string | null; workspace: string | null } | string {
  const plain: string[] = []
  const flags: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (a === '--webhook' || a === '--as' || a === '--workspace') {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) return `${a} needs a value`
      flags[a.slice(2)] = v
    } else if (a.startsWith('--')) return `unknown option ${a}`
    else plain.push(a)
  }
  if (plain.length !== 2) return 'a project and an agent name, nothing more'
  const name = plain[1]!.trim()
  if (!name || name.length > 60) return 'the agent name is 1 to 60 characters'
  const webhook = flags.webhook ?? null
  if (webhook !== null) {
    let ok = false
    try {
      const u = new URL(webhook)
      ok = u.protocol === 'https:' && webhook.length <= 2000
    } catch {}
    if (!ok) return 'the webhook is an https:// address'
  }
  return { project: plain[0]!.trim(), name, webhook, as: flags.as?.trim().toLowerCase() ?? null, workspace: flags.workspace ?? null }
}

function refuse(message: string): void {
  console.error(`Not done: ${message}`)
  process.exitCode = 1
}

const sql = postgres(env.databaseUrl, { max: 1, onnotice: () => {} })

async function main(): Promise<void> {
  const args = parse(process.argv.slice(2))
  if (typeof args === 'string') {
    console.error(`${args}\n${USAGE}`)
    process.exitCode = 2
    return
  }
  const keyed = process.env.AGENT_WEBHOOK_AUTHORIZATION ?? ''
  if (keyed && (!args.webhook || /[\r\n]/.test(keyed) || keyed.length > 1024)) {
    console.error('AGENT_WEBHOOK_AUTHORIZATION is one line of up to 1 KB, and only with --webhook')
    process.exitCode = 2
    return
  }

  /* Which project and who acts are asked as the table owner (`DATABASE_URL`),
     as `instanceOwner.ts` asks: no request may know which projects and
     people there are. The connecting itself goes through the app's pool,
     with the rules a request meets. */
  const projects = await sql<{ id: string; name: string; key: string | null; workspace_id: string; slug: string }[]>`
    select p.id, p.name, p.key, p.workspace_id, w.slug
    from project p join workspace w on w.id = p.workspace_id
    where p.deleted_at is null and p.archived_at is null and w.deleted_at is null
      and (upper(p.key) = upper(${args.project}) or lower(p.name) = lower(${args.project}))
      and (${args.workspace}::text is null or w.slug = ${args.workspace})`
  if (projects.length === 0) return refuse(`no open project has the key or name ${args.project}.`)
  if (projects.length > 1) {
    return refuse(
      `${projects.length} projects answer to ${args.project}: ${projects.map((p) => `${p.name} (${p.key ?? 'no key'}, workspace ${p.slug})`).join(', ')}. Name one by its key, or add --workspace.`,
    )
  }
  const project = projects[0]!
  const label = `${project.name} (${project.key ?? 'no key'})`

  const [already] = await sql<{ id: string }[]>`
    select g.actor_id as id from agent g join actor a on a.id = g.actor_id
    where g.workspace_id = ${project.workspace_id} and g.deleted_at is null and lower(a.name) = lower(${args.name})`
  if (already) {
    console.error(`The workspace already has an agent named "${args.name}"; nothing made. Its token was shown when it was made.`)
    console.log(JSON.stringify({ agent_id: already.id, project: project.key ?? project.name, existing: true }))
    return
  }

  const [who] = await sql<{ actor_id: string; email: string }[]>`
    select m.actor_id, u.email::text as email
    from membership m join app_user u on u.actor_id = m.actor_id
    where m.workspace_id = ${project.workspace_id} and m.deleted_at is null and m.joined_at is not null
      and (${args.as}::text is null and m.role = 'owner' or u.email = ${args.as}::citext)
    order by m.joined_at
    limit 1`
  if (!who) return refuse(args.as ? `${args.as} is not in the workspace of ${label}.` : `the workspace of ${label} has no owner.`)
  const ctx = await commandContext(who.actor_id, project.workspace_id)
  if (!ctx) return refuse(`${who.email} cannot act in the workspace of ${label}.`)

  const made = await connectAgent(ctx, {
    name: args.name,
    projectIds: [project.id],
    reach: args.webhook ? 'webhook' : 'mcp',
    url: args.webhook,
    shape: args.webhook ? 'tuff' : null,
    keyed: keyed || null,
  })
  if (!made) {
    return refuse(
      `Magoris would not let ${who.email} connect an agent to ${label}: the owner, or somebody the owner allows, on that project, with fewer than 20 agents of their own.`,
    )
  }
  console.error(`Connected "${args.name}" to ${label}, as ${who.email}${args.webhook ? `, woken at ${args.webhook}` : ', through MCP'}.`)
  console.log(JSON.stringify({ agent_id: made.agent_id, project: project.key ?? project.name, token: made.token }))
}

try {
  await main()
} finally {
  await sql.end()
  await closeDb()
}
