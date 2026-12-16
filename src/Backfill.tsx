import { useEffect, useState, useRef } from 'react'
import { ArrowLeft, Check, Database, History, Search } from 'lucide-react'
import {
  clock,
  date,
  modes,
  roster,
  sizeLabel,
  sizeOf,
  sizesOf,
  formatSize,
  weightLabel,
  type Game,
  type Mode,
} from './model'
import { type Ledger } from './store'

type Report = {
  read: number
  total: number
  known: number
  skipped: number
  repeated: number
  missing?: string[]
  from: number
  account: string
  message: string
  games?: Game[]
  done: boolean
}

async function fetchHistory(
  input: object,
  signal: AbortSignal,
  onUpdate: (report: Report) => void,
) {
  const response = await fetch('/api/backfill', {
    method: 'POST',
    body: JSON.stringify(input),
    headers: { 'Content-Type': 'application/json', 'X-Rift': '1' },
    signal,
  })
  if (response.status === 409) throw Error('已有回溯正在进行，请稍后再试')
  if (!response.ok || !response.body)
    throw Error('无法查询，请确认使用了新版 Windows 助手')
  const stream = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const result = await stream.read()
    if (result.done) break
    const lines = (buffer + result.value).split('\n')
    buffer = lines.pop()!
    for (const line of lines) {
      if (!line.trim()) continue
      const report: Report = JSON.parse(line)
      onUpdate(report)
      if (report.done) return
    }
  }
  throw Error('与助手连接中断，请重试')
}
export function Backfill({
  ledger,
  back,
  done,
}: {
  ledger: Ledger
  back: () => void
  done: () => void
}) {
  const [limit, setLimit] = useState(100)
  const [ids, setIDs] = useState('')
  const [query, setQuery] = useState('')
  const [size, setSize] = useState(0)
  const [mode, setMode] = useState<Mode>('all')
  const [report, update] = useState<Report>()
  const [error, setError] = useState('')
  const [omit, exclude] = useState(new Set<string>())
  const [saving, save] = useState(false)
  const [saved, complete] = useState<number>()
  const [loading, load] = useState(false)
  const ref = useRef<AbortController | null>(null)
  useEffect(() => () => ref.current?.abort(), [])
  const games = report?.games || []
  const filtered = games.filter(
    (g) =>
      (!size || sizeOf(g) === size) &&
      (mode === 'all' || g.mode === mode) &&
      g.players.some((p) =>
        p.name.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  )
  const selected = filtered.filter((g) => !omit.has(g.id))
  const begin = async () => {
    const list = ids
      .trim()
      .split(/[\s,，;；、]+/)
      .filter(Boolean)
    if (
      !limit &&
      (!list.length ||
        list.length > 100 ||
        !list.every((id) => /^[1-9]\d{0,17}$/.test(id)))
    ) {
      setError('请填入 1 至 100 个数字对局 ID，用空格、逗号或换行分隔')
      return
    }
    const control = new AbortController()
    ref.current = control
    exclude(new Set())
    setMode('all')
    setSize(0)
    setQuery('')
    update(undefined)
    setError('')
    load(true)
    try {
      await fetchHistory(
        limit ? { limit } : { ids: list },
        control.signal,
        update,
      )
    } catch (e) {
      update(undefined)
      setError(
        control.signal.aborted ? '已停止，未写入战绩' : (e as Error).message,
      )
    } finally {
      load(false)
    }
  }
  async function commit() {
    setError('')
    save(true)
    try {
      complete(await ledger.act('import', { games: selected }))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      save(false)
    }
  }
  function change(rows: Game[], include: boolean) {
    const next = new Set(omit)
    for (const g of rows) {
      if (include) next.delete(g.id)
      else next.add(g.id)
    }
    exclude(next)
  }
  if (saved !== undefined)
    return (
      <div className="sync archive">
        <div className="source">
          <h3>
            <Check size={18} />
            已更新 {saved} 局内战
          </h3>
          <p>重复战绩已跳过。所有玩家的身价与潜力已按对局时间重新计算。</p>
          <button className="primary" onClick={done}>
            查看身价走势
          </button>
        </div>
      </div>
    )
  return (
    <div className="sync archive">
      <button
        className="link"
        disabled={saving}
        onClick={games.length ? () => update(undefined) : back}
      >
        <ArrowLeft size={15} />
        {games.length ? '重新选择回溯范围' : '返回同步战绩'}
      </button>
      <div className="source">
        {!games.length && (
          <>
            <h3>
              <History size={18} />
              批量回溯
            </h3>
            <p>只查本人参加、双方人数相等的自定义峡谷和海克斯大乱斗。</p>
            <div className="tabs" aria-label="回溯范围">
              {[50, 100, 200, 500, 0].map((n) => (
                <button
                  key={n}
                  disabled={loading || saving}
                  aria-pressed={n === limit}
                  onClick={() => {
                    setLimit(n)
                    update(undefined)
                    setError('')
                  }}
                >
                  {n ? n + ' 场' : '按 ID'}
                </button>
              ))}
            </div>
            {limit ? (
              <p className="note">
                用当前登录会话向所在大区的腾讯战绩服务查询最近 {limit}{' '}
                场，含其他模式。可回溯场数以服务返回为准。
              </p>
            ) : (
              <>
                <textarea
                  rows={3}
                  aria-label="批量对局 ID"
                  placeholder="粘贴本区对局 ID，最多 100 个，可换行"
                  disabled={loading || saving}
                  value={ids}
                  onChange={(e) => setIDs(e.target.value)}
                />
                <p className="note">
                  通过本机客户端逐局补查。只会列出本人出场且名单完整的内战。
                </p>
              </>
            )}
            {loading ? (
              <button className="link" onClick={() => ref.current?.abort()}>
                停止查询
              </button>
            ) : (
              <button
                className="primary"
                disabled={saving || ledger.status.busy}
                onClick={begin}
              >
                <Search size={15} />
                {report ? '重新查询' : '开始查询'}
              </button>
            )}
          </>
        )}
        {report && (
          <div className="report" role="status">
            {loading && (
              <progress value={report.read} max={report.total || 1} />
            )}
            <b>
              {report.account && report.account + ' · '}
              {report.message}
            </b>
            {report.total > 0 && (
              <p>
                已查 {report.read} / {report.total} 场　已有或已移除{' '}
                {report.known}　不符合 {report.skipped}　重复 {report.repeated}
                {report.from > 0 && (
                  <>
                    <br />
                    最早查到 {new Date(report.from).getFullYear()}/
                    {date(report.from, true)}
                  </>
                )}
              </p>
            )}
            {!!report.missing?.length && (
              <p>未查到的对局 ID　{report.missing.join('、')}</p>
            )}
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
      {report?.done && report.total > 0 && !games.length && (
        <p>
          没有找到可新增或补全的内战。可以扩大范围、按 ID
          补查，或导入其他参赛朋友导出的战绩文件。
        </p>
      )}
      {!!games.length && (
        <div className="batch">
          <div className="lined">
            <h3>
              <Database size={16} />
              待导入 {games.length} 局
            </h3>
            <button
              className="link"
              disabled={!filtered.length || saving}
              onClick={() =>
                change(filtered, selected.length !== filtered.length)
              }
            >
              {selected.length === filtered.length
                ? '取消全选'
                : '全选当前结果'}
            </button>
          </div>
          <div className="batch-controls">
            <input
              className="search"
              placeholder="按参赛玩家筛选"
              aria-label="按参赛玩家筛选"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={saving}
            />
            <select
              value={mode}
              aria-label="筛选游戏模式"
              disabled={saving}
              onChange={(e) => setMode(e.target.value as Mode)}
            >
              {Object.entries(modes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
            <select
              value={size}
              aria-label="筛选对局人数"
              disabled={saving}
              onChange={(e) => setSize(Number(e.target.value))}
            >
              <option value="0">全部人数</option>
              {sizesOf(games).map((n) => (
                <option key={n} value={n}>
                  {formatSize(n)}
                </option>
              ))}
            </select>
          </div>
          <div className="batch-list">
            {filtered.map((g) => (
              <label key={g.id} title={g.id}>
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={!omit.has(g.id)}
                  onChange={(e) => change([g], e.target.checked)}
                />
                <span>
                  <b>
                    {ledger.games.some((existing) => existing.id === g.id) && (
                      <span className="gold">补全数据 · </span>
                    )}
                    {new Date(g.time).getFullYear()}/{date(g.time, true)}　
                    {modes[g.mode]}　{clock(g.duration)}　
                    <span className="gold">
                      {sizeLabel(g)} · ×{weightLabel(sizeOf(g))}
                    </span>
                  </b>
                  {([1, 2] as const).map((side, i) => (
                    <small key={i}>
                      <span className={i ? 'rise' : 'blue'}>
                        {i ? '红' : '蓝'}
                        {g.winner === (i ? 2 : 1) ? '胜' : '负'}
                      </span>
                      {'　'}
                      {roster(g, side)
                        .map((p) => p.name)
                        .join('、')}
                    </small>
                  ))}
                </span>
              </label>
            ))}
            {!filtered.length && <p>没有匹配的对局</p>}
          </div>
          <button
            className="primary"
            disabled={saving || !selected.length}
            onClick={commit}
          >
            {saving ? '正在导入' : '导入所选 ' + selected.length + ' 局'}
          </button>
        </div>
      )}
    </div>
  )
}
