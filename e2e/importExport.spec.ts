import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { closeExport, downloaded, exportText, fresh, inspector, loadSample, node, turtle, undo } from './helpers'

const own = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

test.beforeEach(async ({ page }) => fresh(page))

test('Import OWL: read a Turtle file, see the summary, replace the model, undo', async ({ page }) => {
  await page.getByRole('button', { name: 'Import…' }).click()
  const modal = page.locator('.modal')
  await expect(modal.getByRole('heading', { name: 'Import OWL ontology' })).toBeVisible()
  await modal.locator('input[type=file]').setInputFiles(own('library.ttl'))
  await expect(modal.locator('.import-result h3')).toContainText('Library')
  await expect(modal.locator('.import-counts')).toContainText(/3\s*classes/)
  await modal.getByRole('button', { name: 'Replace current model' }).click()
  await expect(page.locator('.brand')).toContainText('Library')
  for (const n of ['Item', 'Book', 'Member', 'Dune']) await expect(node(page, n)).toBeVisible()

  // exporting gives the same OWL back
  const ttl = await turtle(page)
  expect(ttl).toContain('@prefix lib: <https://example.org/library#>')
  expect(ttl).toMatch(/lib:Book a owl:Class[^.]*rdfs:subClassOf lib:Item/s)
  expect(ttl).toMatch(/owl:hasKey \( lib:isbn \)/)
  expect(ttl).toMatch(/lib:borrows a owl:ObjectProperty[^.]*owl:inverseOf lib:borrowedBy/s)
  expect(ttl).toMatch(/lib:Dune a owl:NamedIndividual, lib:Book/)

  await undo(page)
  await expect(page.locator('.brand')).toContainText('Order Domain')
})

test('Import OWL: pasted RDF/XML (from the export) round-trips, and bad input is reported', async ({ page }) => {
  const rdfxml = await exportText(page, 'OWL 2', 'RDF/XML')
  await closeExport(page)
  expect(rdfxml).toContain('<rdf:RDF')
  await page.getByRole('button', { name: 'Import…' }).click()
  const modal = page.locator('.modal')
  await modal.getByText('…or paste the ontology').click()
  await modal.locator('textarea').fill('this is not RDF <<<')
  await modal.getByRole('button', { name: 'Read pasted text' }).click()
  await expect(modal.locator('.import-error')).toBeVisible()
  await modal.locator('textarea').fill(rdfxml)
  await modal.getByRole('button', { name: 'Read pasted text' }).click()
  await expect(modal.locator('.import-result h3')).toContainText('Order Domain')
  await modal.getByRole('button', { name: 'Replace current model' }).click()
  await expect(node(page, 'Customer')).toBeVisible()
  expect(await turtle(page)).toMatch(/ord:places a owl:ObjectProperty, owl:InverseFunctionalProperty/)
})

test('Export: every OWL syntax', async ({ page }) => {
  const turtleText = await exportText(page, 'OWL 2', 'Turtle')
  expect(turtleText).toContain('ord:Customer a owl:Class')
  expect(await exportText(page, 'OWL 2', 'RDF/XML')).toMatch(/<owl:Class rdf:about="https:\/\/example.org\/order#Customer"/)
  const manchester = await exportText(page, 'OWL 2', 'Manchester')
  expect(manchester).toContain('Class: ord:Customer')
  expect(manchester).toMatch(/SubClassOf:[^]*ord:Party/)
  const jsonld = JSON.parse(await exportText(page, 'OWL 2', 'JSON-LD'))
  expect(JSON.stringify(jsonld)).toMatch(/"(ord:|https:\/\/example\.org\/order#)Customer"/)
  const nt = await exportText(page, 'OWL 2', 'N-Triples')
  expect(nt).toContain('<https://example.org/order#Customer> <http://www.w3.org/1999/02/22-rdf-syntax-ns#type> <http://www.w3.org/2002/07/owl#Class> .')

  // Download uses the syntax's extension
  const file = await downloaded(page, () => page.locator('.modal').getByRole('button', { name: 'Download' }).click())
  expect(file.name).toBe('orderDomain.nt')
  expect(file.text).toBe(nt)
})

test('Export: SHACL shapes and their options', async ({ page }) => {
  const shacl = await exportText(page, 'SHACL shapes')
  expect(shacl).toContain('sh:NodeShape')
  expect(shacl).toMatch(/sh:targetClass ord:Customer/)
  expect(shacl).not.toContain('sh:closed true')
  await page.locator('.modal').getByText('Closed: no other properties').click()
  await expect(page.locator('.modal pre')).toContainText('sh:closed true')
})

test('Export: HTML documentation preview, diagram option and download', async ({ page }) => {
  await loadSample(page, 'Clinical care')
  const html = await exportText(page, 'HTML documentation')
  expect(html).toMatch(/^<!DOCTYPE html>/)
  expect(html).toContain('<svg')
  // the preview is a sandboxed frame showing the page
  const frame = page.frameLocator('iframe.docs-preview')
  await expect(frame.locator('h1')).toHaveText('Clinical Care')
  await expect(frame.locator('#class-Patient')).toBeVisible()
  await expect(page.locator('iframe.docs-preview')).toHaveAttribute('sandbox', '')

  // without the diagram (the preview is redrawn)
  await page.locator('.modal').getByLabel('Diagram').uncheck()
  await expect.poll(async () => (await page.locator('iframe.docs-preview').getAttribute('srcdoc')) ?? '').not.toContain('<svg')
  await expect(frame.locator('h1')).toHaveText('Clinical Care')

  const file = await downloaded(page, () => page.locator('.modal').getByRole('button', { name: 'Download' }).click())
  expect(file.name).toBe('clinicalCare.html')
  expect(file.text).toContain('<title>Clinical Care')
  expect(file.text).not.toMatch(/<script/i)
})

test('Export reflects edits made while it is closed', async ({ page }) => {
  await node(page, 'Supplier').click()
  await inspector(page).getByRole('button', { name: 'Delete class' }).click()
  expect(await turtle(page)).not.toContain('ord:Supplier a owl:Class')
})
