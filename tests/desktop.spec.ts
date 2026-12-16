import { test, expect } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { demo } from '../src/demo'
test('test server, portfolio and portable snapshot', async ({
  page,
  request,
}) => {
  test.skip(
    process.env.RIFT_ISOLATED_TEST !== '1',
    'Use only against a disposable, isolated test ledger',
  )
  const home = 'http://127.0.0.1:17857'
  const state = async () =>
    (
      await request.get(home + '/api/state', { headers: { 'X-Rift': '1' } })
    ).json()
  expect((await state()).games).toEqual([])
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  const all = demo(49, true)
    .slice(-8)
    .map((g, i) => ({
      ...g,
      source: 'live',
      id: 'local-test-' + i,
      pending: i === 0,
    }))
  for (const g of all) {
    g.players.find((p) => p.name === '风起时')!.name = '风起时#10101'
    const chen = g.players.find((p) => p.name === '老陈')
    if (chen) chen.name = '</script>陈'
  }
  await page.goto(home)
  await page.getByText('同步战绩', { exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'matches.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(all)),
  })
  await expect(page.locator('.notice')).toContainText('更新 8 局')
  await page.reload()
  await expect(page.locator('.rank-list .row')).toHaveCount(10)
  await expect(page.getByText('1 局待确认')).toBeVisible()
  await page.getByText('同步战绩', { exact: true }).click()
  await page.getByText('查询最近战绩').click()
  await expect(page.getByRole('status')).toContainText('Windows 游戏电脑')
  const download = page.waitForEvent('download')
  await page.getByText('生成离线分享页', { exact: false }).click()
  const file = test.info().outputPath('snapshot.html')
  await (await download).saveAs(file)
  await page.goto(pathToFileURL(file).href)
  await expect(page.getByText('战绩快照')).toBeVisible()
  await expect(page.locator('.summary')).toContainText('7 局对战')
  await expect(page.locator('.rank-list .row')).toHaveCount(10)
  await page.getByLabel('按对局人数筛选').selectOption('3')
  await expect(page.locator('.summary')).toContainText('1 局对战')
  await expect(page.locator('.rank-list .row')).toHaveCount(6)
  await page.locator('.plot svg').click()
  await expect(page.locator('button.detail-row')).toHaveCount(6)
  await expect(page.locator('.details .muted')).toContainText(
    '3v3 · 人数系数 ×0.77',
  )
  await expect(page.getByText('移除', { exact: true })).toHaveCount(0)
  expect(errors).toEqual([])
})
