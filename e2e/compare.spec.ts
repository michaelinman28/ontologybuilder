import { expect, test, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { downloaded, fresh, inspector, nameField, node, nodes, select, undo } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

type Model = { nodes: { id: string; type: string; position: { x: number; y: number }; data: { label: string; description: string; dataProperties?: unknown[] } }[]; edges: { source: string; target: string }[] }

/** Save the canvas and return the file's text and the parsed model. */
async function save(page: Page) {
  const { name, text } = await downloaded(page, () => page.getByRole('button', { name: 'Save' }).click())
  expect(name).toMatch(/\.ontology\.json$/)
  return { text, model: JSON.parse(text) as Model }
}

const write = (path: string, m: Model) => writeFileSync(path, JSON.stringify(m, null, 2))
const byLabel = (m: Model, label: string) => m.nodes.find((n) => n.data.label === label)!

/** the Definition field of the selected class */
const definition = (page: Page) =>
  inspector(page).locator('label.field').filter({ has: page.locator('span', { hasText: /^Definition/ }) }).locator('textarea').first()

test('the saved file is the same when saved again, and Git-friendly', async ({ page }) => {
  const a = await save(page)
  const b = await save(page)
  expect(b.text).toBe(a.text)
  // one field per line, small things (a position, a data property) on one line each
  expect(a.text).toMatch(/\n {6}"position": \{ "x": -?\d+, "y": -?\d+ \},\n/)
})

test('compare with an older version: added, changed and removed are marked; the list shows what changed', async ({ page }, info) => {
  // the "older version": the sample plus a Warehouse class, and Customer described differently
  const { model } = await save(page)
  byLabel(model, 'Customer').data.description = 'An old description.'
  model.nodes.push({ id: 'c-old-warehouse', type: 'class', position: { x: 900, y: 600 }, data: { label: 'Warehouse', description: '', dataProperties: [] } })
  const older = info.outputPath('older.ontology.json')
  write(older, model)

  // and since then, a new class on the canvas
  const before = await nodes(page).count()
  await page.locator('.react-flow__pane').dblclick({ position: { x: 60, y: 700 } })
  await expect(nodes(page)).toHaveCount(before + 1)
  await nameField(page).fill('Shipment')
  await expect(node(page, 'Shipment')).toBeVisible()

  await page.getByRole('button', { name: 'Compare…' }).click()
  await page.getByLabel('File to compare with').setInputFiles(older)

  const panel = page.getByRole('region', { name: 'Changes' })
  await expect(panel).toContainText('older.ontology.json')
  await expect(panel).toContainText('Added 1')
  await expect(panel).toContainText('Removed 1')
  await expect(panel).toContainText('Changed 1')
  await expect(panel.locator('.cmp-item-added')).toContainText('Shipment')
  await expect(panel.locator('.cmp-item-removed')).toContainText('Warehouse')
  await expect(panel.locator('.cmp-item-changed')).toContainText(/description “An old description\.” → “A party that buys products\.”/)

  // the canvas: Shipment green, Customer amber, Warehouse a ghost
  await expect(page.locator('.react-flow__node.cmp-added')).toContainText('Shipment')
  await expect(page.locator('.react-flow__node.cmp-changed')).toContainText('Customer')
  await expect(page.locator('.react-flow__node.cmp-removed')).toContainText('Warehouse')

  // a filter hides a kind of change
  await panel.getByLabel(/^Added/).uncheck()
  await expect(panel.locator('.cmp-item-added')).toHaveCount(0)

  // clicking a change selects it
  await panel.locator('.cmp-item-changed').getByRole('button').click()
  await expect(nameField(page)).toHaveValue('Customer')

  // the ghost is not part of the model
  const { model: now } = await save(page)
  expect(now.nodes.some((n) => n.data.label === 'Warehouse')).toBe(false)

  // and the canvas goes back to normal
  await panel.getByRole('button', { name: 'Exit compare' }).click()
  await expect(panel).toBeHidden()
  await expect(page.locator('.react-flow__node.cmp-removed, .react-flow__node.cmp-added, .react-flow__node.cmp-changed')).toHaveCount(0)
})

test('merge their version: clean changes come in, a conflict asks; one undo takes it all back', async ({ page }, info) => {
  const { model: base } = await save(page)
  const basePath = info.outputPath('base.ontology.json')
  write(basePath, base)

  // theirs: a new class, and Customer described their way
  const theirs: Model = JSON.parse(JSON.stringify(base))
  byLabel(theirs, 'Customer').data.description = 'Theirs.'
  theirs.nodes.push({ id: 'c-their-warehouse', type: 'class', position: { x: 900, y: 600 }, data: { label: 'Warehouse', description: '', dataProperties: [] } })
  const theirsPath = info.outputPath('theirs.ontology.json')
  write(theirsPath, theirs)

  // mine: Customer described my way
  await select(page, 'Customer')
  await definition(page).fill('Mine.')

  await page.getByRole('button', { name: 'Compare…' }).click()
  await page.getByLabel('Their version').setInputFiles(theirsPath)
  await page.getByLabel('Common version').setInputFiles(basePath)
  await page.getByRole('button', { name: 'Merge…' }).click()

  const dialog = page.getByRole('dialog', { name: 'Merge' })
  await expect(dialog).toContainText('Their changes that merge cleanly (1)')
  await expect(dialog).toContainText('Class Warehouse added')
  await expect(dialog).toContainText('Conflicts (1)')
  await expect(dialog.locator('.merge-conflict')).toContainText('Class Customer › description')
  await dialog.getByLabel(/^Theirs: “Theirs\.”/).check()
  await dialog.getByRole('button', { name: 'Apply' }).click()
  await expect(dialog).toBeHidden()

  await expect(node(page, 'Warehouse')).toBeVisible()
  await select(page, 'Customer')
  await expect(definition(page)).toHaveValue('Theirs.')

  // one undo: back to mine, without Warehouse
  await undo(page)
  await expect(node(page, 'Warehouse')).toHaveCount(0)
  await select(page, 'Customer')
  await expect(definition(page)).toHaveValue('Mine.')
})

test('a file with conflicts from the Git merge driver asks to settle them when opened', async ({ page }, info) => {
  const { model } = await save(page)
  const withConflicts = {
    ...model,
    conflicts: [
      { id: 'c1', path: ['nodes', { id: byLabel(model, 'Customer').id }, 'data', 'description'], label: 'Class Customer › description', kind: 'edit', base: 'Old', ours: byLabel(model, 'Customer').data.description, theirs: 'From the other branch' },
    ],
  }
  const file = info.outputPath('merged.ontology.json')
  writeFileSync(file, JSON.stringify(withConflicts))
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles(file)
  const dialog = page.getByRole('dialog', { name: 'Merge' })
  await expect(dialog).toContainText('Settle the conflicts in merged.ontology.json')
  await dialog.getByLabel(/^Theirs:/).check()
  await dialog.getByRole('button', { name: 'Apply' }).click()
  await select(page, 'Customer')
  await expect(definition(page)).toHaveValue('From the other branch')
})
