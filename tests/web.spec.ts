import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { demo } from '../src/demo'
import { weightLabel } from '../src/model'
const url = pathToFileURL(resolve('dist/index.html')).href
test('standalone dashboard and interaction', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  await expect(page.locator('.row')).toHaveCount(10)
  await page.locator('.row').nth(1).click()
  await expect(page.locator('.person-pick')).toContainText('小熊软糖')
  await page.getByText('近10局', { exact: true }).click()
  await expect(page.locator('.plot svg rect')).toHaveCount(21)
  await page.locator('.plot svg').hover()
  await expect(page.locator('.tooltip')).toContainText('开盘')
  await page.locator('.plot svg').click()
  const size = Number(
    (await page.locator('.details .muted .gold').innerText()).split('v')[0],
  )
  expect(size).toBeGreaterThan(0)
  await expect(page.locator('button.detail-row')).toHaveCount(2 * size)
  await page.locator('button.detail-row').first().click()
  await page.getByTitle('放大图表').click()
  await expect(page.locator('.chart.big')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.chart.big')).toHaveCount(0)
  await page.getByRole('button', { name: '海克斯大乱斗', exact: true }).click()
  await expect(page.locator('.summary')).toContainText('16 局')
  await page.getByText('玩家对比', { exact: true }).click()
  await expect(page.locator('polyline')).not.toHaveCount(0)
  await page.locator('.chips button').nth(4).click()
  await expect(page.locator('button.compare-row')).toHaveCount(4)
  await page.getByText('对局记录', { exact: true }).click()
  await expect(page.locator('.game-row')).toHaveCount(15)
  await page.getByText('加载更多').click()
  await expect(page.locator('.game-row')).toHaveCount(16)
  await page.locator('.game-row').first().click()
  await expect(page.locator('dialog')).toContainText('海克斯大乱斗')
  expect(errors).toEqual([])
})
test('switching size filters recomputes rankings and both lineups', async ({
  page,
}) => {
  const data = demo(49, true)
  await page.goto(url)
  for (const n of [5, 4, 3, 2, 1]) {
    const matches = data.filter((g) => g.blueSize === n)
    await page.getByLabel('按对局人数筛选').selectOption(String(n))
    await expect(page.locator('.summary')).toContainText(
      matches.length + ' 局对战',
    )
    await expect(page.locator('.row')).toHaveCount(
      new Set(matches.flatMap((g) => g.players.map((p) => p.name))).size,
    )
    await page.locator('.plot svg').hover()
    await expect(page.locator('.tooltip')).toContainText('×' + weightLabel(n))
    await page.locator('.plot svg').click()
    await expect(page.locator('.details .muted')).toContainText(
      n + 'v' + n + ' · 人数系数 ×' + weightLabel(n),
    )
    for (const team of await page.locator('.team').all()) {
      await expect(team.locator('button.detail-row')).toHaveCount(n)
    }
    await page.keyboard.press('Escape')
    await page.mouse.move(0, 0)
  }
  await page.getByTitle('身价和 K 线规则').click()
  await expect(page.locator('.weight-grid')).toContainText('3v3×0.77')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '召唤师峡谷', exact: true }).click()
  await expect(page.getByText('没有符合筛选条件的对局')).toBeVisible()
  await page.getByText('查看全部对局').click()
  await expect(page.locator('.summary')).toContainText('42 局对战')
})
test('real and sample ledgers are separate; import, dedup, confirm, export, delete', async ({
  page,
}) => {
  await page.goto(url)
  await page.getByText('同步战绩', { exact: true }).click()
  const [a, b] = demo()
  a.pending = true
  a.winner = 0
  for (const g of [a, b]) {
    g.id = 'test' + g.id
    g.source = 'live'
  }
  const json = {
    name: 'test.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([a, b])),
  }
  await page.locator('input[type=file]').setInputFiles(json)
  await expect(page.locator('.notice')).toContainText('更新 2 局')
  await page.locator('input[type=file]').setInputFiles(json)
  await expect(page.locator('.notice')).toContainText('更新 0 局')
  await page.locator('.pending').click()
  await page.getByText('蓝方胜', { exact: true }).click()
  await page.reload()
  await expect(page.locator('.summary')).toContainText('2 局')
  await page.getByText('同步战绩', { exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByText('导出我的战绩').click()
  expect((await download).suggestedFilename()).toMatch(/json$/)
  await page.getByTitle('关闭').click()
  await page.locator('.rec').first().click()
  await page.getByText('移除', { exact: true }).click()
  await page.getByText('确认从本机移除').click()
  await expect(page.locator('.summary')).toContainText('1 局')
})
test('responsive sizes', async ({ page }) => {
  await page.goto(url)
  for (const width of [320, 375, 430, 600, 768, 900, 935, 1024, 1250, 1440]) {
    await page.setViewportSize({ width, height: 825 })
    for (const title of ['身价看板', '玩家对比', '对局记录']) {
      await page.getByText(title, { exact: true }).first().click()
      await page.waitForTimeout(35)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, title + width).toEqual(0)
    }
  }
})

test('player breakdown reconciles with all ten price changes, including a strong loss', async ({
  page,
}) => {
  await page.goto(url)
  await page.locator('.rec').first().click()
  const rows = page.locator('button.detail-row')
  await expect(rows).toHaveCount(10)
  const movements = await rows.locator('b:last-child').allTextContents()
  await page.getByRole('button', { name: '身价拆分' }).click()
  const amounts = await rows.evaluateAll((rs) =>
    rs.map((row) =>
      Array.from(row.children)
        .slice(1)
        .map((el) => Number(el.firstChild?.textContent)),
    ),
  )
  expect(amounts.some(([team, , , , delta]) => team < 0 && delta > 0)).toBe(
    true,
  )
  for (const [i, [team, combat, extra, personal, delta]] of amounts.entries()) {
    expect(combat + extra).toBe(personal)
    expect(personal + team).toBe(delta)
    expect(delta).toBe(Number(movements[i]))
  }
  for (const width of [1440, 700, 375, 320]) {
    await page.setViewportSize({ width, height: 830 })
    for (const name of ['贡献数据', '战绩总览', '身价拆分']) {
      await page.getByRole('button', { name, exact: true }).click()
      await expect(rows).toHaveCount(10)
      expect(
        await page
          .locator('dialog')
          .evaluate((d) => d.scrollWidth - d.clientWidth),
      ).toBe(0)
      if (name === '贡献数据')
        await expect(page.locator('.raw-table')).toContainText('视野得分')
    }
  }
})

test('old backup is repriced and can be supplemented without duplicates', async ({
  page,
}) => {
  const g = demo(49, true)[0]
  const game = { ...g, id: 'supplement', source: 'sgp' }
  const old = {
    ...game,
    players: game.players.map((p) => ({ ...p, metrics: undefined })),
  }
  const load = async (value: unknown, count: number) => {
    await page.getByText('同步战绩', { exact: true }).click()
    await page.locator('input[type=file]').setInputFiles({
      name: 'old.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify([value])),
    })
    await expect(page.locator('.notice')).toContainText('更新 ' + count + ' 局')
    await page.getByTitle('关闭').click()
    await expect(page.locator('.summary')).toContainText('1 局对战')
  }
  await page.goto(url)
  await load(old, 1)
  await page.locator('.rec').first().click()
  await page.getByText('身价拆分', { exact: true }).click()
  await expect(page.locator('.calculation-note')).toContainText('只有 KDA')
  await expect(page.getByText('贡献数据', { exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await load(game, 1)
  await load(game, 0)
  await load(old, 0)
  await page.reload()
  await page.locator('.rec').first().click()
  await page.getByText('贡献数据', { exact: true }).click()
  await expect(page.locator('.raw-table')).toContainText('英雄伤害')
})
