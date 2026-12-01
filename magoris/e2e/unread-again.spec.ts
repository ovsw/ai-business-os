import { test, expect, type Page } from '@playwright/test'
import { login } from './helpers.js'

/*
 * A note put back to unread — `docs/specs/inbox.md`, "Unread again".
 * What the server keeps, and that it keeps it for its person
 * alone, is `unread-again.test.ts`; this is the row's button, the key and
 * the bell.
 */

/** What the bell says, or 0 when it says nothing. */
async function bell(page: Page): Promise<number> {
  const count = page.getByTestId('nav-notifications').getByTestId('inbox-count')
  return (await count.count()) ? Number(await count.first().textContent()) : 0
}

test('a note is put back to unread from its row and with U, and the bell follows at once', async ({ page, browser }) => {
  await login(page)
  await page.goto('/')
  const stamp = Date.now()
  const made = await page.evaluate(async (n) => {
    const s = JSON.parse(localStorage.getItem('session') ?? 'null') as { access_token: string }
    const ask = (path: string, body?: unknown) =>
      fetch(path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { authorization: `Bearer ${s.access_token}`, 'x-api-version': '1', 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }).then((r) => r.json())
    const me = await ask('/api/me')
    const project = ((await ask('/api/projects')).projects as { id: string }[])[0]!.id
    const task = await ask(`/api/projects/${project}/tasks`, { title: `Unread again ${n}` })
    const invite = (await ask('/api/invites', { project_ids: [project] })).token as string
    return { me: me.actor.id as string, task: (task.id ?? task.task?.id) as string, invite }
  }, stamp)

  // Somebody else names the owner on the task: one note to keep.
  const them = await (await browser.newContext()).newPage()
  await them.goto(`/invite/${made.invite}`)
  await them.getByTestId('join-name').fill(`Rae ${stamp}`)
  await them.getByTestId('join-email').fill(`rae${stamp}@example.com`)
  await them.getByTestId('join-password').fill('correct-horse-battery-staple')
  await them.getByTestId('join').click()
  await expect(them.locator('aside [data-project]').first()).toBeVisible({ timeout: 20_000 })
  const heard = page.waitForResponse(
    async (r) => r.url().endsWith('/api/inbox') && (await r.text().catch(() => '')).includes(`Unread again ${stamp}`),
    { timeout: 15_000 },
  )
  const said = await them.evaluate(
    async ({ task, me }) => {
      const s = JSON.parse(localStorage.getItem('session') ?? 'null') as { access_token: string }
      const r = await fetch(`/api/tasks/${task}/comments`, {
        method: 'POST',
        headers: { authorization: `Bearer ${s.access_token}`, 'x-api-version': '1', 'content-type': 'application/json' },
        body: JSON.stringify({
          body: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'mention', attrs: { id: me, label: 'you' } },
                  { type: 'text', text: ' have a look when you can' },
                ],
              },
            ],
          },
        }),
      })
      return r.status
    },
    { task: made.task, me: made.me },
  )
  expect(said).toBeLessThan(300)
  await heard

  // Opened, everything is read and the bell empties — this note's tint stays.
  await page.getByTestId('nav-notifications').click()
  const face = page.locator('[data-note]').filter({ hasText: `Unread again ${stamp}` })
  await expect(face).toBeVisible({ timeout: 15_000 })
  await expect(face).toHaveAttribute('data-unread', 'true')
  const row = page.locator('[data-note-id]').filter({ has: face })
  const toggle = row.getByTestId('note-toggle-read')
  await expect.poll(() => bell(page), { timeout: 15_000 }).toBe(0)

  // On the row, at its end: new to this look, it offers to keep it.
  await face.hover()
  await expect(toggle).toHaveAttribute('aria-label', 'Keep as unread')
  await expect.poll(() => toggle.evaluate((el) => getComputedStyle(el).opacity)).toBe('1')
  const tall = (await row.boundingBox())!.height
  await toggle.click()
  // The bell counts it again at once, and the row did not move.
  await expect.poll(() => bell(page), { timeout: 5_000 }).toBe(1)
  await expect(toggle).toHaveAttribute('aria-label', 'Mark as read')
  expect((await row.boundingBox())!.height).toBe(tall)

  // Shut and opened again, the opening passes over it: still unread, still counted.
  await page.getByTestId('close-notes').click()
  await expect(page.locator('[data-notes-panel]')).toHaveCount(0, { timeout: 15_000 })
  await expect.poll(() => bell(page), { timeout: 15_000 }).toBe(1)
  const readOnOpening = page.waitForResponse((r) => r.url().endsWith('/api/inbox/read') && r.request().method() === 'POST')
  await page.getByTestId('nav-notifications').click()
  await expect(face).toHaveAttribute('data-unread', 'true', { timeout: 15_000 })
  expect(((await (await readOnOpening).json()) as { unread: Record<string, string> }).unread.mentioned).toBe('1')
  await expect.poll(() => bell(page), { timeout: 5_000 }).toBe(1)

  // U over it reads it, and the bell empties.
  await face.hover()
  await page.keyboard.press('u')
  await expect(face).not.toHaveAttribute('data-unread', 'true')
  await expect.poll(() => bell(page), { timeout: 5_000 }).toBe(0)
  await expect(toggle).toHaveAttribute('aria-label', 'Mark as unread')

  // And U again puts it back, kept through a reload. The write is waited
  // for: a reload can cancel one still on its way.
  const putBack = page.waitForResponse((r) => r.url().endsWith('/api/inbox/unread') && r.request().method() === 'POST')
  await page.keyboard.press('u')
  await putBack
  await expect(face).toHaveAttribute('data-unread', 'true')
  await expect.poll(() => bell(page), { timeout: 5_000 }).toBe(1)
  await page.getByTestId('close-notes').click()
  await page.reload()
  await expect.poll(() => bell(page), { timeout: 15_000 }).toBe(1)

  // Mark all as read takes it too.
  await page.getByTestId('nav-notifications').click()
  const allRead = page.waitForResponse(
    (r) => r.url().endsWith('/api/inbox/read') && r.request().method() === 'POST' && r.request().postDataJSON()?.all === true,
  )
  await page.getByRole('button', { name: 'Mark all as read' }).click()
  await allRead
  await expect.poll(() => bell(page), { timeout: 5_000 }).toBe(0)
  await page.getByTestId('close-notes').click()
  await page.reload()
  await expect.poll(() => bell(page), { timeout: 15_000 }).toBe(0)
})
