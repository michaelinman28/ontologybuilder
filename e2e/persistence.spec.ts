import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { downloaded, fresh, loadSample, nameField, node, nodes, select, undo } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

test('the model is kept across a reload', async ({ page }) => {
  await select(page, 'Supplier')
  await nameField(page).fill('Vendor')
  await expect(node(page, 'Vendor')).toBeVisible()
  await page.reload()
  await expect(node(page, 'Vendor')).toBeVisible()
  await expect(node(page, 'Supplier')).toHaveCount(0)
})

test('Save downloads the model as JSON and Open reads it back', async ({ page }, info) => {
  await select(page, 'Supplier')
  await nameField(page).fill('Vendor')
  const { name, text } = await downloaded(page, () => page.getByRole('button', { name: 'Save' }).click())
  expect(name).toBe('orderDomain.ontology.json')
  const file = info.outputPath('model.json')
  writeFileSync(file, text)
  const saved = JSON.parse(text)
  expect(saved.version).toBe(1)
  expect(saved.meta.name).toBe('Order Domain')
  expect(saved.nodes.some((n: { data: { label: string } }) => n.data.label === 'Vendor')).toBe(true)

  // something else on the canvas, then open the saved file
  await loadSample(page, 'Clinical care')
  await expect(node(page, 'Vendor')).toHaveCount(0)
  await page.locator('input[type=file][accept*="json"]').setInputFiles(file)
  await expect(page.locator('.brand')).toContainText('Order Domain')
  await expect(node(page, 'Vendor')).toBeVisible()
  // opening can be undone
  await undo(page)
  await expect(page.locator('.brand')).toContainText('Clinical Care')
})

test('Open refuses a file that is not a saved model', async ({ page }, info) => {
  const file = info.outputPath('bad.json')
  writeFileSync(file, '{"hello": 1}')
  const before = await nodes(page).count()
  await page.locator('input[type=file][accept*="json"]').setInputFiles(file)
  await expect(nodes(page)).toHaveCount(before)
})

test('Clear empties the canvas and can be undone', async ({ page }) => {
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(nodes(page)).toHaveCount(0)
  await undo(page)
  await expect(node(page, 'Customer')).toBeVisible()
})

test('samples load, and one undo goes back', async ({ page }) => {
  await loadSample(page, 'Clinical care')
  await expect(node(page, 'Patient')).toBeVisible()
  await expect(node(page, 'MariaOkafor')).toBeVisible()
  await undo(page)
  await expect(page.locator('.brand')).toContainText('Order Domain')
  await expect(node(page, 'Customer')).toBeVisible()
})
