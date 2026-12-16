import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  rank,
  personal,
  validate,
  weight,
  sizeOf,
  sizesOf,
  readBackup,
  roster,
  comparableMetrics,
  contributions,
  type Game,
  type Metric,
} from '../src/model.ts'
import { demo } from '../src/demo.ts'
test('chronology, OHLC, range, and isolated mode rankings', () => {
  const data = demo()
  assert.ok(validate(data))
  for (const mode of ['all', 'rift', 'hex'] as const) {
    const ranked = rank(data.slice().reverse(), mode)
    assert.equal(ranked.length, 10)
    for (const player of ranked) {
      assert.equal(player.history[0].open, 1000)
      assert.equal(
        player.history.length,
        mode === 'all'
          ? data.length
          : data.filter((g) => g.mode === mode).length,
      )
      player.history.forEach((b, i) => {
        if (i > 0) assert.equal(b.open, player.history[i - 1].close)
        assert.equal(b.close, b.open + b.perf + b.team)
        assert.ok(
          b.high >= Math.max(b.open, b.close) &&
            b.low <= Math.min(b.open, b.close),
        )
        assert.equal(b.ma5 !== undefined, i >= 4)
        assert.equal(b.ma10 !== undefined, i >= 9)
        assert.ok(b.potential <= 100 && b.potential >= 0)
      })
    }
  }
})
test('no invented wicks from history, missing results excluded', () => {
  const [a, b] = demo()
  a.pending = true
  b.frames = undefined
  for (const p of rank([a, b])) {
    assert.equal(p.history.length, 1)
    const h = p.history[0]
    assert.equal(h.high - h.low, Math.abs(h.close - h.open))
  }
})
test('assists and kills get equal credit; no NaN on zeros', () => {
  const f = Array.from({ length: 10 }, () => [0, 0, 0])
  assert.equal(personal(f, 1), 0)
  f[1] = [0, 1, 18]
  f[2] = [18, 1, 0]
  assert.equal(personal(f, 1), personal(f, 2))
})
test('invalid input rejected', () => {
  const [a, b, c] = demo()
  a.players[0].name = a.players[2].name
  b.players[0].d = -2
  c.frames = [[[1, 0, 0]]]
  for (const x of [[], [a], [b], [c], null, {}])
    assert.equal(validate(x), false)
})
test('equal teams scale gains and losses symmetrically around 65', () => {
  const [game] = demo()
  for (const [n, factor, move, points] of [
    [1, 0.45, 6, 4],
    [2, 0.63, 8, 5],
    [3, 0.77, 10, 6],
    [4, 0.89, 12, 7],
    [5, 1, 13, 8],
  ]) {
    const match = {
      ...game,
      winner: 1,
      blueSize: n,
      frames: undefined,
      players: game.players
        .slice(0, 2 * n)
        .map((p) => ({ ...p, k: 0, d: 0, a: 0 })),
    }
    assert.equal(weight(n), factor)
    assert.equal(validate([match]), true)
    const p = rank([match])
    assert.equal(p.length, n * 2)
    for (const [i, s] of p.entries()) {
      const sign = i < n ? 1 : -1
      assert.equal(s.value, 1000 + move * sign)
      assert.equal(s.history[0].score, 65 + points * sign)
      assert.equal(s.history[0].perf, 0)
      assert.equal(s.potential, Math.round(65 + (points * sign) / 5))
    }
  }
  const f = [
    [6, 1, 0],
    [1, 6, 0],
  ]
  assert.ok(personal(f, 0) > 0 && personal(f, 1) < 0)
  assert.equal(rank(demo())[0].value, 1245)
})
test('a mixed ledger scores only appearances, with in-game estimates on the same scale', () => {
  const games = demo(49, true)
  assert.ok(validate(games))
  assert.deepEqual(sizesOf(games), [5, 4, 3, 2, 1])
  for (const p of rank(games)) {
    assert.equal(
      p.history.length,
      games.filter((g) => g.players.some((s) => s.name === p.name)).length,
    )
    for (const [i, b] of p.history.entries()) {
      const n = sizeOf(b.game)
      const side = roster(b.game, 1).includes(b.p) ? 1 : 2
      assert.equal(b.open, i ? p.history[i - 1].close : 1000)
      assert.equal(b.close - b.open, b.team + b.perf)
      assert.equal(b.perf, b.combat + b.extra)
      assert.equal(b.win, b.game.winner === side)
      assert.ok(b.high - b.open <= Math.round(56 * weight(n)))
      assert.ok(b.open - b.low <= Math.round(56 * weight(n)))
    }
  }
  const solo = games.find((g) => g.blueSize === 1)!
  const [top, bottom] = rank([
    {
      ...solo,
      winner: 1,
      players: solo.players.map((p) => ({
        ...p,
        metrics: undefined,
        k: 0,
        d: 0,
        a: 0,
      })),
      frames: [
        [
          [100, 0, 0],
          [0, 100, 0],
        ],
      ],
    },
  ])
  assert.equal(top.history[0].high, 1018)
  assert.equal(bottom.history[0].low, 982)
})
test('only legacy 5v5 backups can omit blueSize, ARAM is excluded', () => {
  const [old] = demo()
  delete old.blueSize
  const aram = { ...old, mode: 'aram' }
  assert.equal(validate([old]), true)
  assert.equal(validate([aram]), false)
  assert.deepEqual(readBackup([aram, old]), { games: [old], legacy: [aram] })
  const small = demo(49, true).find((g) => g.blueSize === 3)!
  assert.equal(validate([small]), true)
  for (const blueSize of [0, 2, 4, undefined, 1.5]) {
    const bad = { ...small, blueSize }
    assert.equal(validate([bad]), false)
    assert.deepEqual(rank([bad]), [])
  }
  assert.equal(validate([{ ...small, frames: old.frames }]), false)
})

function even(): Game {
  const [g] = demo()
  return {
    ...g,
    mode: 'rift',
    winner: 2,
    frames: undefined,
    players: g.players.map((p) => ({ ...p, k: 2, d: 3, a: 5 })),
  }
}
function firstBar(g: Game, i: number) {
  return rank([g]).find((s) => s.name === g.players[i].name)!.history[0]
}

test('loss can earn value and a poor performance can lose value on a win', () => {
  const g = even()
  g.players[0].a = 8
  g.players[0].d = 1
  g.players[5].a = 0
  g.players[5].d = 6
  const good = firstBar(g, 0),
    poor = firstBar(g, 5)
  assert.deepEqual(
    [good.team, good.perf, good.score, good.close],
    [-13, 14, 71, 1001],
  )
  assert.ok(poor.win && poor.close < 1000 && poor.score < 65)
  g.winner = 1
  const flipped = firstBar(g, 0)
  assert.equal(flipped.perf, good.perf)
  assert.equal(flipped.score - good.score, 16)
  assert.equal(flipped.close - good.close, 26)
})

test('each complete stat can contribute, and correlated stats are not stacked', () => {
  const g = even()
  for (const field of [
    'damage',
    'control',
    'mitigation',
    'vision',
    'objectives',
    'healing',
    'shielding',
  ] as Metric[]) {
    for (const [i, p] of g.players.entries())
      p.metrics = { [field]: i === 1 ? 50000 : 0 }
    assert.deepEqual(comparableMetrics(g), [field])
    const b = firstBar(g, 1)
    assert.equal(b.specialty, field)
    assert.equal(b.extra, 5)
    assert.equal(b.score, 62)
    assert.equal(b.close, 992)
    for (const [i, p] of g.players.entries())
      p.metrics!.damage = i === 1 ? 50000 : 0
    assert.equal(firstBar(g, 1).extra, 5)
    assert.equal(firstBar(g, 8).extra, 0)
  }
})

test('ignore missing fields for all participants, all-zero fields, and vision on Hextech', () => {
  const g = even()
  for (const [i, p] of g.players.entries())
    p.metrics = { control: 0, vision: !i ? 100 : 0, damage: !i ? 40000 : 0 }
  delete g.players[9].metrics!.damage
  assert.deepEqual(comparableMetrics(g), ['vision'])
  g.mode = 'hex'
  assert.deepEqual(comparableMetrics(g), [])
  assert.ok(contributions(g).every((s) => s.adjustment === 0))
  assert.equal(firstBar(g, 0).score, 57)
  assert.equal(validate([g]), true)
  for (const metrics of [
    { damage: -1 },
    { damage: 1.5 },
    { unknown: 2 },
    { damage: null },
    'bad',
    [],
  ]) {
    assert.equal(
      validate([
        {
          ...g,
          players: [{ ...g.players[0], metrics }, ...g.players.slice(1)],
        },
      ]),
      false,
    )
  }
})

test('an individual standout is capped and cannot leak final statistics into historical wicks', () => {
  const g = even()
  g.players[0].a = 100
  const noData = firstBar(g, 0)
  g.players.forEach((p, i) => {
    p.metrics = { healing: i === 0 ? 50000 : 0 }
  })
  const b = firstBar(g, 0)
  assert.equal(b.perf, 30)
  assert.equal(b.extra, 0)
  assert.equal(b.close, noData.close)
  assert.equal(b.high - b.low, Math.abs(b.close - b.open))
  assert.deepEqual([b.low, b.high], [noData.low, noData.high])
})
