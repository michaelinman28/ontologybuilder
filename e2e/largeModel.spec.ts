import { expect, test, type Page } from '@playwright/test'
import { clickPane, fresh, inspector, nameField, node, nodes } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

const tree = (page: Page) => page.locator('.class-tree')
const row = (page: Page, name: string) => tree(page).locator('.tree-row').filter({ has: page.locator('.tree-name', { hasText: new RegExp(`^${name}$`) }) })
const openTree = (page: Page) => page.getByRole('tab', { name: 'Class tree' }).or(page.getByRole('button', { name: 'Class tree' })).first().click()
const visibleNodes = (page: Page) => nodes(page).locator('visible=true')

test('class tree: hierarchy, counts, filter, expand and collapse', async ({ page }) => {
  await openTree(page)
  await expect(tree(page).locator('.tree-counts')).toHaveText('5 classes · 2 enumerations')
  await expect(row(page, 'Customer')).toHaveAttribute('style', /padding-left: 18px/) // under Party
  await tree(page).getByRole('button', { name: 'Collapse all' }).click()
  await expect(row(page, 'Customer')).toHaveCount(0)
  await tree(page).getByRole('button', { name: 'Expand all' }).click()
  await expect(row(page, 'Customer')).toBeVisible()

  await tree(page).getByPlaceholder('Filter by name…').fill('sup')
  await expect(tree(page).getByText('1 match')).toBeVisible()
  await expect(row(page, 'Supplier')).toHaveClass(/match/)
  await expect(row(page, 'Order')).toHaveCount(0)
  await tree(page).getByPlaceholder('Filter by name…').fill('zzz')
  await expect(tree(page).getByText('Nothing matches.')).toBeVisible()
})

test('class tree: clicking a class selects it on the canvas; arrow keys and Enter', async ({ page }) => {
  await openTree(page)
  await row(page, 'Supplier').click()
  await expect(nameField(page)).toHaveValue('Supplier')
  await expect(node(page, 'Supplier')).toHaveClass(/selected/)
  await expect(row(page, 'Supplier')).toHaveAttribute('aria-selected', 'true')

  // keyboard: the list has focus after the click; ↑ moves to Customer, Enter shows it
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(nameField(page)).toHaveValue('Customer')
  // the selected node is in view
  const box = await node(page, 'Customer').boundingBox()
  const pane = await page.locator('.react-flow').boundingBox()
  expect(box && pane && box.x >= pane.x && box.x + box.width <= pane.x + pane.width && box.y >= pane.y && box.y + box.height <= pane.y + pane.height).toBe(true)
})

test('focus view: from the tree (F), depth, Show all and Esc', async ({ page }) => {
  const total = await nodes(page).count()
  await openTree(page)
  await row(page, 'Supplier').click()
  await page.keyboard.press('f')
  const bar = page.locator('.focus-bar')
  await expect(bar).toContainText('Focused on Supplier')
  await expect(bar).toContainText(/— \d+ of 5 classes shown/)
  const shownAt1 = await visibleNodes(page).count()
  expect(shownAt1).toBeLessThan(total)
  await expect(node(page, 'Supplier')).toBeVisible()
  await expect(node(page, 'Order')).toBeHidden()

  await bar.getByRole('button', { name: '3', exact: true }).click()
  await expect(bar.getByRole('button', { name: '3', exact: true })).toHaveClass(/active/)
  await expect.poll(() => visibleNodes(page).count()).toBeGreaterThan(shownAt1)

  await bar.getByRole('button', { name: 'Show all' }).click()
  await expect(bar).toBeHidden()
  // the view stays where it was (only what's in view is drawn): fit it to see that everything is back
  await page.locator('.react-flow__controls-fitview').click()
  await expect(visibleNodes(page)).toHaveCount(total)

  // from the class panel, then Esc
  await node(page, 'Order').click()
  await inspector(page).getByRole('button', { name: '◎ Focus' }).click()
  await expect(bar).toContainText('Focused on Order')
  await clickPane(page)
  await page.keyboard.press('Escape')
  await expect(bar).toBeHidden()
})

test('focus view: from the context menu; a focused class can still be edited', async ({ page }) => {
  await node(page, 'Product').click({ button: 'right' })
  await page.locator('.cm-item', { hasText: 'Focus on this class' }).click()
  const bar = page.locator('.focus-bar')
  await expect(bar).toContainText('Focused on Product')
  await node(page, 'Product').click()
  await nameField(page).fill('Article')
  await expect(bar).toContainText('Focused on Article')
  await expect(node(page, 'Article')).toBeVisible()
})
