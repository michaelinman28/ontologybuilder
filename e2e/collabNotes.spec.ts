import { expect, test, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { clickPane, downloaded, fresh, inspector, loadSample, nameField, node, select, undo } from './helpers'

test.beforeEach(async ({ page }) => fresh(page))

const comments = (page: Page) => inspector(page).locator('.comments-section').last()

/** sign in as `name` the first time (the comments section asks once) */
async function signIn(page: Page, name: string) {
  const ask = comments(page).getByLabel('Your name')
  await ask.fill(name)
  await ask.press('Enter')
  await expect(comments(page).getByRole('button', { name: 'Comment' })).toBeVisible()
}

async function comment(page: Page, text: string) {
  const box = comments(page).locator('.comment-box textarea').last()
  await box.fill(text)
  await comments(page).getByRole('button', { name: 'Comment' }).click()
}

test('comment on a class: name asked once, reply, resolve, badge, kept across reload and in the saved file', async ({ page }, info) => {
  await select(page, 'Customer')
  await signIn(page, 'Ana')
  await comment(page, 'Should a customer always be a person?')
  const thread = comments(page).locator('.comment-thread').first()
  await expect(thread).toContainText('Ana')
  await expect(thread).toContainText('Should a customer always be a person?')
  // the canvas shows an open thread on Customer, and the toolbar counts it
  await expect(node(page, 'Customer').locator('.comment-badge')).toBeVisible()
  await expect(page.getByRole('button', { name: /Comments \(1\)/ })).toBeVisible()

  await thread.getByRole('button', { name: 'Reply' }).click()
  await thread.locator('textarea').fill('Organizations buy too.')
  await thread.getByRole('button', { name: 'Reply', exact: true }).last().click()
  await expect(thread.locator('.comment.reply')).toContainText('Organizations buy too.')

  // the name is remembered: no question on the next element
  await select(page, 'Order')
  await expect(comments(page).getByLabel('Your name')).toHaveCount(0)

  // kept across a reload
  await page.reload()
  await select(page, 'Customer')
  await expect(comments(page).locator('.comment-thread')).toContainText('Organizations buy too.')

  // in the saved file, beside the model (not in the ontology), and back after opening it
  const { text } = await downloaded(page, () => page.getByRole('button', { name: 'Save' }).click())
  const saved = JSON.parse(text)
  expect(saved.comments).toHaveLength(1)
  expect(saved.comments[0].comments.map((c: { author: string }) => c.author)).toEqual(['Ana', 'Ana'])
  const file = info.outputPath('model.json')
  writeFileSync(file, text)
  await loadSample(page, 'Clinical care')
  await expect(page.getByRole('button', { name: /Comments \(\d\)/ })).toHaveCount(0)
  await page.locator('input[type=file][accept*="json"]').setInputFiles(file)
  await expect(node(page, 'Customer').locator('.comment-badge')).toBeVisible()

  // resolve: the badge goes, the thread is listed as resolved
  await select(page, 'Customer')
  await comments(page).locator('.comment-thread').first().getByRole('button', { name: 'Resolve' }).click()
  await expect(node(page, 'Customer').locator('.comment-badge')).toHaveCount(0)
  await expect(comments(page).getByRole('button', { name: 'show 1 resolved' })).toBeVisible()
  // and resolving is undone like any edit
  await undo(page)
  await expect(node(page, 'Customer').locator('.comment-badge')).toBeVisible()

  // comments never reach the OWL export
  await page.getByRole('button', { name: 'Export…' }).click()
  await expect(page.locator('.modal pre')).toContainText('owl:Ontology')
  await expect(page.locator('.modal pre')).not.toContainText('Organizations buy too')
})

test('the list of comments goes to the element; a deleted element keeps its threads', async ({ page }) => {
  await clickPane(page)
  await signIn(page, 'Ben')
  await comment(page, 'Ready for review on Friday')
  await select(page, 'Supplier')
  await comment(page, 'Rename to Vendor?')

  await page.getByRole('button', { name: /Comments \(2\)/ }).click()
  const list = page.getByRole('dialog', { name: 'Comments' })
  await expect(list.locator('.comment-item')).toHaveCount(2)
  await list.locator('.comment-item', { hasText: 'Rename to Vendor?' }).locator('.comment-item-main').click()
  await expect(list).toBeHidden()
  await expect(nameField(page)).toHaveValue('Supplier')

  // delete Supplier: its thread stays, marked as about a deleted element
  await page.keyboard.press('Delete')
  await expect(node(page, 'Supplier')).toHaveCount(0)
  await page.getByRole('button', { name: /Comments \(2\)/ }).click()
  await expect(list.locator('.comment-item.orphan')).toContainText('Supplier (deleted)')
  await list.locator('.comment-item.orphan').getByRole('button', { name: 'Delete thread' }).click()
  await expect(list.locator('.comment-item')).toHaveCount(1)
})

test('comments on a data property show on its class', async ({ page }) => {
  await select(page, 'Product')
  const row = inspector(page)
    .locator('.dp-item')
    .filter({ has: page.locator('input[placeholder="name"][value="price"]') })
    .first()
  await row.getByRole('button', { name: '▸' }).click()
  const section = row.locator('.comments-section')
  await section.getByLabel('Your name').fill('Cy')
  await section.getByLabel('Your name').press('Enter')
  await section.locator('textarea').fill('Which currency?')
  await section.getByRole('button', { name: 'Comment' }).click()
  await expect(section.locator('.comment-thread')).toContainText('Which currency?')
  await expect(node(page, 'Product').locator('.comment-badge')).toBeVisible()
})

test('History: save a version, edit, restore it (one undo step), download it, delete it', async ({ page }) => {
  await page.getByRole('button', { name: 'History…' }).click()
  const dialog = page.getByRole('dialog', { name: 'History' })
  await dialog.getByLabel('Version name').fill('Before the review')
  await dialog.getByLabel('What changed').fill('Order domain as drafted')
  await dialog.getByRole('button', { name: 'Save version' }).click()
  await expect(dialog.locator('.version')).toContainText('Before the review')
  await expect(dialog.locator('.version')).toContainText('Order domain as drafted')
  await dialog.getByRole('button', { name: 'Close' }).click()

  await select(page, 'Supplier')
  await nameField(page).fill('Vendor')
  await expect(node(page, 'Vendor')).toBeVisible()

  await page.getByRole('button', { name: 'History…' }).click()
  const named = dialog.locator('.version').filter({ has: page.locator('.version-name', { hasText: /^Before the review$/ }) })
  await named.getByRole('button', { name: 'Restore' }).click()
  await expect(dialog).toBeHidden()
  await expect(node(page, 'Supplier')).toBeVisible()
  await expect(node(page, 'Vendor')).toHaveCount(0)
  // one undo brings the edit back
  await undo(page)
  await expect(node(page, 'Vendor')).toBeVisible()

  // the canvas before restoring was kept automatically
  await page.getByRole('button', { name: 'History…' }).click()
  await expect(dialog.locator('.version.auto')).toContainText('Before restoring “Before the review”')

  // compare the version with the canvas: the rename shows as a change
  await named.getByRole('button', { name: 'Compare with now' }).click()
  await expect(dialog).toBeHidden()
  const changes = page.getByRole('region', { name: 'Changes' })
  await expect(changes).toContainText('Before the review')
  await expect(changes).toContainText('Vendor')
  await changes.locator('.compare-head button').click()
  await expect(changes).toBeHidden()
  await page.getByRole('button', { name: 'History…' }).click()

  const { name, text } = await downloaded(page, () => named.getByRole('button', { name: 'Download' }).click())
  expect(name).toMatch(/\.json$/)
  expect(JSON.parse(text).nodes.some((n: { data: { label: string } }) => n.data.label === 'Supplier')).toBe(true)

  await named.getByRole('button', { name: 'Delete' }).click()
  await expect(named).toHaveCount(0)
  // versions are kept across a reload
  await dialog.getByRole('button', { name: 'Close' }).click()
  await page.reload()
  await page.getByRole('button', { name: 'History…' }).click()
  await expect(dialog.locator('.version.auto')).toHaveCount(1)
})

test('a snapshot is taken before loading a sample or clearing', async ({ page }) => {
  await loadSample(page, 'Clinical care')
  await page.getByRole('button', { name: 'Clear' }).click()
  await page.getByRole('button', { name: 'History…' }).click()
  const dialog = page.getByRole('dialog', { name: 'History' })
  await expect(dialog.locator('.version.auto').first()).toContainText('Before clearing the canvas')
  await expect(dialog.locator('.version.auto').nth(1)).toContainText('Before opening “Clinical Care”')
  // restore the Order domain from the snapshot
  await dialog.locator('.version', { hasText: 'Before opening' }).getByRole('button', { name: 'Restore' }).click()
  await expect(node(page, 'Customer')).toBeVisible()
})
