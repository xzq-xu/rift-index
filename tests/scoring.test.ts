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
    [1, 0.45, 7, 5],
    [2, 0.63, 10, 6],
    [3, 0.77, 12, 8],
    [4, 0.89, 14, 9],
    [5, 1, 16, 10],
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
  assert.equal(rank(demo())[0].value, 1256)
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
      assert.equal(b.win, b.game.winner === side)
      assert.ok(b.high - b.open <= Math.round(62 * weight(n)))
      assert.ok(b.open - b.low <= Math.round(62 * weight(n)))
    }
  }
  const solo = games.find((g) => g.blueSize === 1)!
  const [top, bottom] = rank([
    {
      ...solo,
      winner: 1,
      players: solo.players.map((p) => ({ ...p, k: 0, d: 0, a: 0 })),
      frames: [
        [
          [100, 0, 0],
          [0, 100, 0],
        ],
      ],
    },
  ])
  assert.equal(top.history[0].high, 1020)
  assert.equal(bottom.history[0].low, 980)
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
