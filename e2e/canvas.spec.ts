import { expect, test } from '@playwright/test'
import { clickPane, fresh, inspector, node, nodes, redo, select, turtle, undo, nameField } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

test('palette adds a class, an enumeration and an individual', async ({ page }) => {
  const before = await nodes(page).count()
  await page.getByRole('button', { name: 'C Class' }).click()
  await expect(nodes(page)).toHaveCount(before + 1)
  // the new class is selected with its name field focused
  const name = nameField(page)
  await expect(name).toBeFocused()
  await name.fill('Invoice')
  await expect(node(page, 'Invoice')).toBeVisible()

  await page.getByRole('button', { name: 'E Enumeration' }).click()
  await expect(nodes(page)).toHaveCount(before + 2)
  await expect(inspector(page).getByText('Allowed values (one per line)')).toBeVisible()

  await page.getByRole('button', { name: 'I Individual' }).click()
  await expect(nodes(page)).toHaveCount(before + 3)
  await expect(inspector(page).getByRole('heading', { name: /Instance of/i })).toBeVisible()

  expect(await turtle(page)).toContain('ord:Invoice a owl:Class')
})

test('drag a class from the palette onto the canvas', async ({ page }) => {
  const before = await nodes(page).count()
  await page.getByRole('button', { name: 'C Class' }).dragTo(page.locator('.react-flow__pane'), { targetPosition: { x: 200, y: 600 } })
  await expect(nodes(page)).toHaveCount(before + 1)
})

test('double-click empty canvas adds a class; the canvas menu adds the rest', async ({ page }) => {
  const before = await nodes(page).count()
  await page.locator('.react-flow__pane').dblclick({ position: { x: 60, y: 700 } })
  await expect(nodes(page)).toHaveCount(before + 1)

  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 60, y: 60 } })
  await page.locator('.cm-item', { hasText: /^Enumeration$/ }).click()
  await expect(nodes(page)).toHaveCount(before + 2)
  await page.locator('.react-flow__pane').click({ button: 'right', position: { x: 60, y: 300 } })
  await page.locator('.cm-item', { hasText: /^Individual$/ }).click()
  await expect(nodes(page)).toHaveCount(before + 3)
})

test('class context menu: new subclass, focus, delete', async ({ page }) => {
  await node(page, 'Customer').click({ button: 'right' })
  await expect(page.locator('.cm-title')).toHaveText('Customer')
  await page.locator('.cm-item', { hasText: 'New subclass' }).click()
  // the new subclass is selected; name it and check the hierarchy in the export
  const name = nameField(page)
  await name.fill('VipCustomer')
  await expect(node(page, 'VipCustomer')).toBeVisible()
  expect(await turtle(page)).toMatch(/ord:VipCustomer a owl:Class[^.]*rdfs:subClassOf ord:Customer/s)

  await node(page, 'VipCustomer').click({ button: 'right' })
  await page.locator('.cm-item', { hasText: 'Delete class' }).click()
  await expect(node(page, 'VipCustomer')).toHaveCount(0)
})

test('rename a class; links and the export follow', async ({ page }) => {
  await select(page, 'Order')
  await nameField(page).fill('PurchaseOrder')
  await expect(node(page, 'PurchaseOrder')).toBeVisible()
  const ttl = await turtle(page)
  expect(ttl).toContain('ord:PurchaseOrder a owl:Class')
  expect(ttl).not.toMatch(/ord:Order\b/)
})

test('undo and redo, with the buttons and the keyboard', async ({ page }) => {
  await expect(page.getByRole('button', { name: '↶' })).toBeDisabled()
  await select(page, 'Supplier')
  await inspector(page).getByRole('button', { name: 'Delete class' }).click()
  await expect(node(page, 'Supplier')).toHaveCount(0)
  await undo(page)
  await expect(node(page, 'Supplier')).toBeVisible()
  await redo(page)
  await expect(node(page, 'Supplier')).toHaveCount(0)
  await clickPane(page)
  await page.keyboard.press('Control+z')
  await expect(node(page, 'Supplier')).toBeVisible()
  await page.keyboard.press('Control+y')
  await expect(node(page, 'Supplier')).toHaveCount(0)
})

test('Delete key removes the selected class', async ({ page }) => {
  await select(page, 'Supplier')
  await node(page, 'Supplier').click()
  await page.keyboard.press('Delete')
  await expect(node(page, 'Supplier')).toHaveCount(0)
})

test('search finds names and annotation values and selects the hit', async ({ page }) => {
  const box = page.getByRole('textbox', { name: /Search names/ })
  await box.fill('Buyer') // an alias annotation on Customer
  const hit = page.locator('.search-hit').first()
  await expect(hit).toContainText('Customer')
  await hit.click()
  await expect(nameField(page)).toHaveValue('Customer')

  await box.fill('/^ord/')
  await expect(page.locator('.search-results')).toContainText(/No matches|Order/)
  await box.fill('/[/')
  await expect(page.locator('.search-results')).toContainText('Invalid regex')
})

test('auto-organize moves classes and one undo puts them back', async ({ page }) => {
  // the model position (the node's transform), not the screen box: organizing also fits the view
  const pos = () => node(page, 'Supplier').evaluate((el) => (el as HTMLElement).style.transform)
  const before = await pos()
  await page.getByRole('button', { name: '✦ Auto-organize' }).click()
  await expect.poll(pos).not.toBe(before)
  await undo(page)
  await expect.poll(pos).toBe(before)
})

test('data property layouts: graph, own box, inside the class', async ({ page }) => {
  // graph (default): each data property is its own rectangle
  await expect(page.locator('.react-flow__node[data-id^="dp:"]').first()).toBeVisible()
  await page.getByRole('radio', { name: 'In their own box' }).check()
  await expect(page.locator('.react-flow__node[data-id^="dp:"]')).toHaveCount(0)
  await expect(node(page, 'Order')).toBeVisible()
  await page.getByRole('radio', { name: 'Inside the class box' }).check()
  await expect(node(page, 'Order')).toContainText('orderNumber')
  await page.getByRole('radio', { name: 'As a graph' }).check()
  await expect(page.locator('.react-flow__node[data-id^="dp:"]').first()).toBeVisible()
})

test('link line styles', async ({ page }) => {
  const path = page.locator('.react-flow__edge-path').first()
  const d = async () => (await path.getAttribute('d')) ?? ''
  await page.getByRole('radio', { name: 'Straight' }).check()
  await expect.poll(d).not.toContain('C')
  await page.getByRole('radio', { name: 'Curved' }).check()
  await expect.poll(d).toContain('C')
})

test('left panel collapses and expands, and the choice is remembered', async ({ page }) => {
  await page.getByRole('button', { name: '«' }).click()
  await expect(page.getByRole('button', { name: 'C Class' })).toBeHidden()
  await page.reload()
  await expect(page.getByRole('button', { name: '»' })).toBeVisible()
  await page.getByRole('button', { name: '»' }).click()
  await expect(page.getByRole('button', { name: 'C Class' })).toBeVisible()
})

test('details panel pops out and docks', async ({ page }) => {
  await page.getByRole('button', { name: '⧉ Pop out' }).click()
  await expect(page.getByRole('button', { name: /Dock/ })).toBeVisible()
  await page.getByRole('button', { name: /Dock/ }).click()
  await expect(page.getByRole('button', { name: '⧉ Pop out' })).toBeVisible()
})
