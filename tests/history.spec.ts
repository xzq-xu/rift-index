import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { demo } from '../src/demo'
import type { Game } from '../src/model'

test('review multi-page results and import only the filtered selection', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const sample = demo(49, true)
    .slice(-25)
    .map((g, i) => ({ ...g, id: 'HN1-' + (100000 + i), source: 'sgp' }))
  const saved: Game[] = []
  const requests: unknown[] = []
  await page.route('http://127.0.0.1:17857/**', async (route) => {
    const req = route.request()
    switch (new URL(req.url()).pathname) {
      case '/':
        return route.fulfill({ path: resolve('dist/index.html') })
      case '/api/state':
        return route.fulfill({
          json: {
            games: saved,
            version: 1 + saved.length,
            live: '等待对局',
            account: '测试玩家',
            history: '已完成近期同步',
            busy: false,
            error: '',
          },
        })
      case '/api/backfill': {
        requests.push(req.postDataJSON())
        const progress = { message: '正在查询', total: 100, read: 20 }
        const finish = {
          message: '已查完所选场次',
          read: 100,
          total: 100,
          known: 10,
          skipped: 65,
          repeated: 0,
          done: true,
          games: sample,
          account: '测试玩家',
          from: sample[0].time,
        }
        return route.fulfill({
          contentType: 'application/x-ndjson',
          body: [progress, finish]
            .map((x) => JSON.stringify(x) + '\n')
            .join(''),
        })
      }
      case '/api/import': {
        saved.push(...req.postDataJSON().games)
        return route.fulfill({ json: { count: saved.length } })
      }
      default:
        return route.abort()
    }
  })
  await page.goto('http://127.0.0.1:17857/')
  await page.getByText('同步战绩', { exact: true }).click()
  await page.getByRole('button', { name: '批量回溯' }).click()
  await page.getByText('开始查询').click()
  await expect(page.getByText('待导入 25 局')).toBeVisible()
  expect(saved).toHaveLength(0)
  await page.getByLabel('筛选游戏模式').selectOption('hex')
  await page.getByLabel('按参赛玩家筛选').fill('风起时')
  await page.getByLabel('筛选对局人数').selectOption('3')
  await expect(page.locator('.batch-list label')).toHaveCount(1)
  await expect(page.locator('.batch-list')).toContainText('3v3 · ×0.77')
  await page.getByLabel('筛选对局人数').selectOption('4')
  await expect(page.locator('.batch-list label')).toHaveCount(2)
  await expect(page.locator('.batch-list')).toContainText('4v4 · ×0.89')
  await page.getByLabel('筛选对局人数').selectOption('0')
  await page.locator('.batch-list input').first().uncheck()
  const count = sample.filter((s) => s.mode === 'hex').length - 1
  await page.screenshot({ path: test.info().outputPath('batch-desktop.png') })
  await page.setViewportSize({ width: 375, height: 812 })
  expect(
    await page.locator('dialog').evaluate((d) => d.scrollWidth - d.clientWidth),
  ).toBe(0)
  await page.getByText('导入所选 ' + count + ' 局').click()
  await expect(page.getByText('已更新 ' + count + ' 局内战')).toBeVisible()
  await page.getByText('查看身价走势').click()
  expect(saved).toHaveLength(count)
  expect(saved.every((g) => g.mode === 'hex' && g.source === 'sgp')).toBe(true)
  expect(saved.some((g) => g.blueSize === 3)).toBe(true)
  await page.getByText('同步战绩', { exact: true }).click()
  await page.getByRole('button', { name: '批量回溯' }).click()
  await page.getByText('按 ID', { exact: true }).click()
  await page.getByLabel('批量对局 ID').fill('12345,ABC')
  await page.getByText('开始查询').click()
  await expect(page.getByRole('alert')).toContainText('数字对局 ID')
  await page.getByLabel('批量对局 ID').fill('12345，67890\n11223')
  await page.getByText('开始查询').click()
  await expect(page.getByText('待导入 25 局')).toBeVisible()
  expect(requests).toEqual([
    { limit: 100 },
    { ids: ['12345', '67890', '11223'] },
  ])
  expect(errors).toEqual([])
})
