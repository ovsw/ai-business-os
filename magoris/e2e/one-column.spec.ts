import { test, expect, type Page } from '@playwright/test'
import { login, openProject } from './helpers.js'

/**
 * A task, a document and an announcement opened one after the other stand in
 * one column, 800 wide, and an announcement's title takes as many lines as it
 * says, as a task's and a document's do.
 */

type Made = { ws: string; slug: string; task: number; file: number; title: string }

/** A task, a document and an announcement in Website, made straight through the API. */
async function makeThree(page: Page, stamp: number): Promise<Made> {
  return page.evaluate(async (stamp) => {
    const s = JSON.parse(localStorage.getItem('session') ?? '{}') as { access_token?: string }
    const headers = { 'content-type': 'application/json', 'x-api-version': '1', authorization: `Bearer ${s.access_token}` }
    const me = (await (await fetch('/api/me', { headers })).json()) as { workspace: { slug: string } }
    const { projects } = (await (await fetch('/api/projects', { headers })).json()) as {
      projects: { id: string; slug: string; name: string }[]
    }
    const p = projects.find((x) => x.name === 'Website')!
    const words = 'A line of words long enough to run past the measure a reader keeps their place in. '.repeat(4)
    const body = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: words }] }] }
    const madeTask = (await (
      await fetch(`/api/projects/${p.id}/tasks`, { method: 'POST', headers, body: JSON.stringify({ title: `One column task ${stamp}` }) })
    ).json()) as { id?: string; task?: { id: string } }
    const taskId = madeTask.id ?? madeTask.task!.id
    const { task } = (await (await fetch(`/api/tasks/${taskId}`, { headers })).json()) as { task: { number: number } }
    const { id } = (await (
      await fetch(`/api/projects/${p.id}/files`, { method: 'POST', headers, body: JSON.stringify({ name: `One column ${stamp}`, body }) })
    ).json()) as { id: string }
    const { file } = (await (await fetch(`/api/files/${id}`, { headers })).json()) as { file: { number: number } }
    const title = `An announcement whose title says more than one line holds, so it wraps onto the next one rather than running out of sight ${stamp}`
    await fetch(`/api/projects/${p.id}/posts`, { method: 'POST', headers, body: JSON.stringify({ title, body }) })
    return { ws: me.workspace.slug, slug: p.slug, task: task.number, file: file.number, title }
  }, stamp)
}

const widthOf = (page: Page, sel: string) =>
  page
    .locator(sel)
    .first()
    .evaluate((el) => Math.round(el.getBoundingClientRect().width))

test('a task, a document and an announcement stand in one column, and an announcement’s long title wraps', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await login(page)
  const stamp = Date.now()
  const m = await makeThree(page, stamp)

  await page.goto(`/${m.ws}/${m.slug}/tasks/${m.task}`)
  await expect(page.getByTestId('task-title')).toHaveValue(`One column task ${stamp}`, { timeout: 15_000 })
  const task = await widthOf(page, '[data-testid="task-title"]')
  expect(task).toBe(800)

  /* A document's column is a task's, and its words keep the task's measure:
     a paragraph is held inside the column, not drawn across all of it. */
  await page.goto(`/${m.ws}/${m.slug}/files/${m.file}`)
  await expect(page.getByTestId('file-name')).toHaveValue(`One column ${stamp}`, { timeout: 15_000 })
  expect(await widthOf(page, '[data-document]')).toBe(task)
  expect(await widthOf(page, '[data-document] .ProseMirror > p')).toBeLessThan(task)

  /* An announcement's too. */
  await openProject(page, 'Website')
  await page.getByTestId('tool-posts').click()
  await page.locator('[data-open-post]').filter({ hasText: m.title }).first().click()
  const title = page.getByTestId('post-title')
  await expect(title).toHaveValue(m.title, { timeout: 15_000 })
  expect(await widthOf(page, '[data-testid="post-title"]')).toBe(task)

  /* Its title on as many lines as it takes, all of it in sight: taller than
     one line, and nothing scrolled sideways. */
  const box = await title.evaluate((el) => {
    const line = parseFloat(getComputedStyle(el).lineHeight)
    return {
      height: el.getBoundingClientRect().height,
      line,
      hidden: el.scrollWidth - el.clientWidth,
      below: el.scrollHeight - el.clientHeight,
    }
  })
  expect(box.height).toBeGreaterThan(box.line * 1.5)
  expect(box.hidden).toBeLessThanOrEqual(0)
  expect(box.below).toBeLessThanOrEqual(1)

  /* Enter goes into the words, as from a document's title, and makes no
     line in the title. */
  await title.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('post-body')).toBeFocused()
  await expect(title).toHaveValue(m.title)
})
