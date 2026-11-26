import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { login } from './helpers.js'

/*
 * The screens outside a workspace wear the person's theme: the one they chose
 * on this device, or the machine's when they chose nothing. None picks one of
 * its own — sign-up, the letters' links and the password screens were dark
 * whatever was chosen, so somebody on light watched the look flip on the way
 * in and flip back in the workspace (#132).
 */

/* Each screen before a workspace, reached with no session. A link's token
   that is no link is still that link's screen: it says so in the same frame. */
const screens = [
  ['sign-in', '/signin'],
  ['forgot password', '/forgot'],
  ['sign-up', '/signup'],
  ['a confirmation link', '/verify/not-a-link'],
  ['a password link', '/reset/not-a-link'],
  ['an invitation', '/invite/not-an-invitation'],
  ['an agent asking to connect', '/oauth/authorize'],
] as const

/* A page of its own for each case, on a machine set to `scheme`, with
   `saved` chosen on the device or nothing. It keeps every theme the page
   wore from its first script on, so a screen that turned dark for a moment
   and back is caught as well as one that stayed dark. */
async function opened(context: BrowserContext, scheme: 'light' | 'dark', saved: 'light' | 'dark' | null) {
  const page = await context.newPage()
  await page.emulateMedia({ colorScheme: scheme })
  await page.addInitScript((saved) => {
    if (saved) localStorage.setItem('theme', saved)
    else localStorage.removeItem('theme')
    const seen: string[] = []
    ;(window as unknown as { themes: string[] }).themes = seen
    /* The document and not its root, which may not be there yet. */
    new MutationObserver(() => {
      const t = document.documentElement?.dataset.theme
      if (t && seen.at(-1) !== t) seen.push(t)
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-theme'] })
  }, saved)
  return page
}

const themes = (page: Page) => page.evaluate(() => (window as unknown as { themes: string[] }).themes)

/* The frame drawn and its words in: the screen has done whatever it does. */
async function shown(page: Page) {
  await expect(page.locator('h1')).toHaveText(/\S/, { timeout: 15_000 })
}

for (const [name, path] of screens) {
  test(`${name} follows the person's theme`, async ({ context }) => {
    // Nothing chosen: the machine's, whichever it is, and never anything else.
    for (const scheme of ['light', 'dark'] as const) {
      const page = await opened(context, scheme, null)
      await page.goto(path)
      await shown(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
      expect(await themes(page)).toEqual([scheme])
      await page.close()
    }

    // Chosen against the machine: the choice.
    for (const [saved, machine] of [
      ['light', 'dark'],
      ['dark', 'light'],
    ] as const) {
      const page = await opened(context, machine, saved)
      await page.goto(path)
      await shown(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', saved)
      expect(await themes(page)).toEqual([saved])
      await page.close()
    }
  })
}

test('a screen before a workspace turns with the machine while nothing is chosen', async ({ context }) => {
  const page = await opened(context, 'light', null)
  await page.goto('/forgot')
  await shown(page)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('light chosen on a dark machine stays light from sign-in into the workspace', async ({ context }) => {
  const page = await opened(context, 'dark', 'light')
  await login(page)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  expect(await themes(page)).toEqual(['light'])
})
