import type { Game } from './model'
const names = [
  '风起时',
  '北岛',
  '快乐小狗',
  '小熊软糖',
  '雾里看花',
  'Aki',
  '峡谷摆渡人',
  '柠檬不酸',
  '可乐加冰',
  '老陈',
]
const mains = [
  'Yasuo',
  'LeeSin',
  'Jinx',
  'Ahri',
  'Irelia',
  'Zed',
  'Thresh',
  'Lux',
  'Ezreal',
  'Viego',
]
const alts = [
  'Yone',
  'Sylas',
  'Kaisa',
  'Akali',
  'Riven',
  'Katarina',
  'Pyke',
  'Ashe',
  'Caitlyn',
  'Vayne',
]
export function demo(seed = 101, mixed = false): Game[] {
  const random = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const shuffled = (list: number[]) => {
    for (let i = list.length - 1; i > 0; i--) {
      let j = Math.floor(random() * (i + 1))
      ;[list[i], list[j]] = [list[j], list[i]]
    }
    return list
  }
  return [...'101101010110011101110100110001011110011011'].map((win, n) => {
    const mode = n % 5 === 2 || n % 5 === 4 ? 'hex' : 'rift'
    const size = mixed
      ? n === 9
        ? 1
        : n === 21
          ? 2
          : n % 6 === 1
            ? 4
            : n % 8 === 3
              ? 3
              : 5
      : 5
    const pool = shuffled([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    // Keep the demo captain present across every match size.
    const captain = pool.indexOf(0)
    if (captain >= 2 * size) [pool[0], pool[captain]] = [0, pool[0]]
    const order = pool.slice(0, 2 * size)
    const blue = order.indexOf(0) < size === (win === '1')
    const power = order.map(
      (i) =>
        (i === 0 ? 1.15 : i < 3 ? 1.08 : i > 7 ? 0.9 : 1) *
        (0.72 + random() * 0.6),
    )
    const players = order.map((i) => ({
      name: names[i],
      hero: random() < 0.7 ? mains[i] : alts[i],
      k: 0,
      d: 0,
      a: 0,
    }))
    const frames: number[][][] = []
    const kills = Math.round(
      (((mode === 'hex' ? 69 : 31) + Math.floor(random() * 31)) * size) / 5,
    )
    const weighted = (a: number[], death = false) => {
      const scores = a.map((j) => (death ? 1 / power[j] : power[j]))
      let r = random() * scores.reduce((a, b) => a + b, 0)
      return a.find((_, i) => (r -= scores[i]) <= 0) ?? a[0]
    }
    for (let j = 0; j < kills; j++) {
      const team = random() < (blue ? 0.575 : 0.425) ? 0 : size
      const friends = Array.from({ length: size }, (_, i) => i + team)
      const victim = weighted(
        friends.map((i) => (i + size) % (2 * size)),
        true,
      )
      const killer = weighted(friends)
      players[victim].d++
      players[killer].k++
      for (const i of friends)
        if (
          i !== killer &&
          random() < (mode === 'hex' ? 0.67 : 0.45) * power[i]
        )
          players[i].a++
      if (j % 4 === 3) frames.push(players.map((p) => [p.k, p.d, p.a]))
    }
    const time = new Date(
      2026,
      10,
      25 + Math.floor(n / 2),
      20 + (n % 2),
      12 + Math.floor(random() * 20),
    ).getTime()
    return {
      id: 'demo-' + n,
      blueSize: size,
      // Independent synthetic post-game stats keep the original KDA, teams
      // and match order reproducible when demonstrating the new calculation.
      players: !mixed
        ? players
        : players.map((p, i) => {
            const role = (order[i] + n) % 5
            const strength = power[i]
            return {
              ...p,
              metrics: {
                damage: Math.round((4200 + p.k * 1850 + p.a * 530) * strength),
                mitigation: Math.round(
                  (role === 1 ? 26000 : 9500) * strength + p.d * 900,
                ),
                control: Math.round(
                  (role === 4 ? 25 : 8) * strength + p.a * 0.6,
                ),
                objectives: Math.round(
                  (role === 2 ? 6000 : 1800) * strength + p.k * 220,
                ),
                vision:
                  mode === 'rift'
                    ? Math.round((role === 4 ? 42 : 16) * strength)
                    : 0,
              },
            }
          }),
      mode,
      frames,
      duration: (mode === 'hex' ? 850 : 1490) + Math.floor(random() * 700),
      time,
      winner: blue ? 1 : 2,
      source: 'demo',
    }
  })
}
