import { expect, test } from '@playwright/test'
import { fresh, inspector, node, pick, select, turtle, nameField } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

test('data properties: name, type, required, many, key', async ({ page }) => {
  await select(page, 'Supplier')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ Add data property' }).click()
  const row = insp.locator('.dp-item').last()
  await row.getByPlaceholder('name').fill('foundedOn')
  await pick(page, row.locator('.picker-trigger'), 'date')
  const [req, many] = [row.locator('input[type=checkbox]').nth(0), row.locator('input[type=checkbox]').nth(1)]
  await req.check()
  await many.check()
  await row.getByRole('button', { name: '▸' }).click()
  await row.getByLabel(/Key \(identifies an instance/).check()

  // the canvas shows it (graph view: its own rectangle with * for required, [] for many, ⚷ for a key)
  await expect(page.locator('.react-flow__node[data-id^="dp:"]', { hasText: 'foundedOn' })).toContainText('⚷')
  const ttl = await turtle(page)
  // required and many: at least one; the type is the property's range
  expect(ttl).toMatch(/owl:onProperty ord:foundedOn ; owl:minCardinality "1"\^\^xsd:nonNegativeInteger/)
  expect(ttl).toMatch(/ord:foundedOn a owl:DatatypeProperty[^.]*rdfs:range xsd:date/s)
  expect(ttl).toMatch(/owl:hasKey \( ord:foundedOn \)/)
})

test('a data property typed by an enumeration', async ({ page }) => {
  await select(page, 'Product')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ Add data property' }).click()
  const row = insp.locator('.dp-item').last()
  await row.getByPlaceholder('name').fill('availability')
  await pick(page, row.locator('.picker-trigger'), 'OrderStatus')
  expect(await turtle(page)).toMatch(/ord:availability a owl:DatatypeProperty[^.]*rdfs:range ord:OrderStatus/s)
})

test('superclass, subclass and disjoint classes', async ({ page }) => {
  await select(page, 'Product')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ New subclass of Product' }).click()
  await nameField(page).fill('DigitalProduct')
  await expect(node(page, 'DigitalProduct')).toBeVisible()

  await select(page, 'Customer')
  await pick(page, insp.getByRole('button', { name: '+ Add disjoint class…' }), 'Product')
  await expect(node(page, 'Customer')).toContainText('⊥')

  const ttl = await turtle(page)
  expect(ttl).toMatch(/ord:DigitalProduct a owl:Class[^.]*rdfs:subClassOf ord:Product/s)
  expect(ttl).toMatch(/ord:Customer owl:disjointWith ord:Product|ord:Product owl:disjointWith ord:Customer/)
})

test('disjoint and complete subclasses can be turned off', async ({ page }) => {
  await select(page, 'Party')
  const insp = inspector(page)
  // Party is complete: every party is a Customer or a Supplier
  expect(await turtle(page)).toContain('ord:Party owl:equivalentClass [ a owl:Class ; owl:unionOf ( ord:Customer ord:Supplier ) ]')
  await select(page, 'Party')
  const complete = insp.getByRole('checkbox', { name: /Complete/ })
  await expect(complete).toBeChecked()
  await complete.uncheck()
  expect(await turtle(page)).not.toContain('owl:unionOf ( ord:Customer ord:Supplier )')
  // disjoint subclasses: Customer and Supplier can't overlap
  await select(page, 'Party')
  await insp.getByRole('checkbox', { name: /Disjoint/ }).first().check()
  expect(await turtle(page)).toMatch(/owl:AllDisjointClasses|ord:Customer owl:disjointWith ord:Supplier|owl:disjointUnionOf/)
})

test('restrictions: a necessary condition and a definition (defined class)', async ({ page }) => {
  await select(page, 'Customer')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ Add condition' }).click()
  const row = insp.locator('.restr-row').first()
  await pick(page, row.locator('.picker-trigger').first(), 'places')
  // the filler starts as the link's range
  await expect(insp.locator('.restr-text').first()).toHaveText('places some Order')
  await pick(page, row.locator('.picker-trigger').nth(1), 'only')
  await expect(insp.locator('.restr-text').first()).toHaveText('places only Order')
  await pick(page, row.locator('.picker-trigger').nth(1), 'some')
  let ttl = await turtle(page)
  expect(ttl).toMatch(/owl:onProperty ord:places\s*;\s*owl:someValuesFrom ord:Order/)

  // move it into the definition: Customer becomes a defined class (≡ on the canvas)
  await select(page, 'Customer')
  await insp.locator('.restr-row').first().getByTitle('Move it into the definition').click()
  await expect(node(page, 'Customer')).toContainText('≡')
  ttl = await turtle(page)
  expect(ttl).toMatch(/ord:Customer[^.]*owl:equivalentClass/s)
})

test('annotations, languages and the display language', async ({ page }) => {
  await select(page, 'Order')
  const insp = inspector(page)
  await pick(page, insp.getByRole('button', { name: '+ Add annotation' }).last(), 'Label')
  const value = insp.getByRole('textbox', { name: 'value' }).last()
  await value.fill('Commande')
  await insp.getByRole('textbox', { name: /Language tag/ }).last().fill('fr')
  const ttl = await turtle(page)
  expect(ttl).toMatch(/"Commande"@fr/)

  // Names ▾: show French labels where there are some (Customer has "Client"@fr)
  await pick(page, page.getByRole('button', { name: /^Names:/ }), 'Names: fr')
  await expect(node(page, 'Client')).toBeVisible()
})

test('individuals: instance of a class, a data value, a fact', async ({ page }) => {
  await select(page, 'Customer')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ New individual of Customer' }).click()
  await nameField(page).fill('AcmeCorp')
  await expect(node(page, 'AcmeCorp')).toBeVisible()
  await insp.getByRole('button', { name: '+ Add value' }).click()
  await insp.getByPlaceholder('a string').last().fill('C-001')
  // a second individual, an order, and a fact between them
  await select(page, 'Order')
  await insp.getByRole('button', { name: '+ New individual of Order' }).click()
  await nameField(page).fill('Order42')
  await select(page, 'AcmeCorp')
  await pick(page, insp.getByRole('button', { name: '+ Relate to individual…' }), 'Order42')
  const ttl = await turtle(page)
  expect(ttl).toMatch(/ord:AcmeCorp a owl:NamedIndividual, ord:Customer/)
  expect(ttl).toMatch(/ord:AcmeCorp[^.]*"C-001"/s)
  expect(ttl).toMatch(/ord:AcmeCorp[^.]*ord:places ord:Order42/s)
})

test('model settings: name, base IRI and prefix drive the IRIs', async ({ page }) => {
  const insp = inspector(page)
  await insp.getByRole('textbox', { name: 'Prefix', exact: true }).fill('shop')
  await insp.getByRole('textbox', { name: 'Base IRI' }).fill('https://example.com/shop')
  await insp.getByRole('textbox', { name: 'Version (owl:versionInfo)' }).fill('2.0.0')
  const ttl = await turtle(page)
  expect(ttl).toContain('@prefix shop: <https://example.com/shop#>')
  expect(ttl).toContain('shop:Customer a owl:Class')
  expect(ttl).toContain('owl:versionInfo "2.0.0"')
})
