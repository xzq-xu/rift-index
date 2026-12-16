export const modes = {
  all: '全部模式',
  rift: '召唤师峡谷',
  hex: '海克斯大乱斗',
}
export type Mode = keyof typeof modes
export type Player = {
  name: string
  hero: string
  k: number
  d: number
  a: number
}
export type Game = {
  id: string
  time: number
  duration: number
  mode: Exclude<Mode, 'all'>
  winner: number
  blueSize?: number
  players: Player[]
  frames?: number[][][]
  source: string
  pending?: boolean
}
export type Bar = {
  game: Game
  p: Player
  win: boolean
  open: number
  close: number
  high: number
  low: number
  score: number
  perf: number
  team: number
  kp: number
  ma5?: number
  ma10?: number
  potential: number
}
export type Profile = {
  name: string
  avatar: string
  value: number
  history: Bar[]
  delta: number
  rate: number
  kda: number
  potential: number
}
// Blue players precede red players. Only original 5v5 files lack blueSize.
export function sizeOf(g: Game) {
  return g.blueSize ?? 5
}
export function eligible(g: Game) {
  const n = sizeOf(g)
  return (
    (g.mode === 'hex' || g.mode === 'rift') &&
    Number.isInteger(n) &&
    n > 0 &&
    g.players.length === 2 * n
  )
}
export const formatSize = (n: number) => n + 'v' + n
export const sizeLabel = (g: Game) => formatSize(sizeOf(g))
export function roster(g: Game, side: 1 | 2) {
  const size = sizeOf(g)
  return g.players.slice((side - 1) * size, side * size)
}
export const weight = (n: number) =>
  Math.min(1, Math.round(Math.sqrt(n / 5) * 100) / 100)
export const weightLabel = (n: number) => weight(n).toFixed(2)
export function sizesOf(games: Game[]) {
  return [...new Set(games.map(sizeOf))].sort((a, b) => b - a)
}
// Round symmetrically so reducing an equal gain/loss by the same weight
// preserves the sign and magnitude on both sides.
const scaled = (value: number, factor: number) =>
  Math.sign(value) * Math.round(Math.abs(value) * factor)
export const fmt = (n: number) => n.toLocaleString('en-US')
export const sign = (n: number) => (n > 0 ? '+' + n : String(n))
export const tone = (n: number) => (n > 0 ? 'rise' : n < 0 ? 'fall' : 'flat')
export const pad = (n: number) => String(n).padStart(2, '0')
export const date = (t: number, full = false) => {
  const d = new Date(t)
  return (
    pad(d.getMonth() + 1) +
    '/' +
    pad(d.getDate()) +
    (full ? ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : '')
  )
}
export const clock = (s: number) => pad(Math.floor(s / 60)) + ':' + pad(s % 60)
export const nick = (s: string) => s.split('#')[0]
export const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length
const cap = (v: number, limit: number) => Math.max(-limit, Math.min(limit, v))

// Within-team differences keep high-kill and low-kill games comparable.
// Assists get full participation credit. The +3 stabilizes early-game ratios.
export function personal(frame: number[][], i: number) {
  const n = frame.length / 2
  const side = i < n ? 0 : n
  // A solo player's own team mean would always yield zero performance.
  const team = n === 1 ? frame : frame.slice(side, side + n)
  const [k, d, a] = frame[i]
  const involved = mean(team.map(([k, , a]) => k + a))
  const deaths = mean(team.map(([, d]) => d))
  return Math.round(
    cap(
      (32 * (k + a - involved)) / (involved + 3) +
        (22 * (deaths - d)) / (deaths + 3),
      30,
    ),
  )
}
export function rank(games: Game[], mode: Mode = 'all') {
  const map = new Map<string, Profile>()
  const picks = new Map<string, Map<string, number>>()
  for (const game of games
    .filter(
      (g) => eligible(g) && !g.pending && (mode === 'all' || g.mode === mode),
    )
    .sort((a, b) => a.time - b.time)) {
    const n = sizeOf(game),
      factor = weight(n)
    const players = game.players.map(({ name }) => {
      if (!map.has(name)) {
        map.set(name, {
          name,
          avatar: '',
          value: 1000,
          history: [],
          rate: 0,
          kda: 0,
          potential: 0,
          delta: 0,
        })
        picks.set(name, new Map())
      }
      return map.get(name)!
    })
    const expected =
      1 /
      (1 +
        10 **
          ((mean(players.slice(n).map((x) => x.value)) -
            mean(players.slice(0, n).map((x) => x.value))) /
            400))
    const blue = Math.round(32 * ((game.winner === 1 ? 1 : 0) - expected))
    const frame = game.players.map((p) => [p.k, p.d, p.a])
    const estimates = (game.frames || []).map((f) => {
      const killDiff = f
        .slice(0, n)
        .reduce((s, [k], i) => s + k - f[n + i][0], 0)
      return {
        f,
        lead: Math.round(
          14 * Math.tanh(killDiff / (game.mode === 'rift' ? 7 : 14)),
        ),
      }
    })
    players.forEach((s, i) => {
      const p = game.players[i],
        open = s.value,
        win = game.winner === (i < n ? 1 : 2)
      const baseTeam = i < n ? blue : -blue
      const basePerf = personal(frame, i)
      const delta = scaled(baseTeam + basePerf, factor)
      const team = scaled(baseTeam, factor),
        perf = delta - team
      const close = Math.max(1, open + delta)
      const rawScore = Math.max(
        0,
        Math.min(100, 65 + basePerf + (win ? 10 : -10)),
      )
      const score = 65 + scaled(rawScore - 65, factor)
      const partials = estimates.map(
        ({ f, lead }) =>
          open + scaled(personal(f, i) + (i < n ? lead : -lead), factor),
      )
      const high = Math.max(open, close, ...partials),
        low = Math.max(1, Math.min(open, close, ...partials))
      const teamK = roster(game, i < n ? 1 : 2).reduce((a, x) => a + x.k, 0)
      const kp = teamK ? Math.round((100 * (p.k + p.a)) / teamK) : 0
      const avg = (n: number) =>
        s.history.length >= n - 1
          ? mean([...s.history.slice(1 - n).map((x) => x.close), close])
          : undefined
      const scores = [...s.history.slice(-19).map((x) => x.score), score].sort(
        (a, b) => b - a,
      )
      const top = scores.slice(0, Math.ceil(scores.length / 4))
      const potential = Math.round(
        65 + (mean(top) - 65) * Math.min(1, scores.length / 5),
      )
      s.history.push({
        game,
        p,
        win,
        open,
        close,
        high,
        low,
        score,
        perf,
        team,
        kp,
        ma5: avg(5),
        ma10: avg(10),
        potential,
      })
      s.value = close
      s.delta = close - open
      s.potential = potential
      const counts = picks.get(s.name)!
      counts.set(p.hero, (counts.get(p.hero) || 0) + 1)
      if (counts.get(p.hero)! >= (counts.get(s.avatar) || 0)) s.avatar = p.hero
    })
  }
  for (const s of map.values()) {
    s.rate = Math.round(
      (100 * s.history.filter((b) => b.win).length) / s.history.length,
    )
    s.kda =
      s.history.reduce((a, { p }) => a + p.k + p.a, 0) /
      Math.max(
        1,
        s.history.reduce((a, { p }) => a + p.d, 0),
      )
  }
  return Array.from(map.values()).sort((a, b) => b.value - a.value)
}
export function validate(x: unknown): x is Game[] {
  const num = (n: number, max: number) =>
    Number.isInteger(n) && n >= 0 && n <= max
  const str = (s: string, max: number) =>
    typeof s === 'string' && s.trim().length > 0 && s.length <= max
  return (
    Array.isArray(x) &&
    x.length > 0 &&
    x.length <= 10000 &&
    x.every(
      (g: Game) =>
        g &&
        str(g.id, 120) &&
        num(g.time, 4102444800000) &&
        g.time >= 1e12 &&
        num(g.duration, 86400) &&
        g.duration > 0 &&
        [1, 2, ...(g.pending === true ? [0] : [])].includes(g.winner) &&
        ['lcu', 'sgp', 'live', 'demo', 'import'].includes(g.source) &&
        Array.isArray(g.players) &&
        eligible(g) &&
        g.players.every(
          (p) =>
            p &&
            str(p.name, 128) &&
            str(p.hero, 100) &&
            [p.k, p.d, p.a].every((n) => num(n, 999)),
        ) &&
        new Set(g.players.map((p) => p.name)).size === g.players.length &&
        (g.pending === undefined || typeof g.pending === 'boolean') &&
        (g.frames === undefined ||
          (Array.isArray(g.frames) &&
            g.frames.length <= 500 &&
            g.frames.every(
              (f) =>
                Array.isArray(f) &&
                f.length === g.players.length &&
                f.every(
                  (row) =>
                    Array.isArray(row) &&
                    row.length === 3 &&
                    row.every((n) => num(n, 999)),
                ),
            ))),
    )
  )
}

// Older backups may also contain ordinary ARAM games. Never put those in
// the current views. Retain the originals when rewriting offline storage.
export function readBackup(data: unknown) {
  if (!Array.isArray(data)) return null
  const legacy = data.filter((g) => g?.mode === 'aram')
  const games = data.filter((g) => g?.mode !== 'aram')
  if (!validate(games) && !(legacy.length && !games.length)) return null
  return { games: games as Game[], legacy }
}
