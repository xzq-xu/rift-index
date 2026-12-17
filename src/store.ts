import { useEffect, useRef, useState } from 'react'
import { readBackup, roster, sizeOf, type Game } from './model'
import type { Opening } from './opening'
export const native = location.origin === 'http://127.0.0.1:17857'
const snapshot = document.getElementById('rift-share')
export const shared = Boolean(snapshot)
const key = 'rift-index-games-1'

// Match by team and identity, keeping the old row order for sampled frames.
function supplement(old: Game, incoming: Game): Game {
  if (
    old.pending ||
    incoming.pending ||
    old.mode !== incoming.mode ||
    old.winner !== incoming.winner ||
    sizeOf(old) !== sizeOf(incoming)
  )
    return old
  const players = old.players.slice()
  let changed = false
  for (const [i, p] of old.players.entries()) {
    const q = roster(incoming, i < sizeOf(old) ? 1 : 2).find(
      (q) => q.name === p.name,
    )
    if (!q || p.hero !== q.hero || p.k !== q.k || p.d !== q.d || p.a !== q.a)
      return old
    if (
      q.metrics &&
      Object.keys(q.metrics).some((k) => !Object.hasOwn(p.metrics ?? {}, k))
    ) {
      players[i] = { ...p, metrics: { ...q.metrics, ...p.metrics } }
      changed = true
    }
  }
  return changed ? { ...old, players } : old
}
const read = (): Game[] => {
  if (native) return []
  try {
    const gs = JSON.parse(
      snapshot?.textContent || localStorage.getItem(key) || '[]',
    )
    return readBackup(gs)?.games ?? []
  } catch {}
  return []
}
type AppUpdate = {
  current: string
  auto: boolean
  latest?: string
  phase:
    | 'idle'
    | 'checking'
    | 'current'
    | 'downloading'
    | 'waiting'
    | 'installing'
    | 'updated'
    | 'error'
  message: string
  progress?: number
}
type Status = {
  update?: AppUpdate
  version: number
  opening?: Opening
  history: string
  account: string
  live: string
  busy: boolean
  error: string
  games?: Game[]
}
const initial: Status = {
  version: 0,
  history: '等待连接',
  account: '',
  live: '等待对局',
  busy: false,
  error: '',
}
async function call(url: string, data?: object) {
  const response = await fetch('/api/' + url, {
    method: data ? 'POST' : 'GET',
    headers: { 'X-Rift': '1', 'Content-Type': 'application/json' },
    body: data && JSON.stringify(data),
    signal: AbortSignal.timeout(10000),
  })
  if (!response.ok) throw Error('操作失败，请检查数据格式或刷新后重试')
  return response.json()
}
export function useLedger() {
  const [games, setGames] = useState(read)
  const [sample, setSample] = useState(!games.length)
  const [status, setStatus] = useState(initial)
  const version = useRef(0),
    seq = useRef(0),
    previous = useRef(new Set<string>())
  const refresh = async () => {
    const id = ++seq.current
    try {
      const { games: list, ...state }: Status = await call(
        'state?version=' +
          version.current +
          (document.querySelector('dialog[open]') ? '&editing=1' : ''),
      )
      if (seq.current !== id) return
      // The new executable serves a matching single-file dashboard. Reload
      // only the local app, never a portable snapshot or an open dialog.
      const build = import.meta.env.VITE_RIFT_VERSION
      if (
        state.update &&
        build &&
        build !== state.update.current &&
        !document.querySelector('dialog[open]')
      ) {
        location.reload()
        return
      }
      if (list) {
        if (
          list.length &&
          (!version.current ||
            list.some((g) => !g.pending && !previous.current.has(g.id)))
        )
          setSample(false)
        previous.current = new Set(
          list.filter((g) => !g.pending).map((g) => g.id),
        )
        setGames(list)
        version.current = state.version
      }
      // The roster changes much less often than the clock. Don't recompute
      // the whole pre-game history on each update of the live status.
      setStatus((previous) =>
        JSON.stringify(previous.opening) === JSON.stringify(state.opening)
          ? { ...state, opening: previous.opening }
          : state,
      )
    } catch {
      setStatus({
        ...initial,
        error: '本机助手已断开，请重新打开 RiftIndex.exe',
      })
    }
  }
  useEffect(() => {
    if (!native) return
    refresh()
    const t = setInterval(refresh, 2400)
    return () => clearInterval(t)
  }, [])
  async function act(
    action: 'import' | 'remove' | 'confirm' | 'history',
    body: { id?: string; winner?: number; games?: Game[] } = {},
  ) {
    if (native) {
      const { count } = await call(action, body)
      await refresh()
      if (action === 'import') setSample(false)
      return count as number
    }
    let next = games
    const updated = new Set<string>()
    if (action === 'import') {
      const byId = new Map(games.map((g) => [g.id, g]))
      for (const g of body.games!) {
        const current = byId.get(g.id)
        const result = current ? supplement(current, g) : g
        if (result !== current) {
          updated.add(g.id)
          byId.set(g.id, result)
        }
      }
      next = [...byId.values()].sort((a, b) => a.time - b.time)
    } else if (action === 'remove') next = games.filter((g) => g.id !== body.id)
    else if (action === 'confirm')
      next = games.map((g) =>
        g.id === body.id ? { ...g, winner: body.winner!, pending: false } : g,
      )
    try {
      const old = JSON.parse(localStorage.getItem(key) || '[]')
      const legacy = Array.isArray(old)
        ? old.filter((g) => g?.mode === 'aram')
        : []
      localStorage.setItem(key, JSON.stringify([...next, ...legacy]))
    } catch {
      throw Error('浏览器存储不足或不可用。请使用 Windows 版。')
    }
    setGames(next)
    setSample(false)
    return action === 'import' ? updated.size : next.length - games.length
  }
  async function update(action: 'check' | 'enable' | 'disable') {
    await call('update', { action })
    await refresh()
  }
  return { games, sample, setSample, status, act, update }
}
export type Ledger = ReturnType<typeof useLedger>
export function download(games: Game[]) {
  save(new Blob([JSON.stringify(games)], { type: 'application/json' }), 'json')
}
export async function share() {
  const r = await fetch('/api/share', { headers: { 'X-Rift': '1' } })
  if (!r.ok) throw Error('无法生成分享页，请检查本机助手是否已启动')
  save(await r.blob(), 'html')
}
function save(blob: Blob, suffix: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download =
    '峡谷身价-' + new Date().toISOString().slice(0, 10) + '.' + suffix
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
