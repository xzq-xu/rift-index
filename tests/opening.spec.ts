import { test, expect } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { demo } from '../src/demo'
import { asOpening, type Opening } from '../src/opening'

test('replay, swap, reset, reveal and responsive layouts', async ({ page }) => {
  await page.goto(pathToFileURL(resolve('dist/index.html')).href)
  await page.locator('nav').getByText('开局前瞻').click()
  await expect(page.locator('.duel')).toHaveCount(5)
  await expect(page.locator('.duel-center').first()).toContainText('上路')
  await expect(page.locator('.revealed')).toHaveCount(0)
  const chance = await page.locator('.odds strong').allTextContents()
  const opponents = page.locator('.swap-opponent b')
  const before = await opponents.allTextContents()
  await page.locator('.swap-opponent select').first().selectOption('2')
  const after = await opponents.allTextContents()
  expect(after[0]).toBe(before[2])
  expect(after[2]).toBe(before[0])
  expect(await page.locator('.odds strong').allTextContents()).toEqual(chance)
  await page.getByText('重置对位').click()
  expect(await opponents.allTextContents()).toEqual(before)
  await page.getByText('揭晓赛果').click()
  await expect(page.locator('.revealed')).toContainText('胜利')
  await page.getByLabel('选择回看的对局').selectOption('demo-9')
  await expect(page.locator('.duel')).toHaveCount(1)
  await expect(page.locator('.pair-hint')).toContainText('无固定分路')
  await expect(page.locator('.revealed')).toHaveCount(0)
  await page.getByLabel('选择回看的对局').selectOption('demo-0')
  await expect(page.locator('.odds-meta')).toContainText('样本不足')
  expect(await page.locator('.odds strong').allTextContents()).toEqual([
    '50%',
    '50%',
  ])
  for (const width of [320, 375, 585, 760, 923, 1024, 1150, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBe(0)
    expect(
      await page
        .locator('.match-board')
        .evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBe(0)
  }
})

test('one navigation per confirmed live match, even with unchanged history version', async ({
  page,
  context,
}) => {
  const home = 'http://127.0.0.1:17857'
  const list = demo(49, true)
  const example = asOpening(list.at(-1)!)
  let lineup: Opening | undefined
  let polls = 0
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: home,
  })
  await page.route(home + '/**', (route) => {
    const req = new URL(route.request().url())
    if (req.pathname === '/')
      return route.fulfill({ path: resolve('dist/index.html') })
    if (req.pathname === '/api/state') {
      polls++
      return route.fulfill({
        json: {
          version: 123,
          live: lineup ? '采集中' : '等待对局',
          opening: lineup,
          history: '已同步',
          busy: false,
          error: '',
          account: 'test',
          games: req.searchParams.get('version') === '123' ? undefined : [],
        },
      })
    }
    return route.abort()
  })
  await page.goto(home)
  await expect(page.locator('.row')).toHaveCount(10)
  await expect.poll(() => polls).toBeGreaterThanOrEqual(1)
  lineup = { ...example, id: 'live-game-102' }
  await expect(page.locator('.live-label')).toBeVisible({ timeout: 9000 })
  await expect(page.locator('.odds-meta')).toContainText('0/10')
  await expect(page.getByText('揭晓赛果')).toHaveCount(0)
  await expect(page.getByLabel('选择回看的对局')).toHaveCount(0)
  await page.getByText('复制前瞻').click()
  await expect(page.getByText('已复制')).toBeVisible()
  const copy = await page.evaluate(() => navigator.clipboard.readText())
  expect(copy).toContain('50%')
  expect(copy).not.toContain('演示')
  const firstPlayer = page.getByLabel(
    '调整 ' + example.players[0].name + ' 的对位',
  )
  await firstPlayer.selectOption('2')
  // Delayed lane information reorders the rows but not manual selections.
  lineup = {
    ...lineup,
    players: example.players.map((p, i) => ({
      ...p,
      position: i === 0 ? 'JUNGLE' : i === 1 ? 'TOP' : p.position,
    })),
  }
  await expect(page.locator('.duel').first()).toContainText(
    example.players[1].name,
    { timeout: 7000 },
  )
  await expect(firstPlayer.locator('option:checked')).toContainText(
    example.players[7].name,
  )
  await page.locator('nav').getByText('身价看板').click()
  const last = polls
  await expect.poll(() => polls, { timeout: 6000 }).toBeGreaterThan(last)
  await expect(page.locator('.preview')).toHaveCount(0)
  lineup = { ...example, id: 'live-game-103' }
  await expect(page.locator('.live-label')).toBeVisible({ timeout: 9000 })
  await page.getByLabel('开局自动切换').uncheck()
  await page.reload()
  await expect(page.locator('nav .on-air')).toBeVisible()
  await expect(page.locator('.preview')).toHaveCount(0)
  await page.locator('nav').getByText('开局前瞻').click()
  await expect(page.getByLabel('开局自动切换')).not.toBeChecked()
  lineup = undefined
  await expect(page.locator('.live-label')).toHaveCount(0, { timeout: 8000 })
  await expect(page.getByText('等待下一场内战')).toBeVisible()
})
