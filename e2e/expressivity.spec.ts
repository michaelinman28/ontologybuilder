import { expect, test } from '@playwright/test'
import { closeExport, exportText, fresh, inspector, pick, select, turtle } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

/** the data-property row called `name` in the details panel, opened */
async function openRow(page: import('@playwright/test').Page, name: string) {
  const row = inspector(page)
    .locator('.dp-item')
    .filter({ has: page.locator(`input[placeholder="name"][value="${name}"]`) })
    .first()
  await row.getByRole('button', { name: '▸' }).click()
  return row
}

test('limits on values: exported to OWL and SHACL, enforced by the checks', async ({ page }) => {
  await select(page, 'Order')
  const row = await openRow(page, 'total')
  await row.locator('.facets label', { hasText: 'at least' }).locator('input').fill('0')
  await row.locator('.facets label', { hasText: 'at most' }).locator('input').fill('100000')
  await expect(row.locator('.facets-head')).toContainText('>= 0')

  const ttl = await turtle(page)
  expect(ttl).toContain('owl:withRestrictions')
  expect(ttl).toMatch(/xsd:minInclusive "0"\^\^xsd:decimal/)
  expect(ttl).toMatch(/xsd:maxInclusive "100000"\^\^xsd:decimal/)

  const shapes = await exportText(page, 'SHACL shapes')
  expect(shapes).toMatch(/sh:minInclusive "0"\^\^xsd:decimal/)
  await exportText(page, 'OWL 2', 'Manchester').then((m) => expect(m).toContain('ord:total only xsd:decimal[>= "0"^^xsd:decimal'))
  await closeExport(page)

  // limits for text are not offered for a number
  await select(page, 'Order')
  await expect(inspector(page).locator('.dp-item').filter({ has: page.locator('input[placeholder="name"][value="total"]') }).locator('.facets label', { hasText: 'pattern' })).toHaveCount(0)
})

test('a pattern on a text property is anchored in SHACL', async ({ page }) => {
  await select(page, 'Product')
  const row = await openRow(page, 'sku')
  await row.locator('.facets label', { hasText: 'pattern' }).locator('input').fill('[A-Z]{3}-[0-9]+')
  const shapes = await exportText(page, 'SHACL shapes')
  expect(shapes).toContain('sh:pattern "^(?:[A-Z]{3}-[0-9]+)$"')
  await closeExport(page)
})

test('disjoint properties', async ({ page }) => {
  await select(page, 'Order')
  const row = await openRow(page, 'placedAt')
  await pick(page, row.locator('label.field', { hasText: 'Disjoint with' }).locator('.picker-trigger'), 'total')
  await expect(row.locator('.chip', { hasText: 'total' })).toBeVisible()
  const ttl = await turtle(page)
  expect(ttl).toMatch(/ord:placedAt [^.]*owl:propertyDisjointWith ord:total|ord:total [^.]*owl:propertyDisjointWith ord:placedAt/s)
  expect(await exportText(page, 'HTML documentation')).toContain('Disjoint with')
  await closeExport(page)
})

test('class expressions: nested, checked as typed, exported as OWL', async ({ page }) => {
  await select(page, 'Customer')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ Add class expression' }).click()
  const box = insp.locator('textarea.axiom-text').last()

  // a typo is pointed at, with its position
  await box.fill('places som Order')
  await expect(insp.locator('.axiom-error')).toContainText(/at character \d+/)
  await expect(box).toHaveClass(/bad/)

  await box.fill('places some (Order and (status value paid) and (contains min 2 Product))')
  await expect(insp.locator('.axiom-error')).toHaveCount(0)

  const ttl = await turtle(page)
  expect(ttl).toMatch(/owl:someValuesFrom \[ a owl:Class ; owl:intersectionOf \(/)
  expect(ttl).toContain('owl:onProperty ord:status ; owl:hasValue "paid"')
  expect(ttl).toMatch(/owl:minQualifiedCardinality "2"\^\^xsd:nonNegativeInteger/)
})

test('the reasoner reads class expressions and limits', async ({ page }) => {
  const up = await page.request.get('/reasoner/health').then((r) => r.ok()).catch(() => false)
  test.skip(!up, 'the reasoner service is not running')
  // a class that can have no members: its total must be both below 0 and at least 0
  await select(page, 'Order')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ Add class expression' }).click()
  await insp.locator('textarea.axiom-text').last().fill('total some xsd:decimal[< 0]')
  const row = await openRow(page, 'total')
  await row.locator('.facets label', { hasText: 'at least' }).locator('input').fill('0')
  await page.getByRole('button', { name: /Reason/ }).first().click()
  await expect(page.getByText(/no members|unsatisfiable|inconsistent/i).first()).toBeVisible({ timeout: 60_000 })
})
