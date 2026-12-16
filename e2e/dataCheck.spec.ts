import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { clickPane, downloaded, fresh, inspector, select } from './helpers'

const own = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))

test.beforeEach(async ({ page }) => fresh(page))

test('live data check: problems on the individual, tips and one-click fixes', async ({ page }) => {
  await select(page, 'Customer')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ New individual of Customer' }).click()
  // the new individual's panel lists what it is missing, with fixes
  await expect(insp.getByText('Data check problems')).toBeVisible()
  await expect(insp.getByText('Every Party has exactly one partyId (string)')).toBeVisible()
  await expect(insp.getByText('Every Customer has exactly one tier (one of CustomerTier)')).toBeVisible()

  // the model panel summarizes, with "How to fix?" opening the tip
  await clickPane(page)
  await expect(insp.getByText('3 problems in 1 individual')).toBeVisible()
  await insp.getByRole('button', { name: 'How to fix?' }).first().click()
  await expect(insp.locator('.fix-tip').first()).toContainText('which every Party must have')

  // fix one: make tier optional on Customer (a model change); the count drops
  await insp.getByRole('button', { name: 'How to fix?' }).last().click()
  await insp.locator('.fix-tip').last().getByRole('button', { name: 'Make it optional on Customer' }).click()
  await expect(insp.getByText('2 problems in 1 individual')).toBeVisible()
})

test('live data check: a fix that adds the missing value selects the individual', async ({ page }) => {
  await select(page, 'Customer')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ New individual of Customer' }).click()
  await insp.getByRole('button', { name: 'Add a partyId' }).click()
  await insp.getByPlaceholder('a string').last().fill('P-1')
  await expect(insp.getByText('Every Party has exactly one partyId (string)')).toBeHidden()
})

test('Check data…: a Turtle file with problems, and the report download', async ({ page }) => {
  await page.getByRole('button', { name: 'Check data…' }).click()
  const modal = page.locator('.modal')
  await modal.locator('input[type=file]').setInputFiles(own('customers.ttl'))
  await expect(modal.locator('.file-result')).toContainText('2 individuals')
  const problems = modal.locator('.problem-group')
  await expect(problems).toHaveCount(1)
  await expect(problems.first()).toContainText('c2')
  await expect(problems.first()).toContainText('partyId')
  await expect(problems.first()).toContainText('platinum')

  const report = await downloaded(page, () => modal.getByRole('button', { name: 'Download as CSV' }).click())
  expect(report.name).toBe('orderDomain-problems.csv')
  expect(report.text.split('\n')[0]).toMatch(/individual/i)
  expect(report.text).toContain('c2')
})

test('Check data…: a CSV file mapped to a class', async ({ page }) => {
  await page.getByRole('button', { name: 'Check data…' }).click()
  const modal = page.locator('.modal')
  await modal.locator('input[type=file]').setInputFiles(own('customers.csv'))
  await expect(modal.locator('.csv-mapping h3')).toContainText('customers.csv')
  await expect(modal.locator('.csv-mapping select').first()).toHaveValue(/customer/i)
  await expect(modal.locator('.file-result')).toContainText('2 individuals')
  await expect(modal.locator('.problem-group')).toHaveCount(1)
  await expect(modal.locator('.problem-group').first()).toContainText('bob')
  await expect(modal.locator('.problem-group').first()).toContainText('row 2')

  // skip the name column: now neither row has a name
  const nameRow = modal.locator('.csv-mapping tbody tr').filter({ has: page.locator('td', { hasText: /^name$/ }) })
  await nameRow.locator('select').selectOption('ignore')
  await expect(modal.locator('.problem-group')).toHaveCount(2)
})

test('Check data…: pasted data, and a file that is not data', async ({ page }) => {
  await page.getByRole('button', { name: 'Check data…' }).click()
  const modal = page.locator('.modal')
  await modal.getByText('…or paste the data').click()
  await modal.locator('textarea').fill('@prefix ord: <https://example.org/order#> .\nord:p1 a ord:Product ; ord:sku "A" ; ord:price 3.5 .')
  await modal.getByRole('button', { name: 'Check pasted data' }).click()
  await expect(modal.locator('.file-result .ok')).toContainText('Every individual meets the model’s rules')
  await modal.locator('textarea').fill('@prefix broken')
  await modal.getByRole('button', { name: 'Check pasted data' }).click()
  await expect(modal.locator('.import-error')).toBeVisible()
})

test('Check data…: the JSON-LD context template', async ({ page }) => {
  await page.getByRole('button', { name: 'Check data…' }).click()
  const file = await downloaded(page, () => page.locator('.modal').getByRole('button', { name: 'JSON-LD context' }).click())
  expect(file.name).toBe('orderDomain.context.jsonld')
  const ctx = JSON.parse(file.text)
  expect(JSON.stringify(ctx)).toContain('https://example.org/order#')
})
