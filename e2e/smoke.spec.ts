import { expect, test } from '@playwright/test'
import { fresh, nodes, pageErrors, turtle } from './helpers'

test('the app starts with the Order domain sample and exports it', async ({ page }) => {
  const errors = pageErrors(page)
  await fresh(page)
  await expect(page.locator('.brand')).toContainText('Order Domain')
  await expect(nodes(page)).toHaveCount(7)
  const ttl = await turtle(page)
  expect(ttl).toContain('ord:Customer a owl:Class')
  expect(errors).toEqual([])
})
