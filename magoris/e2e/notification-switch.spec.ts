import { test, expect, type Response, type Route } from '@playwright/test'
import { login, openAccount, openProject } from './helpers.js'

/*
 * A notification switch pressed while its screen is still reading.
 *
 * The settings open on the last answer kept and ask the server again. A
 * press made before that answer came back was kept by the server, and then
 * the answer — asked before the press — put the switch back on the screen.
 */

test('a notification switch pressed while its screen is reading stays where it was put', async ({ page }) => {
  await login(page)
  await openAccount(page)
  const chat = page.getByTestId('notify-chat')
  const isSaved = (method: string) => (r: Response) => r.url().endsWith('/api/inbox/settings') && r.request().method() === method
  await expect(chat).toBeVisible({ timeout: 15_000 })
  /* On, as a person starts — and as a run stopped half way may not have
     left it; read again, so the answer kept for the next visit says so. */
  if (!(await chat.isChecked())) {
    const on = page.waitForResponse(isSaved('PATCH'))
    await chat.click()
    await on
    await page.reload()
  }
  await expect(chat).toBeChecked({ timeout: 15_000 })

  /* Away and back, with the read held: the server's answer is taken at
     once, from before the press, and handed over only when let go. */
  await openProject(page, 'Website')
  let letGo = () => {}
  const held = new Promise<void>((r) => {
    letGo = r
  })
  let asked = 0
  await page.route('**/api/inbox/settings', async (route: Route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const answer = await route.fetch()
    /* Counted once the server has answered: a press before that could be
       read by this very answer, and prove nothing. */
    asked++
    await held
    await route.fulfill({ response: answer })
  })
  await openAccount(page)
  await expect(chat).toBeChecked()
  await expect.poll(() => asked).toBeGreaterThan(0)

  const saved = page.waitForResponse(isSaved('PATCH'))
  await chat.click()
  await expect(chat).not.toBeChecked()
  expect((await saved).ok()).toBe(true)

  /* The late answer lands: the switch stays off, as the server has it. */
  const late = page.waitForResponse(isSaved('GET'))
  letGo()
  await late
  await page.waitForTimeout(300)
  await expect(chat).not.toBeChecked()

  await page.unroute('**/api/inbox/settings')
  await page.reload()
  await expect(page.getByTestId('notify-chat')).not.toBeChecked({ timeout: 15_000 })
  /* Put back, for whoever signs in as this person next. */
  await page.getByTestId('notify-chat').click()
  await expect(page.getByTestId('notify-chat')).toBeChecked()
  await page.waitForTimeout(500)
})
