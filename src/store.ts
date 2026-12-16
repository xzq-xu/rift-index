import { useEffect, useRef, useState } from 'react'
import { readBackup, type Game } from './model'
export const native = location.origin === 'http://127.0.0.1:17857'
const snapshot = document.getElementById('rift-share')
export const shared = Boolean(snapshot)
const key = 'rift-index-games-1'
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
type Status = {
  version: number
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
        'state?version=' + version.current,
      )
      if (seq.current !== id) return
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
      setStatus(state)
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
    if (action === 'import') {
      const ids = new Set(games.map((g) => g.id))
      const added = body.games!.filter((g) => {
        if (ids.has(g.id)) return false
        ids.add(g.id)
        return true
      })
      next = games.concat(added).sort((a, b) => a.time - b.time)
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
    return next.length - games.length
  }
  return { games, sample, setSample, status, act }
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
