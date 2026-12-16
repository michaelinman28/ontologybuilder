import { expect, type Locator, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'

/** a file in tests/fixtures */
export const fixture = (name: string) => fileURLToPath(new URL(`../tests/fixtures/${name}`, import.meta.url))

/**
 * A fresh app: no saved model, so the Order domain sample (the first-run model) is on the canvas. Confirm dialogs
 * (Clear, …) are accepted.
 */
export async function fresh(page: Page) {
  page.on('dialog', (d) => d.accept().catch(() => {}))
  await captureDownloads(page)
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await expect(nodes(page).first()).toBeVisible()
  await expect(node(page, 'Customer')).toBeVisible()
}

/**
 * Files the app offers for download (Save, Export… → Download, reports) are kept in the page instead of being
 * downloaded: a real download in headless Edge upsets Playwright when the page closes. Read them with `downloaded`.
 */
async function captureDownloads(page: Page) {
  await page.addInitScript(() => {
    const blobs = new Map<string, Blob>()
    const w = window as unknown as { __downloads: { name: string; text: Promise<string> }[] }
    w.__downloads = []
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = (b: Blob | MediaSource) => {
      const url = create(b)
      if (b instanceof Blob) blobs.set(url, b)
      return url
    }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      const blob = blobs.get(this.href)
      if (this.download && blob) w.__downloads.push({ name: this.download, text: blob.text() })
      else click.call(this)
    }
  })
}

/** Wait for the next file the app offers for download; returns its name and text. */
export async function downloaded(page: Page, run: () => Promise<unknown>): Promise<{ name: string; text: string }> {
  const count = () => page.evaluate(() => (window as unknown as { __downloads: unknown[] }).__downloads.length)
  const before = await count()
  await run()
  await expect.poll(count).toBeGreaterThan(before)
  return page.evaluate(async (i) => {
    const d = (window as unknown as { __downloads: { name: string; text: Promise<string> }[] }).__downloads[i]
    return { name: d.name, text: await d.text }
  }, before)
}

/** Run a command from one of the toolbar's menus (File ▾, Versions ▾, ⋯ More). */
export async function command(page: Page, menu: 'File ▾' | 'Versions ▾' | 'More', item: string | RegExp) {
  await page.getByRole('button', { name: menu, exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

/** Load a sample from the toolbar's File ▾ menu. */
export async function loadSample(page: Page, label: 'Order domain' | 'Clinical care') {
  await command(page, 'File ▾', new RegExp(label))
  await expect(page.locator('.brand')).toContainText(label === 'Clinical care' ? 'Clinical Care' : 'Order Domain')
  await settled(page)
}

/** Wait until no node moves any more (a sample is laid out a moment after it loads). */
export async function settled(page: Page) {
  const layout = () => page.locator('.react-flow__node').evaluateAll((els) => els.map((e) => (e as HTMLElement).style.transform).join('|'))
  let last = ''
  await expect
    .poll(
      async () => {
        const now = await layout()
        const same = now === last
        last = now
        return same
      },
      { intervals: [400], timeout: 20_000 },
    )
    .toBe(true)
}

/** Every class / enumeration / individual box on the canvas (not the derived data-property rectangles). */
export const nodes = (page: Page) => page.locator('.react-flow__node:not([data-id^="dp:"])')

/** The canvas node whose name is exactly `name`. */
export const node = (page: Page, name: string) =>
  page.locator('.react-flow__node').filter({ has: page.locator('.class-name', { hasText: new RegExp(`^${escapeRe(name)}$`) }) }).first()

/** The right-hand details panel. */
export const inspector = (page: Page) => page.locator('aside').last()

/** The Name field of the selected element (a combobox for classes and properties, a textbox for individuals). */
export const nameField = (page: Page) => inspector(page).locator('.inspector-body > label.field').filter({ has: page.locator('span', { hasText: /^Name$/ }) }).locator('input').first()

/** Select an element by clicking its node on the canvas. */
export async function select(page: Page, name: string) {
  const n = node(page, name)
  await n.scrollIntoViewIfNeeded()
  await n.click()
  await expect(nameField(page)).toHaveValue(name)
}

/** Click empty canvas (deselects; the panel shows the model). */
export async function clickPane(page: Page) {
  await page.locator('.react-flow__pane').click({ position: { x: 8, y: 8 } })
}

/**
 * Pick `label` in a searchable dropdown (SearchSelect): open it with its trigger, type to filter, click the option.
 */
export async function pick(page: Page, trigger: Locator, label: string | RegExp) {
  const pop = page.locator('.picker-pop')
  // A picker closes when something under it scrolls; Playwright's own scroll-into-view lands just after the click,
  // so scroll first and retry the click until the list stays open.
  await trigger.scrollIntoViewIfNeeded()
  await expect(async () => {
    if (!(await pop.isVisible())) await trigger.click()
    await expect(pop).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })
  const item = pop.locator('.picker-item').filter({ has: page.locator('.picker-label', { hasText: typeof label === 'string' ? new RegExp(`^${escapeRe(label)}$`) : label }) })
  await item.first().click()
  await expect(pop).toBeHidden()
}

export type ExportTab = 'OWL 2' | 'SHACL shapes' | 'HTML documentation'
export type OwlSyntax = 'Turtle' | 'RDF/XML' | 'Manchester' | 'JSON-LD' | 'N-Triples'

/** Open Export…, pick a tab (and syntax), and return the text shown. Leaves the dialog open. */
export async function exportText(page: Page, tab: ExportTab = 'OWL 2', syntax?: OwlSyntax): Promise<string> {
  const modal = page.locator('.modal')
  if (!(await modal.isVisible())) await page.getByRole('button', { name: 'Export…' }).click()
  // read without waiting: the element may not be there yet
  const shown = () =>
    modal.evaluate((m, html) => (html ? m.querySelector('iframe.docs-preview')?.getAttribute('srcdoc') : m.querySelector('pre')?.textContent) ?? '', tab === 'HTML documentation')
  const tabButton = modal.locator('.modal-head').getByRole('button', { name: tab, exact: true })
  const syntaxButton = syntax ? modal.getByRole('button', { name: syntax, exact: true }) : null
  // the text is written asynchronously: after switching, wait for it to change
  const switching = !(await tabButton.evaluate((b) => b.classList.contains('active'))) || (syntaxButton && !(await syntaxButton.evaluate((b) => b.classList.contains('active'))))
  const before = await shown()
  await tabButton.click()
  if (syntaxButton) await syntaxButton.click()
  await expect.poll(async () => {
    const now = await shown()
    return now !== '' && (!switching || now !== before)
  }).toBe(true)
  return shown()
}

/** The Turtle of the current model (opens and closes the Export dialog). */
export async function turtle(page: Page): Promise<string> {
  const t = await exportText(page, 'OWL 2', 'Turtle')
  await closeExport(page)
  return t
}

export async function closeExport(page: Page) {
  await page.locator('.modal').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.modal')).toBeHidden()
}

/** Ctrl+Z / Ctrl+Y on the canvas (not in a field). */
export async function undo(page: Page) {
  await page.getByRole('button', { name: '↶' }).click()
}
export async function redo(page: Page) {
  await page.getByRole('button', { name: '↷' }).click()
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Collect uncaught page errors, so a test can assert there were none. */
export function pageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}
