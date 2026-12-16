import { expect, test, type Page } from '@playwright/test'
import { command, fresh, node } from './helpers'

// The header must fit (no sideways scrolling) and every command must be reachable, on the screens people use:
// laptops, iPads both ways round, a phone, and a large monitor.
const SIZES = [
  { name: 'large monitor', width: 1920, height: 1080, inBar: ['⚙ Reason', 'Check data…', 'Vocabularies…', 'Versions ▾'], inMore: [] },
  { name: 'laptop 1366', width: 1366, height: 768, inBar: ['⚙ Reason', 'Check data…', 'Vocabularies…', 'Versions ▾'], inMore: [] },
  { name: 'laptop 1280', width: 1280, height: 800, inBar: ['⚙ Reason', 'Check data…', 'Vocabularies…', 'Versions ▾'], inMore: [] },
  { name: 'iPad Air landscape', width: 1180, height: 820, inBar: ['⚙ Reason', 'Versions ▾'], inMore: ['Check data…', 'Vocabularies…'] },
  { name: 'iPad landscape', width: 1024, height: 768, inBar: ['⚙ Reason', 'Versions ▾'], inMore: ['Check data…', 'Vocabularies…'] },
  { name: 'iPad portrait', width: 768, height: 1024, inBar: ['⚙ Reason'], inMore: ['Check data…', 'Vocabularies…', 'Compare or merge…', 'History…'] },
  { name: 'phone', width: 390, height: 844, inBar: [], inMore: ['⚙ Reason', 'Check data…', 'Vocabularies…', 'Compare or merge…', 'History…'] },
]

/** nothing sticks out past the right edge, and the page doesn't scroll sideways */
async function fits(page: Page) {
  const r = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    width: window.innerWidth,
    out: Array.from(document.querySelectorAll(".toolbar button, .toolbar input"))
      .filter((e) => (e as HTMLElement).offsetParent !== null && e.getBoundingClientRect().right > window.innerWidth + 0.5)
      .map((e) => e.textContent || (e as HTMLInputElement).placeholder),
  }))
  expect(r.out, 'toolbar controls past the right edge').toEqual([])
  expect(r.page).toBeLessThanOrEqual(r.width)
}

for (const size of SIZES) {
  test(`${size.name} (${size.width}×${size.height}): the header fits and every command is reachable`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height })
    await fresh(page)
    await fits(page)
    const bar = page.locator('.toolbar')
    for (const name of ['Export…', 'File ▾']) await expect(bar.getByRole('button', { name, exact: true })).toBeVisible()
    await expect(page.getByPlaceholder(/Search names/)).toBeVisible()
    for (const name of size.inBar) await expect(bar.getByRole('button', { name, exact: true })).toBeVisible()
    const more = bar.getByRole('button', { name: 'More', exact: true })
    if (size.inMore.length) {
      await more.click()
      const menu = page.getByRole('menu')
      for (const name of size.inMore) await expect(menu.getByRole('menuitem', { name, exact: true })).toBeVisible()
      // and nothing in ⋯ More that's already in the bar
      await expect(menu.getByRole('menuitem')).toHaveCount(size.inMore.length)
      await fits(page)
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
    } else {
      await expect(more).toBeHidden()
    }
    // the File menu fits on screen too
    await bar.getByRole('button', { name: 'File ▾' }).click()
    const box = await page.getByRole('menu').boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(size.width)
    await page.keyboard.press('Escape')
    // the canvas keeps most of the width
    const canvas = await page.locator('.react-flow').boundingBox()
    expect(canvas!.width).toBeGreaterThanOrEqual(Math.min(500, size.width * 0.75))
  })
}

test('iPad portrait: the details panel slides over the canvas when something is selected and goes away after', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await fresh(page)
  const panel = page.locator('aside.inspector')
  await expect(panel).toHaveClass(/collapsed/)
  await node(page, 'Customer').click()
  await expect(panel).not.toHaveClass(/collapsed/)
  await expect(panel.getByRole('heading', { name: /Class/ }).first()).toBeVisible()
  await panel.getByRole('button', { name: 'Hide ▸' }).click()
  await expect(panel).toHaveClass(/collapsed/)
  await panel.getByRole('button', { name: /Details/ }).click()
  await expect(panel.getByRole('heading', { name: /Class/ }).first()).toBeVisible()
})

test('laptop: the details panel can be hidden for more canvas, and comes back', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 })
  await fresh(page)
  const canvas = page.locator('.react-flow')
  const before = (await canvas.boundingBox())!.width
  await page.getByRole('button', { name: 'Hide ▸' }).click()
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(before + 200)
  await page.getByRole('button', { name: /Details/ }).click()
  await expect(page.locator('aside.inspector')).not.toHaveClass(/collapsed/)
})

test('menus work from the keyboard', async ({ page }) => {
  await fresh(page)
  await command(page, 'File ▾', /Clinical care/)
  await expect(page.locator('.brand')).toContainText('Clinical Care')
  await page.getByRole('button', { name: 'Versions ▾' }).click()
  await expect(page.getByRole('menuitem', { name: 'Compare or merge…' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitem', { name: 'History…' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'History' })).toBeVisible()
})

test('iPad portrait: ⚙ Reason opens the details panel, where its results show', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await fresh(page)
  const panel = page.locator('aside.inspector')
  await expect(panel).toHaveClass(/collapsed/)
  await page.locator('.toolbar').getByRole('button', { name: '⚙ Reason', exact: true }).click()
  await expect(panel).not.toHaveClass(/collapsed/)
  await expect(panel.getByRole('heading', { name: 'Reasoner' })).toBeVisible()
})
