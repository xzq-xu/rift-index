import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

test('only desktop builds offer updates, and reuse the current tab on restart', async ({
  page,
}) => {
  const file = resolve('dist/index.html')
  await page.goto(pathToFileURL(file).href)
  const build = (await page.locator('footer').innerText()).match(
    /v\d+\.\d+\.\d+(?:-[a-z]+\.\d+)?/,
  )?.[0]
  await expect(page.locator('.update-settings')).toHaveCount(0)
  const state = {
    current: build || 'dev',
    phase: 'current',
    auto: true,
    message: '已是最新正式版',
    progress: 0,
  }
  const calls: string[] = []
  let visits = 0
  let editing = false
  const home = 'http://127.0.0.1:17857'
  await page.route(home + '/**', async (route) => {
    const r = route.request()
    const url = new URL(r.url())
    if (url.pathname === '/') {
      visits++
      state.current = build || 'dev'
      return route.fulfill({ path: file })
    }
    if (url.pathname === '/api/state') {
      editing = url.searchParams.get('editing') === '1'
      return route.fulfill({
        json: {
          games: [],
          version: 1,
          history: '已完成近期同步',
          account: '',
          error: '',
          busy: false,
          live: '等待对局',
          update: state,
        },
      })
    }
    if (url.pathname === '/api/update') {
      const body = r.postDataJSON()
      expect(Object.keys(body)).toEqual(['action'])
      expect(r.headers()['x-rift']).toBe('1')
      calls.push(body.action)
      if (body.action === 'check') {
        state.phase = 'downloading'
        state.progress = 63
        state.message = '正在下载并验证 v1.0.0'
      } else {
        state.auto = body.action === 'enable'
      }
      return route.fulfill({ json: state })
    }
    return route.abort()
  })
  await page.setViewportSize({ width: 375, height: 735 })
  await page.goto(home)
  await page.getByText('更新设置').click()
  const toggle = page.getByLabel('自动更新', { exact: true })
  await expect(toggle).toBeInViewport()
  await expect(toggle).toBeChecked()
  await toggle.click()
  await expect.poll(() => calls.length).toBe(1)
  await expect(toggle).not.toBeChecked()
  await toggle.click()
  await expect(toggle).toBeChecked()
  await page.getByText('检查并更新').click()
  await expect(page.locator('.update-info')).toContainText('63%')
  expect(calls).toEqual(['disable', 'enable', 'check'])
  expect(editing).toBeTruthy()
  expect(
    await page.locator('dialog').evaluate((d) => d.scrollWidth - d.clientWidth),
  ).toEqual(0)
  await expect(page.getByText('检查并更新')).toBeDisabled()
  state.phase = 'waiting'
  state.message = '关闭弹窗后将自动重启'
  await expect(page.locator('.update-info')).toContainText('自动重启', {
    timeout: 7000,
  })
  await page.keyboard.press('Escape')
  await expect(page.locator('.update-banner')).toBeVisible()
  if (build) {
    state.current = 'v100.0.0'
    await expect.poll(() => visits, { timeout: 8000 }).toBe(2)
  }
})
