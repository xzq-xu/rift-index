import {
  eligible,
  mean,
  nick,
  rank,
  sizeOf,
  type Game,
  type Profile,
} from './model'

export type Starter = { name: string; hero: string; position?: string }
export type Opening = {
  id: string
  time: number
  mode: Game['mode']
  blueSize: number
  players: Starter[]
}

export const roles = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const
const laneNames: Record<string, string> = {
  TOP: '上路',
  JUNGLE: '打野',
  MIDDLE: '中路',
  BOTTOM: '下路',
  UTILITY: '辅助',
}

export function asOpening(g: Game): Opening {
  const n = sizeOf(g)
  return {
    id: g.id,
    mode: g.mode,
    time: g.time,
    blueSize: n,
    players: g.players.map(({ name, hero }, i) => ({
      name,
      hero,
      position:
        g.source === 'demo' && n === 5 && g.mode === 'rift'
          ? roles[i % n]
          : undefined,
    })),
  }
}

// Use the full Riot ID whenever available. A tagless client name is usable
// only if it identifies exactly one participant in both sets.
function findProfile(player: Starter, players: Starter[], profiles: Profile[]) {
  const key = player.name.toLowerCase()
  const same = (s: string) => nick(s).toLowerCase() === nick(key)
  const candidates = profiles.filter((p) => same(p.name))
  const exact = candidates.find((p) => p.name.toLowerCase() === key)
  if (exact && player.name.includes('#')) return exact
  if (
    candidates.length !== 1 ||
    players.filter((p) => same(p.name)).length !== 1
  )
    return
  if (player.name.includes('#') && candidates[0].name.includes('#')) return
  return candidates[0]
}

function analyze(p: Starter, players: Starter[], profiles: Profile[]) {
  const profile = findProfile(p, players, profiles)
  const history = profile?.history ?? []
  const heroGames = history.filter((b) => b.p.hero === p.hero)
  return {
    ...p,
    profile,
    value: profile?.value ?? 1000,
    played: history.length,
    recent: history.slice(-5).map((b) => b.win),
    heroCount: heroGames.length,
    heroWins: heroGames.filter((b) => b.win).length,
  }
}
export type Contender = ReturnType<typeof analyze>
export type Pair = { blue: Contender; red: Contender; lane?: string }

function pairUp(blue: Contender[], red: Contender[], rift: boolean) {
  const pairs: Pair[] = []
  const left = [...blue],
    right = [...red]
  if (rift) {
    for (const role of roles) {
      const a = left.filter((p) => p.position === role)
      const b = right.filter((p) => p.position === role)
      if (a.length !== 1 || b.length !== 1) continue
      pairs.push({ blue: a[0], red: b[0], lane: laneNames[role] })
      left.splice(left.indexOf(a[0]), 1)
      right.splice(right.indexOf(b[0]), 1)
    }
  }
  const strength = (a: Contender, b: Contender) => b.value - a.value
  left.sort(strength)
  right.sort(strength)
  left.forEach((p, i) => pairs.push({ blue: p, red: right[i] }))
  return pairs
}

// The view may also be opened for a historical match. Never allow its own
// result, a later match, or a pending result into the pre-game sample.
export function forecast(opening: Opening, games: Game[]) {
  const n = opening.blueSize
  const past = games.filter(
    (g) =>
      g.time + g.duration * 1000 <= opening.time &&
      g.mode === opening.mode &&
      !g.pending &&
      eligible(g) &&
      g.id !== opening.id &&
      !(
        opening.id.startsWith('live-game-') &&
        g.id.endsWith('-' + opening.id.slice(10))
      ),
  )
  const profiles = rank(past)
  const players = opening.players.map((p) =>
    analyze(p, opening.players, profiles),
  )
  const blue = players.slice(0, n),
    red = players.slice(n)
  const avg = (t: Contender[]) => mean(t.map((p) => p.value))
  const coverage = (t: Contender[]) =>
    mean(t.map((p) => Math.min(1, p.played / 5)))
  const weight = Math.min(coverage(blue), coverage(red))
  const elo = 1 / (1 + 10 ** ((avg(red) - avg(blue)) / 400))
  const blueChance = Math.round(50 + 100 * (elo - 0.5) * weight)
  return {
    blue,
    red,
    pairs: pairUp(blue, red, opening.mode === 'rift'),
    avgBlue: Math.round(avg(blue)),
    avgRed: Math.round(avg(red)),
    blueChance,
    redChance: 100 - blueChance,
    weight,
    covered: players.filter((p) => p.played).length,
    samples: past.length,
  }
}

export function versus(a: Contender, b: Contender) {
  const other = new Map(b.profile?.history.map((h) => [h.game.id, h.win]))
  let wins = 0,
    losses = 0
  for (const bar of a.profile?.history ?? []) {
    const result = other.get(bar.game.id)
    if (result === undefined || result === bar.win) continue
    if (bar.win) wins++
    else losses++
  }
  return { wins, losses, total: wins + losses }
}
