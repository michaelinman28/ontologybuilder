import { expect, test, type Page } from '@playwright/test'
import { clickPane, fresh, inspector, loadSample, select, turtle, undo } from './helpers'

// The reasoner service (HermiT, Java) runs on 127.0.0.1:8095; the config starts it if it isn't running.
test.beforeEach(async ({ page }) => {
  await fresh(page)
  await loadSample(page, 'Clinical care')
  await clickPane(page)
})

async function reason(page: Page) {
  await page.getByRole('button', { name: '⚙ Reason' }).click()
  await expect(inspector(page).locator('.reasoner p.muted').filter({ hasText: /^HermiT [\d.]+, \d+ ms\./ })).toBeVisible({ timeout: 60_000 })
}

const results = (page: Page) => inspector(page).locator('.reasoner').first()

test('Reason: classifies individuals and infers facts, with explanations', async ({ page }) => {
  await reason(page)
  const r = results(page)
  await expect(r).toContainText('Consistent.')
  const maria = r.locator('.inf-item').filter({ hasText: 'MariaOkafor' }).filter({ hasText: 'HighRiskPatient' })
  await expect(maria).toHaveCount(1)
  await expect(r.locator('.inf-item').filter({ hasText: 'receivedCareFrom' })).toHaveCount(1)

  // Why? lists the statements it follows from
  await maria.getByRole('button', { name: 'Why?' }).click()
  await expect(maria.locator('.explanation').first()).toBeVisible({ timeout: 30_000 })
  await expect(maria.locator('.explanation').first()).toContainText('HighRiskPatient')

  // inferred links are drawn on the canvas, and can be hidden
  await expect(page.locator('.react-flow__edge-inferred')).toHaveCount(4)
  await r.getByLabel('Show inferred links on the canvas').uncheck()
  await expect(page.locator('.react-flow__edge-inferred')).toHaveCount(0)
})

test('Accept turns an inference into a stated fact; Accept all; one undo', async ({ page }) => {
  await reason(page)
  const r = results(page)
  const item = r.locator('.inf-item').filter({ hasText: 'MariaOkafor' }).filter({ hasText: 'HighRiskPatient' })
  await item.getByRole('button', { name: 'Accept' }).click()
  // accepted: it is part of the model now, so it leaves the list and appears in the export
  await expect(item).toHaveCount(0)
  expect(await turtle(page)).toMatch(/care:MariaOkafor a owl:NamedIndividual,[^.;]*care:HighRiskPatient/)

  await clickPane(page)
  await r.getByRole('button', { name: /^Accept all \d+$/ }).click()
  await expect(r.locator('.inf-item')).toHaveCount(0)
  expect(await turtle(page)).toMatch(/care:MariaOkafor[^]*care:receivedCareFrom care:StMarysHospital/)
  // undo takes the accepted facts out again (the results list isn't part of undo: running again brings them back)
  await undo(page)
  expect(await turtle(page)).not.toMatch(/care:receivedCareFrom care:StMarysHospital/)
  await expect(r.getByText('The model changed since this ran.')).toBeVisible()
  await r.getByRole('button', { name: 'Run again' }).click()
  await expect(r.locator('.inf-item')).toHaveCount(3, { timeout: 60_000 })
})

test('the results go out of date after an edit, and "Reason after each edit" re-runs it', async ({ page }) => {
  await reason(page)
  await select(page, 'Ward')
  await inspector(page).getByRole('textbox', { name: 'Definition (skos:definition)' }).fill('A ward, edited.')
  await clickPane(page)
  await expect(inspector(page).getByText('The model changed since this ran.')).toBeVisible()

  const auto = inspector(page).getByLabel('Reason after each edit')
  await auto.check()
  await expect(inspector(page).getByText('The model changed since this ran.')).toBeHidden({ timeout: 30_000 })
  // the setting is remembered
  await page.reload()
  await expect(inspector(page).getByLabel('Reason after each edit')).toBeChecked()
  await inspector(page).getByLabel('Reason after each edit').uncheck()
})

test('the data check can include what the reasoner inferred', async ({ page }) => {
  await reason(page)
  const include = inspector(page).getByLabel('Include what the reasoner inferred')
  await expect(include).toBeChecked()
  await expect(inspector(page).getByText(/only stated data is checked/i)).toHaveCount(0)
  await include.uncheck()
  await expect(include).not.toBeChecked()
})

test('an inconsistent model is reported', async ({ page }) => {
  // MariaOkafor is a Patient; also make her a Medication, which is disjoint with persons
  await select(page, 'MariaOkafor')
  const insp = inspector(page)
  await insp.getByRole('button', { name: '+ Add class…' }).click()
  await page.locator('.picker-pop .picker-search').fill('Medication')
  await page.locator('.picker-pop .picker-item').filter({ hasText: /^Medication$/ }).first().click()
  await clickPane(page)
  await page.getByRole('button', { name: '⚙ Reason' }).click()
  await expect(inspector(page).locator('.reasoner .inconsistent')).toBeVisible({ timeout: 60_000 })
})

test('when the reasoner service is down: a clear message, and auto-reasoning turns itself off', async ({ page }) => {
  await page.route('**/reasoner/**', (route) => route.abort())
  await inspector(page).getByLabel('Reason after each edit').check()
  await page.getByRole('button', { name: '⚙ Reason' }).click()
  await expect(inspector(page).locator('.reasoner .field-msg.error')).toContainText('npm run reasoner')
  await expect(inspector(page).locator('.reasoner .field-msg.error')).toContainText('Reason after each edit was turned off')
  await expect(inspector(page).getByLabel('Reason after each edit')).not.toBeChecked()
  // the rest of the app keeps working
  expect(await turtle(page)).toContain('care:Patient a owl:Class')
})
