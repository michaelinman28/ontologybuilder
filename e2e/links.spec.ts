import { expect, test, type Page } from '@playwright/test'
import { fresh, inspector, nameField, node, pick, select, turtle, undo } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

/** Add an object property from the selected class's panel to `target`; the link is selected afterwards. */
async function addLink(page: Page, from: string, target: string) {
  await select(page, from)
  await pick(page, inspector(page).getByRole('button', { name: '+ Add object property to…' }), new RegExp(`^${target}`))
  await expect(inspector(page).getByRole('heading', { name: 'Object property' })).toBeVisible()
}

test('object property: default name, rename, cardinality, inverse', async ({ page }) => {
  await addLink(page, 'Supplier', 'Product')
  const insp = inspector(page)
  // the default name is source + Has + target
  await expect(nameField(page)).toHaveValue('supplierHasProduct')
  await nameField(page).fill('supplies')
  await pick(page, insp.getByRole('button', { name: /How many Product per Supplier/ }), '1..*')
  await insp.getByRole('textbox', { name: 'Inverse name (optional)' }).fill('suppliedBy')
  await expect(page.locator('.react-flow__edge-textwrapper, .edge-label, .react-flow__edgelabel-renderer').filter({ hasText: 'supplies' }).first()).toBeVisible()

  const ttl = await turtle(page)
  expect(ttl).toMatch(/ord:supplies a owl:ObjectProperty[^.]*rdfs:domain ord:Supplier[^.]*rdfs:range ord:Product[^.]*owl:inverseOf ord:suppliedBy/s)
  expect(ttl).toMatch(/owl:onProperty ord:supplies ; owl:minQualifiedCardinality "1"\^\^xsd:nonNegativeInteger ; owl:onClass ord:Product/)
})

test('characteristics are exported and contradictions are flagged', async ({ page }) => {
  await addLink(page, 'Product', 'Product') // to itself
  const insp = inspector(page)
  await nameField(page).fill('partOf')
  await insp.getByRole('checkbox', { name: /^Transitive/ }).check()
  await insp.getByRole('checkbox', { name: /^Asymmetric/ }).check()
  await insp.getByRole('checkbox', { name: /^Irreflexive/ }).check()
  let ttl = await turtle(page)
  expect(ttl).toMatch(/ord:partOf a owl:ObjectProperty, owl:TransitiveProperty, owl:AsymmetricProperty, owl:IrreflexiveProperty/)

  // symmetric and asymmetric together can't both hold
  await insp.getByRole('checkbox', { name: /^Symmetric/ }).check()
  await expect(insp.getByText('Symmetric and asymmetric contradict each other.')).toBeVisible()
  ttl = await turtle(page)
  expect(ttl).toContain('owl:SymmetricProperty')
})

test('sub-property and property chain', async ({ page }) => {
  await addLink(page, 'Supplier', 'Product')
  const insp = inspector(page)
  await nameField(page).fill('supplies')
  await addLink(page, 'Supplier', 'Product')
  await nameField(page).fill('preferredSupplierOf')
  await pick(page, insp.getByRole('button', { name: /Sub-property of/ }), 'supplies')
  await expect(insp.getByRole('button', { name: /Sub-property of/ })).toContainText('supplies')
  // a chain: preferredSupplierOf is implied by supplies then compatibleWith (just checking the export shape)
  await insp.getByRole('button', { name: '+ Add chain' }).click()
  const ttl = await turtle(page)
  expect(ttl).toMatch(/ord:preferredSupplierOf a owl:ObjectProperty[^.]*rdfs:subPropertyOf ord:supplies/s)
})

test('a link can be changed to a subclass link', async ({ page }) => {
  await addLink(page, 'Supplier', 'Product')
  const insp = inspector(page)
  await pick(page, insp.getByRole('button', { name: 'Link type' }), /Subclass/)
  expect(await turtle(page)).toMatch(/ord:Supplier a owl:Class[^]*?rdfs:subClassOf ord:Product/)
})

test('drag from a class dot onto another class draws a link', async ({ page }) => {
  const before = await page.locator('.react-flow__edge').count()
  const from = node(page, 'Supplier').locator('.react-flow__handle-right').first()
  const to = node(page, 'Order')
  await node(page, 'Supplier').hover()
  const a = (await from.boundingBox())!
  const b = (await to.boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 15 })
  await page.mouse.up()
  await expect(page.locator('.react-flow__edge')).toHaveCount(before + 1)
  await expect(inspector(page).getByRole('heading', { name: 'Object property' })).toBeVisible()
  expect(await turtle(page)).toContain('ord:supplierHasOrder a owl:ObjectProperty')
  await undo(page)
  await expect(page.locator('.react-flow__edge')).toHaveCount(before)
})

test('clicking a class dot opens the quick-add menu', async ({ page }) => {
  await node(page, 'Supplier').hover()
  await node(page, 'Supplier').locator('.react-flow__handle-bottom').first().click()
  await expect(page.locator('.cm-item', { hasText: /New subclass/ })).toBeVisible()
  await page.locator('.cm-item', { hasText: /New subclass/ }).click()
  await expect(nameField(page)).toBeFocused()
  await nameField(page).fill('LocalSupplier')
  expect(await turtle(page)).toMatch(/ord:LocalSupplier a owl:Class[^.]*rdfs:subClassOf ord:Supplier/s)
})

test('deleting a link from its panel', async ({ page }) => {
  await select(page, 'Customer')
  await inspector(page).getByRole('button', { name: 'places → Order 0..*' }).click()
  await inspector(page).getByRole('button', { name: 'Delete link' }).click()
  expect(await turtle(page)).not.toContain('ord:places a owl:ObjectProperty')
})
