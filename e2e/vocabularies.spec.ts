import { expect, test } from '@playwright/test'
import { fresh, inspector, nameField, node, pick, select, turtle } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

test('add FOAF, put foaf:Person on the canvas, use it as a superclass; the export imports FOAF', async ({ page }) => {
  await page.getByRole('button', { name: 'Vocabularies…' }).click()
  const modal = page.locator('.modal')
  await modal.locator('button', { hasText: /^FOAF/ }).click()
  await expect(modal.locator('table')).toContainText('http://xmlns.com/foaf/0.1/')
  const person = modal.locator('li, .vocab-term, div').filter({ hasText: /^CLASS\s*foaf:Person/i }).last()
  await person.getByRole('button', { name: 'Add to canvas' }).click()
  await modal.getByRole('button', { name: 'Close', exact: true }).click()

  // drawn greyed (outside term)
  await expect(node(page, 'foaf:Person')).toBeVisible()
  await expect(node(page, 'foaf:Person').locator('.outside').or(node(page, 'foaf:Person').and(page.locator('.outside')))).toHaveCount(1)

  await select(page, 'Customer')
  await pick(page, inspector(page).getByRole('button', { name: '+ Add superclass…' }), 'foaf:Person')
  const ttl = await turtle(page)
  expect(ttl).toContain('@prefix foaf: <http://xmlns.com/foaf/0.1/>')
  expect(ttl).toContain('owl:imports <http://xmlns.com/foaf/0.1/>')
  expect(ttl).toContain('foaf:Person a owl:Class .')
  expect(ttl).toMatch(/ord:Customer a owl:Class[^]*?rdfs:subClassOf foaf:Person/)
})

test('an outside term shows where it comes from, and the vocabulary in use cannot be removed', async ({ page }) => {
  await page.getByRole('button', { name: 'Vocabularies…' }).click()
  const modal = page.locator('.modal')
  await modal.locator('button', { hasText: /^FOAF/ }).click()
  await modal.locator('li, .vocab-term, div').filter({ hasText: /^CLASS\s*foaf:Person/i }).last().getByRole('button', { name: 'Add to canvas' }).click()
  await expect(modal.locator('table tr', { hasText: 'foaf:' }).getByRole('button', { name: 'Remove' })).toBeDisabled()
  await modal.getByRole('button', { name: 'Close', exact: true }).click()

  await select(page, 'foaf:Person')
  await expect(inspector(page)).toContainText("From FOAF (http://xmlns.com/foaf/0.1/). It's used here, not defined")
  // its definition and annotations are FOAF's, so they aren't edited here
  await expect(inspector(page).getByText('Definition (skos:definition)')).toBeHidden()
  await expect(inspector(page).getByRole('heading', { name: 'Annotations' })).toBeHidden()
})

test('a name with an undeclared prefix is flagged by the checks', async ({ page }) => {
  await select(page, 'Supplier')
  await nameField(page).fill('dc:Agent')
  await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
  await expect(inspector(page).getByText(/“dc:” isn't a declared vocabulary/)).toBeVisible()
})
