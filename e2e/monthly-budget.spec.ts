import { expect, test } from '@playwright/test'

test('ascetic plan: multi-source dropdown, stable sorting, new account, idempotent confirm, subscriptions', async ({ page }) => {
  let distribution: object | null = null
  let commits = 0
  let lastRequest: Record<string, unknown> | null = null
  let lastHouseholdPatch: Record<string, unknown> | null = null
  let subs: {
    id: string
    household_id: string
    name: string
    amount_kopecks: number
    period: 'month' | 'year'
    active: boolean
    position: number
    created_at: string
  }[] = [
    {
      id: 'sub-1',
      household_id: 'household',
      name: 'VPS',
      amount_kopecks: 270000,
      period: 'month',
      active: true,
      position: 0,
      created_at: '2026-01-01T00:00:00Z',
    },
  ]

  await page.route('**/rest/v1/**', async (route) => {
    const req = route.request()
    const url = req.url()
    const method = req.method()
    const body = req.postDataJSON()
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'application/json' }
    let response: unknown = null

    if (url.includes('/rpc/distribute_multi_budget')) {
      if (!distribution) {
        commits += 1
        lastRequest = body
        distribution = {
          id: body.p_id,
          source_id: body.p_sources[0],
          source_ids: body.p_sources,
          month: body.p_date.slice(0, 8) + '01',
          available_kopecks: 150000,
        }
        // Server committed, response lost on the wire.
        await route.abort('failed')
        return
      }
      expect(body).toEqual(lastRequest)
      response = distribution
    } else if (url.includes('/rpc/entity_totals')) {
      response = [
        { entity_id: 'source1', total_kopecks: 0 },
        { entity_id: 'source2', total_kopecks: 0 },
        { entity_id: 'regularHigh', total_kopecks: 70000 },
        { entity_id: 'regularLow', total_kopecks: 81000 },
        { entity_id: 'cushionLow', total_kopecks: 20000 },
        { entity_id: 'cushionHigh', total_kopecks: 90000 },
      ]
    } else if (url.includes('/rpc/monthly_budget_state')) {
      response = {
        current_limits: {},
        next_limits: {},
        saved_at: null,
        distribution,
        last_allocations: { regularHigh: 70000, regularLow: 10000, cushionLow: 99900 },
      }
    } else if (url.includes('/households')) {
      lastHouseholdPatch = body
      response = {}
    } else if (url.includes('/entities') && method === 'POST') {
      response = {
        id: 'acc-new',
        ...body,
        archived: false,
        default_account_id: null,
        created_at: new Date().toISOString(),
      }
    } else if (url.includes('/subscriptions')) {
      if (method === 'POST') {
        const created = { id: 'sub-2', ...body, created_at: new Date().toISOString() }
        subs = [...subs, created]
        response = created
      } else if (method === 'PATCH') {
        const idMatch = url.match(/id=eq\.([^&]+)/)
        if (idMatch) {
          subs = subs.map((s) => (s.id === idMatch[1] ? { ...s, ...body } : s))
        }
        response = {}
      } else if (method === 'DELETE') {
        const idMatch = url.match(/id=eq\.([^&]+)/)
        if (idMatch) subs = subs.filter((s) => s.id !== idMatch[1])
        response = {}
      } else {
        response = subs
      }
    } else {
      response = []
    }

    await route.fulfill({ status: 200, headers, body: JSON.stringify(response) })
  })

  await page.goto('/e2e/monthly-harness.html')

  const openPlan = async () => {
    await page.getByRole('button', { name: 'Настройки', exact: true }).click()
    await expect(page.getByLabel('Источник для распределения')).toHaveCount(0)
    await page.getByRole('button', { name: /План на месяц/ }).click()
  }

  await openPlan()
  const dialog = page.getByRole('dialog', { name: 'План на месяц' })
  await expect(dialog).toBeVisible()

  // Pre-filled from last month; regular DESC by last month, cushions always last DESC by balance.
  await expect(dialog.locator('.plan-row-name')).toHaveText([
    'Следующий месяц',
    'Красота',
    'Второй счёт',
    'Вклад',
    'Подушка',
  ])
  await expect(dialog.getByLabel('Перевод на Следующий месяц')).toHaveValue('700')
  await expect(dialog.getByLabel('Перевод на Красота')).toHaveValue('100')
  await expect(dialog.getByLabel('Перевод на Подушка')).toHaveValue('999')

  // Over-allocation before adding second source disables confirm button.
  await expect(dialog.locator('.plan-summary strong')).toHaveText('−799\u00a0₽')
  await expect(dialog.getByRole('button', { name: 'Распределить', exact: true })).toBeDisabled()

  // Multi-select second source account; persists to households.distribution_source_ids.
  await dialog.getByRole('button', { name: 'Счета-источники' }).click()
  await dialog.getByRole('option', { name: /Второй счёт/ }).click()
  await page.keyboard.press('Escape')
  await expect.poll(() => lastHouseholdPatch).toEqual({ distribution_source_ids: ['source1', 'source2'] })
  await expect(dialog.locator('.plan-dropdown-sum')).toHaveText('1\u00a0500\u00a0₽')

  // Clear Подушка, restore with previous amount pill, then check sort stability while editing.
  await dialog.getByLabel('Сбросить Подушка').click()
  await expect(dialog.getByLabel('Перевод на Подушка')).toHaveValue('')
  await dialog.getByLabel('Перевод на Красота').fill('1200')
  await expect(dialog.locator('.plan-row-name')).toHaveText([
    'Следующий месяц',
    'Красота',
    'Вклад',
    'Подушка',
  ])
  await dialog.getByLabel('Как в прошлом для Красота').click()
  await expect(dialog.getByLabel('Перевод на Красота')).toHaveValue('100')

  // Add new account directly from Plan; Escape closes only the child sheet.
  await dialog.getByRole('button', { name: 'Новый счёт' }).click()
  const child = page.getByRole('dialog', { name: 'Новый счёт' })
  await expect(child).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(child).toBeHidden()
  await expect(dialog).toBeVisible()

  await dialog.getByRole('button', { name: 'Новый счёт' }).click()
  await page.getByRole('dialog', { name: 'Новый счёт' }).locator('input.input').first().fill('Отпуск')
  await page.getByRole('dialog', { name: 'Новый счёт' }).getByRole('button', { name: 'Добавить' }).click()
  await expect(dialog.locator('.plan-row-name').filter({ hasText: 'Отпуск' })).toBeVisible()

  // Bring remainder to 0 using + остаток on Отпуск, then test lost-response retry idempotency.
  await dialog.getByLabel('Добавить остаток на Отпуск').click()
  await expect(dialog.locator('.plan-summary strong')).toHaveText('0\u00a0₽')
  await dialog.getByRole('button', { name: 'Распределить', exact: true }).click()
  await expect(dialog.getByText('Не удалось подтвердить результат.', { exact: false })).toBeVisible()

  await dialog.getByRole('button', { name: 'Закрыть', exact: true }).click()
  await openPlan()
  await dialog.getByRole('button', { name: 'Повторить подтверждение' }).click()
  await expect(dialog).toBeHidden()
  expect(commits).toBe(1)

  // Subscriptions tab: add yearly item, toggle, delete.
  await openPlan()
  await dialog.getByRole('tab', { name: 'Подписки' }).click()
  await expect(dialog.locator('.sub-summary-total')).toHaveText('2\u00a0700\u00a0₽')
  await dialog.getByRole('button', { name: 'Добавить подписку' }).click()
  const subDialog = page.getByRole('dialog', { name: 'Новая подписка' })
  await subDialog.getByLabel('Название').fill('TG')
  await subDialog.getByLabel('Сумма, ₽').fill('1990')
  await subDialog.getByRole('radio', { name: 'Раз в год' }).click()
  await expect(subDialog.locator('.sub-preview')).toHaveText('165.83\u00a0₽ / мес')
  await subDialog.getByRole('button', { name: 'Добавить' }).click()
  await expect(dialog.locator('.sub-summary-total')).toHaveText('2\u00a0865.83\u00a0₽')

  await dialog.getByRole('switch', { name: 'VPS' }).click()
  await expect(dialog.locator('.sub-summary-total')).toHaveText('165.83\u00a0₽')

  // No horizontal overflow on mobile and desktop.
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 1280, height: 900 })
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
})
