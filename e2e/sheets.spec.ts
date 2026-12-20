import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { backgroundAlpha, clippedText, overlaps, textBoxes, viewportOverflow } from './layout'

async function sheetIsClean(page: Page) {
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  await page.waitForTimeout(500) // slide-in animation
  // an opaque sheet: the board must not show through its text (the "text over text" bug)
  expect(await backgroundAlpha(sheet)).toBe(1)
  expect(overlaps(await textBoxes(sheet)), 'overlapping text').toEqual([])
  expect(await clippedText(sheet), 'text cut off').toEqual([])
  expect(await viewportOverflow(page)).toBeLessThanOrEqual(0)
  const box = (await sheet.boundingBox())!
  const vp = page.viewportSize()!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5)
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 0.5)
  return sheet
}

/** Drags a coin onto another one with the mouse (pointer events, as a finger would). */
async function dragCoin(page: Page, from: string, to: string) {
  const a = (await page.locator('[data-entity-id]', { hasText: from }).first().locator('.orb').boundingBox())!
  const b = (await page.locator('[data-entity-id]', { hasText: to }).first().locator('.orb').boundingBox())!
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 12, { steps: 4 })
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
}

test('expense: drag an account onto a category, type the sum, done', async ({ board: page }) => {
  const amount = page.locator('[data-entity-id]', { hasText: 'Транспорт' }).locator('.coin-amount')
  // the seeded budget is shared by all device projects, so compare with what was there
  const before = Number((await amount.textContent())!.replace(/\D/g, ''))
  await dragCoin(page, 'Этот месяц', 'Транспорт')

  const sheet = await sheetIsClean(page)
  await expect(sheet.getByRole('heading')).toHaveText('Расход')
  for (const k of ['1', '2', '0', '+', '3', '0']) await sheet.getByRole('button', { name: k, exact: true }).click()
  await expect(sheet.locator('.display')).toContainText('150')
  // the Done key is on screen without scrolling the sheet
  const done = sheet.getByRole('button', { name: 'Готово' })
  await expect(done).toBeInViewport({ ratio: 1 })
  await done.click()
  await expect(sheet).toBeHidden()
  await expect(amount).toHaveText(String(before + 150).replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f'))
})

test('change or reverse the accounts of a transfer without losing the draft', async ({ board: page }) => {
  await dragCoin(page, 'Этот месяц', 'Бэйбик')
  const sheet = page.getByRole('dialog')
  const from = sheet.getByRole('combobox', { name: 'Откуда' })
  const to = sheet.getByRole('combobox', { name: 'Куда', exact: true })
  const original = await from.inputValue()
  await sheet.getByRole('button', { name: '7', exact: true }).click()
  await sheet.getByLabel('Комментарий').fill('Черновик перевода')
  await from.selectOption({ label: 'Подушка' })
  const source = await from.inputValue()
  await to.selectOption(original)
  await sheet.getByRole('button', { name: 'Поменять местами' }).press('Enter')
  await expect(from).toHaveValue(original)
  await expect(to).toHaveValue(source)
  await expect(sheet.locator('.display .value')).toHaveText('7 ₽')
  await expect(sheet.getByLabel('Комментарий')).toHaveValue('Черновик перевода')
})

for (const [title, initialFrom, initialTo, nextFrom, nextTo] of [
  ['Расход', 'Этот месяц', 'Транспорт', 'Подушка', 'Продукты'],
  ['Доход', 'ЗП Игорь', 'Этот месяц', 'Аванс Игорь', 'Подушка'],
]) {
  test(`${title}: change both sides without closing the draft`, async ({ board: page }) => {
    if (title === 'Доход') {
      await page.getByRole('button', { name: /Доходы/ }).click()
      await expect(page.getByRole('button', { name: /Доходы/ })).toHaveAttribute('aria-expanded', 'true')
      await page.waitForTimeout(450)
    }
    await dragCoin(page, initialFrom, initialTo)
    const sheet = page.getByRole('dialog', { name: title, exact: true })
    const from = sheet.getByRole('combobox', { name: 'Откуда', exact: true })
    const to = sheet.getByRole('combobox', { name: 'Куда', exact: true })
    await sheet.getByRole('button', { name: '7', exact: true }).click()
    await sheet.getByLabel('Комментарий').fill('Черновик операции')
    await from.selectOption({ label: nextFrom })
    await to.selectOption({ label: nextTo })
    await expect(from.locator('option:checked')).toHaveText(nextFrom)
    await expect(to.locator('option:checked')).toHaveText(nextTo)
    await expect(sheet.locator('.display .value')).toHaveText('7 ₽')
    await expect(sheet.getByLabel('Комментарий')).toHaveValue('Черновик операции')
  })
}

test('category sheet: operations, then settings', async ({ board: page }) => {
  await page.locator('[data-entity-id]', { hasText: 'Продукты' }).click()
  const sheet = await sheetIsClean(page)
  await expect(sheet.locator('.list-row')).toHaveCount(1)
  await sheet.getByRole('button', { name: 'Настройки' }).click()
  await sheetIsClean(page)
  await expect(sheet.getByRole('button', { name: 'Сохранить' })).toBeVisible()
})

test('edit a transaction from the history', async ({ board: page }) => {
  await page.locator('[data-entity-id]', { hasText: 'Аренда' }).click()
  const sheet = await sheetIsClean(page)
  await sheet.locator('.list-row').first().click()
  await expect(sheet.getByRole('heading')).toHaveText('Расход')
  const from = sheet.getByRole('combobox', { name: 'Откуда', exact: true })
  const to = sheet.getByRole('combobox', { name: 'Куда', exact: true })
  await expect(from.locator('option', { hasText: 'ЗП Игорь' })).toHaveCount(0)
  await expect(to.locator('option', { hasText: 'Подушка' })).toHaveCount(0)
  await expect(to.locator('option', { hasText: 'Продукты' })).toHaveCount(1)
  await sheetIsClean(page)
  await expect(sheet.getByRole('button', { name: 'Удалить операцию' })).toBeVisible()
})

test('a transaction can be moved to another account', async ({ board: page }) => {
  const openFirst = async () => {
    await page.locator('[data-entity-id]', { hasText: 'Аренда' }).click()
    const sheet = page.getByRole('dialog')
    await sheet.locator('.list-row').first().click()
    return sheet
  }
  const sheet = await openFirst()
  const from = sheet.getByLabel('Откуда', { exact: true })
  const original = await from.inputValue()
  const other = (await from.locator('option').evaluateAll((o) => o.map((x) => (x as HTMLOptionElement).value))).find((v) => v !== original)!
  await expect(sheet.getByLabel('Куда', { exact: true })).toHaveValue(await sheet.locator('select').nth(1).inputValue())
  await from.selectOption(other)
  await sheet.getByRole('button', { name: 'Готово' }).click()
  await expect(sheet.getByLabel('Откуда', { exact: true })).toBeHidden()

  // saving returns to the category's history; open the same operation again
  await sheet.locator('.list-row').first().click()
  await expect(sheet.getByLabel('Откуда', { exact: true })).toHaveValue(other)
  await sheet.getByLabel('Откуда', { exact: true }).selectOption(original)
  await sheet.getByRole('button', { name: 'Готово' }).click()
  await expect(sheet.getByLabel('Откуда', { exact: true })).toBeHidden()
})

test('account balance adjustment sheet', async ({ board: page }) => {
  await page.locator('[data-entity-id]', { hasText: 'Этот месяц' }).click()
  await page.getByRole('button', { name: 'Изменить баланс' }).click()
  const sheet = await sheetIsClean(page)
  await expect(sheet.getByRole('heading')).toHaveText('Баланс счёта')
  await expect(sheet.getByRole('button', { name: 'Готово' })).toBeInViewport({ ratio: 1 })
})

test('new category sheet', async ({ board: page }) => {
  await page.getByRole('button', { name: 'Категория', exact: true }).click()
  await sheetIsClean(page)
})

test('settings sheet', async ({ board: page }) => {
  await page.getByRole('button', { name: 'Настройки', exact: true }).click()
  const sheet = await sheetIsClean(page)
  await expect(sheet.getByText('Регистрация')).toHaveCount(0)
})

test('edit mode: long press, then Done', async ({ board: page }) => {
  const coin = page.locator('[data-entity-id]', { hasText: 'Транспорт' }).locator('.orb')
  const c = (await coin.boundingBox())!
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(700)
  await page.mouse.up()
  await expect(page.locator('.board.editing')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Скрыть «Транспорт»' })).toBeVisible()
  expect(overlaps(await textBoxes(page.locator('.topbar'))), 'overlapping text').toEqual([])
  await page.getByRole('button', { name: 'Готово' }).click()
  await expect(page.locator('.board.editing')).toHaveCount(0)
})

test('the feed lists all operations by day, newest first, with the time', async ({ board: page }) => {
  await dragCoin(page, 'Этот месяц', 'Еда в городе')
  const sheet = page.getByRole('dialog')
  for (const k of ['1', '4', '3', '3']) await sheet.getByRole('button', { name: k, exact: true }).click()
  await sheet.getByRole('button', { name: 'Готово' }).click()
  await expect(sheet).toBeHidden()

  await page.getByRole('button', { name: 'Все операции' }).click()
  const feed = page.getByRole('dialog', { name: 'Все операции' })
  const days = feed.locator('.transaction-day')
  const firstDay = days.first()
  const today = await page.evaluate(() => new Intl.DateTimeFormat('sv-SE').format(new Date()))
  await expect(firstDay.getByRole('heading').locator('time')).toHaveAttribute('datetime', today)
  await expect(firstDay.locator('.transaction-day-total')).toHaveText(/^−[\d\s]+(?:\.\d{2})?\s₽$/)
  const first = firstDay.locator('.feed-row').first()
  await expect(first.locator('time')).toHaveText(/^\d{2}:\d{2}$/)
  await expect(first.locator('.feed-flow')).toContainText('Этот месяц → Еда в городе')
  await expect(first.locator('.feed-amt')).toHaveText(/−1\s433/)
  expect(await viewportOverflow(page)).toBeLessThanOrEqual(0)

  // Dates are unique and ordered newest first.
  const dates = await days.locator('h3 time').evaluateAll((times) => times.map((time) => (time as HTMLTimeElement).dateTime))
  expect(dates).toEqual([...new Set(dates)].sort().reverse())
  await feed.getByRole('button', { name: 'Закрыть ленту' }).click()
  await expect(feed).toBeHidden()
})
