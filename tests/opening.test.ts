import { test } from 'node:test'
import assert from 'node:assert/strict'
import { demo } from '../src/demo.ts'
import { asOpening, forecast, versus } from '../src/opening.ts'
import type { Game } from '../src/model.ts'

test('forecasts exclude in-progress, pending, other modes and all future information', () => {
  const list = demo(49, true)
  const latest = list.at(-1)!
  const start = asOpening(latest)
  const original = forecast(start, list)
  const confirmed = list.filter(
    (g) => g.time < latest.time && g.mode === latest.mode,
  )
  const bad = [
    { ...latest, winner: 1 },
    { ...latest, time: latest.time + 8000000, id: 'future' },
    { ...latest, time: latest.time - 300, id: 'overlap' },
    { ...confirmed[0], pending: true, id: 'pending' },
  ]
  assert.deepEqual(forecast(start, confirmed.concat(bad)), original)
  assert.equal(original.samples, confirmed.length)
  assert.equal(original.blueChance + original.redChance, 100)
  assert.equal(original.weight, 1)
  assert.equal(original.pairs.length, 5)
  assert.deepEqual(
    original.pairs.map((p) => p.lane),
    ['上路', '打野', '中路', '下路', '辅助'],
  )
  const live = { ...start, id: 'live-game-7654321' }
  assert.equal(
    forecast(live, [{ ...confirmed[0], id: 'HN1-7654321' }]).samples,
    0,
  )
})

function game(i: number): Game {
  return {
    mode: 'rift',
    id: String(i),
    time: 1797382000000 + i * 3600000,
    winner: 1,
    blueSize: 2,
    duration: 1200,
    source: 'lcu',
    players: ['one#1', 'two#2', 'three#3', 'four#4'].map((name) => ({
      name,
      hero: 'Ahri',
      k: 3,
      d: 3,
      a: 2,
    })),
  }
}
test('use independent matches for head-to-head, champion and sample shrinkage', () => {
  const opening = asOpening(game(9))
  const single = forecast(opening, [game(1)])
  assert.equal(single.weight, 0.2)
  assert.equal(single.blueChance, 50)
  const past = Array.from({ length: 6 }, (_, i) => game(i))
  const full = forecast(opening, past)
  assert.ok(full.blueChance > 50)
  assert.equal(full.blue[0].heroWins, 6)
  assert.deepEqual(full.blue[0].recent, [true, true, true, true, true])
  assert.deepEqual(versus(full.blue[0], full.blue[1]), {
    wins: 0,
    losses: 0,
    total: 0,
  })
  assert.deepEqual(versus(full.blue[0], full.red[1]), {
    wins: 6,
    losses: 0,
    total: 6,
  })
  opening.players[0].name = 'one'
  opening.players[1].name = 'two#wrong'
  const partial = forecast(opening, past)
  assert.equal(partial.blue[0].played, 6)
  assert.equal(partial.blue[1].played, 0)
  const conflict = game(7)
  conflict.players[0].name = 'one#5'
  const neutral = forecast(opening, [...past, conflict])
  assert.equal(neutral.covered, 2)
  assert.equal(neutral.weight, 0)
  assert.equal(neutral.blueChance, 50)
})

test('duplicates and missing roles use a one-to-one comparison and never guess a lane', () => {
  const start = asOpening(game(9))
  const pos = ['TOP', 'JUNGLE', 'JUNGLE', 'TOP']
  start.players.forEach((p, i) => {
    p.position = pos[i]
  })
  const result = forecast(start, [])
  assert.equal(result.pairs[0].red.name, 'four#4')
  start.players[0].position = 'JUNGLE'
  const fallback = forecast(start, [])
  assert.ok(fallback.pairs.every((p) => !p.lane))
  assert.equal(new Set(fallback.pairs.map((p) => p.red.name)).size, 2)
  start.mode = 'hex'
  start.players[0].position = 'TOP'
  assert.ok(forecast(start, []).pairs.every((p) => !p.lane))
})
