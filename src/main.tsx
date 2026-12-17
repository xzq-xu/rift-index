import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowDownRight,
  ArrowUpRight,
  ArrowRight,
  BarChart3,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Database,
  History,
  RefreshCw,
  Radio,
  Search,
  Swords,
  Trophy,
  UsersRound,
} from 'lucide-react'
import { champion, colors, Icon, Logo, Place, RankTag, splash } from './Art'
import { KChart, Spark, useWidth } from './Charts'
import { Details, Dialog, Rules, Sync } from './Panels'
import { Preview } from './Preview'
import { demo } from './demo'
import { native, shared, useLedger, download } from './store'
import {
  clock,
  date,
  fmt,
  modes,
  formatSize,
  sizeOf,
  sizeLabel,
  sizesOf,
  roster,
  nick,
  rank,
  sign,
  tone,
  type Game,
  type Mode,
  type Profile,
} from './model'
import './style.css'
const example = demo(49, true)
const nav = ['身价看板', '对局记录', '玩家对比', '开局前瞻']
const navIcons = [ChartNoAxesCombined, History, UsersRound, Radio]
type Show = (g: Game) => void
type Pick = (name: string) => void
type Modal = 'sync' | 'help' | 'players' | Game | null
function Hero({
  s,
  n,
  open,
  info,
}: {
  s: Profile
  n: number
  open: () => void
  info: () => void
}) {
  const img = splash(s.avatar)
  const pct = (100 * s.delta) / (s.value - s.delta)
  return (
    <section className="panel hero">
      <div
        role="presentation"
        className={'splash h-' + (img ? s.avatar : 'Yasuo')}
        style={{ backgroundImage: 'url(' + (img || splash('Yasuo')) + ')' }}
      />
      <div className="hero-data">
        <div className="person">
          <button className="person-pick" onClick={open} title="切换玩家">
            <Icon id={s.avatar} size={56} />
            <b>{s.name}</b>
            <ChevronDown size={18} />
          </button>
          <RankTag n={n} />
        </div>
        <div className="price" title="较上一局的身价变化">
          <span>当前身价</span>
          <strong>{fmt(s.value)}</strong>
          <b className={tone(s.delta)}>
            {s.delta !== 0 &&
              (s.delta > 0 ? <ArrowUpRight /> : <ArrowDownRight />)}
            {sign(s.delta)}{' '}
            {Number.isFinite(pct) && (
              <em>
                ({pct > 0 ? '+' : ''}
                {pct.toFixed(2)}%)
              </em>
            )}
          </b>
        </div>
        <div className="stats">
          <div>
            <span>对局数</span>
            <b>{s.history.length}</b>
          </div>
          <div>
            <span>胜率</span>
            <b>{s.rate}%</b>
          </div>
          <div>
            <span>综合 KDA</span>
            <b>{s.kda.toFixed(2)}</b>
          </div>
          <div>
            <button onClick={info}>
              潜力分 <CircleHelp size={14} />
            </button>
            <b className="gold">
              {s.potential}
              <small> / 100</small>
            </b>
          </div>
        </div>
      </div>
    </section>
  )
}
function Board({
  list,
  current,
  pick,
  mobile = false,
}: {
  list: Profile[]
  current: string
  pick: Pick
  mobile?: boolean
}) {
  const [query, setQuery] = useState(''),
    [search, toggle] = useState(mobile)
  const names = list.map((p) => nick(p.name))
  return (
    <section className={'panel board' + (mobile ? ' chooser' : '')}>
      {!mobile && (
        <div className="board-top">
          <h2>
            <Trophy />
            身价排行
          </h2>
          <span>{list.length} 人</span>
          <button
            className="icon"
            title="搜索玩家"
            onClick={() => {
              toggle(!search)
              setQuery('')
            }}
          >
            <Search size={18} />
          </button>
        </div>
      )}
      {search && (
        <input
          className="search"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="输入玩家名"
          aria-label="搜索玩家"
        />
      )}
      <div className="board-grid labels">
        <span>排名</span>
        <span>玩家</span>
        <span>身价 / 涨跌</span>
        <span>近 15 局</span>
      </div>
      <div className="rank-list">
        {list.map(
          (s, i) =>
            s.name.toLowerCase().includes(query.toLowerCase()) && (
              <button
                key={s.name}
                onClick={() => pick(s.name)}
                aria-pressed={s.name === current}
                title={s.name}
                className="board-grid row"
              >
                <Place n={i + 1} />
                <div className="identity">
                  <Icon id={s.avatar} />
                  <strong>
                    {names.indexOf(names[i]) !== names.lastIndexOf(names[i])
                      ? s.name
                      : names[i]}
                  </strong>
                </div>
                <div className="rank-value">
                  <b>{fmt(s.value)}</b>
                  <small className={tone(s.delta)}>{sign(s.delta)}</small>
                </div>
                <Spark s={s} />
              </button>
            ),
        )}
        {!list.some((s) =>
          s.name.toLowerCase().includes(query.toLowerCase()),
        ) && <p className="empty">没有找到玩家</p>}
      </div>
    </section>
  )
}
function Recent({
  s,
  show,
  more,
}: {
  s: Profile
  show: Show
  more: () => void
}) {
  return (
    <section className="panel records">
      <div className="rec-head">
        <h2>
          <Swords />
          近期战绩
        </h2>
        <button className="link" onClick={more}>
          全部对局 <ChevronRight size={16} />
        </button>
      </div>
      <div className="rec-grid labels">
        <span>对局时间</span>
        <span>模式</span>
        <span>英雄</span>
        <span>结果</span>
        <span>K / D / A</span>
        <span>评分</span>
        <span>潜力</span>
        <span>身价</span>
        <span>涨跌</span>
      </div>
      {s.history
        .slice(-5)
        .reverse()
        .map((b) => (
          <button
            className="rec-grid rec"
            key={b.game.id}
            onClick={() => show(b.game)}
          >
            <span>{date(b.game.time, true)}</span>
            <span>
              {modes[b.game.mode]}{' '}
              <small className="size-badge">{sizeLabel(b.game)}</small>
            </span>
            <span className="identity">
              <Icon id={b.p.hero} size={30} />
              {champion(b.p.hero)}
            </span>
            <span>
              <span className={b.win ? 'win' : 'loss'}>
                {b.win ? '胜利' : '失败'}
              </span>
            </span>
            <b>
              {b.p.k} / {b.p.d} / {b.p.a}
            </b>
            <b className={b.score >= 85 ? 'gold' : ''}>{b.score}</b>
            <span>{b.potential}</span>
            <b>{fmt(b.close)}</b>
            <b className={tone(b.close - b.open)}>{sign(b.close - b.open)}</b>
            <ChevronRight size={16} />
          </button>
        ))}
    </section>
  )
}
function Games({ all, show }: { all: Game[]; show: Show }) {
  const [limit, set] = useState(15)
  const [query, search] = useState('')
  const games = all
    .filter((g) =>
      g.players.some((p) => p.name.toLowerCase().includes(query.toLowerCase())),
    )
    .slice()
    .reverse()
  return (
    <section className="panel records">
      <div className="rec-head">
        <h2>
          <History />
          对局记录 <small>{games.length} 局</small>
        </h2>
        <input
          className="search"
          placeholder="按玩家搜索"
          aria-label="按玩家搜索"
          value={query}
          onChange={(e) => {
            search(e.target.value)
            set(15)
          }}
        />
      </div>
      {games.slice(0, limit).map((g) => (
        <button className="game-row" key={g.id} onClick={() => show(g)}>
          <div>
            {modes[g.mode]} <span className="size-badge">{sizeLabel(g)}</span>
            <small>
              {date(g.time, true)}　{clock(g.duration)}
            </small>
          </div>
          {([1, 2] as const).map((t, i) => {
            const team = roster(g, t)
            return (
              <div className={'team-group ' + (i ? 'right' : '')} key={i}>
                <span className={!i ? 'blue' : 'rise'}>
                  {i ? '红' : '蓝'}方
                </span>
                <div>
                  {team.map((p) => (
                    <span key={p.name} title={p.name}>
                      <Icon id={p.hero} size={35} />
                    </span>
                  ))}
                </div>
                <b>{team.reduce((a, p) => a + p.k, 0)}</b>
              </div>
            )
          })}
          <strong
            className={g.pending ? 'gold' : g.winner === 1 ? 'blue' : 'rise'}
          >
            {g.pending ? '待确认' : g.winner === 1 ? '蓝方胜' : '红方胜'}
          </strong>
          <ChevronRight size={18} />
        </button>
      ))}
      {!games.length && <p className="empty">没有找到对局</p>}
      {games.length > limit && (
        <button className="load" onClick={() => set(limit + 15)}>
          加载更多 <ChevronDown size={16} />
        </button>
      )}
    </section>
  )
}
function Compare({ profiles, pick }: { profiles: Profile[]; pick: Pick }) {
  const [names, set] = useState(profiles.slice(0, 3).map((s) => s.name))
  const { ref, w } = useWidth()
  const selected = profiles.filter((p) => names.includes(p.name))
  const points = selected.map((p) => [1000, ...p.history.map((b) => b.close)])
  const all = points.flat()
  const min = Math.min(...all) - 10,
    max = Math.max(...all) + 10
  const count = Math.max(...points.map((p) => p.length)) - 1
  const X = (i: number) => 12 + ((w - 86) * i) / count,
    Y = (v: number) => 20 + (245 * (max - v)) / (max - min)
  return (
    <section className="panel compare">
      <h2>
        <BarChart3 />
        玩家对比
      </h2>
      <p className="muted">按个人出场顺序对比身价，最多选择 5 人。</p>
      <div className="chips">
        {profiles.map((s, i) => (
          <button
            key={s.name}
            aria-pressed={names.includes(s.name)}
            disabled={
              (names.length === 5 && !names.includes(s.name)) ||
              (names.length === 1 && names.includes(s.name))
            }
            style={{
              color: names.includes(s.name) ? colors[i % 10] : undefined,
            }}
            onClick={() =>
              set(
                names.includes(s.name)
                  ? names.filter((n) => n !== s.name)
                  : names.concat(s.name),
              )
            }
          >
            <Icon id={s.avatar} size={23} />
            {s.name}
          </button>
        ))}
      </div>
      <div ref={ref} className="plot">
        <svg height={304} width="100%" aria-label="玩家身价对比图">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            let v = Math.round(min + (max - min) * f)
            return (
              <g key={v}>
                <line className="grid" x1={0} x2={w - 60} y1={Y(v)} y2={Y(v)} />
                <text x={w - 50} y={Y(v) + 4}>
                  {v}
                </text>
              </g>
            )
          })}
          {points.map((line, i) => (
            <polyline
              key={i}
              points={line.map((v, i) => X(i) + ',' + Y(v)).join(' ')}
              stroke={colors[profiles.indexOf(selected[i]) % 10]}
              strokeWidth={2.3}
              fill="none"
              strokeLinejoin="round"
            />
          ))}
          {Array.from(
            { length: count + 1 },
            (_, i) =>
              i % Math.ceil(count / (w < 520 ? 4 : 10)) === 0 && (
                <text key={i} x={X(i)} y={297} textAnchor="middle">
                  {i}局
                </text>
              ),
          )}
        </svg>
      </div>
      <div className="compare-row labels">
        <span>玩家</span>
        <span>身价</span>
        <span>局数</span>
        <span>胜率</span>
        <span>KDA</span>
        <span>潜力分</span>
      </div>
      {selected.map((s) => (
        <button
          key={s.name}
          className="compare-row"
          onClick={() => pick(s.name)}
        >
          <b style={{ color: colors[profiles.indexOf(s) % 10] }}>{s.name}</b>
          <span>{fmt(s.value)}</span>
          <span>{s.history.length}</span>
          <span>{s.rate}%</span>
          <span>{s.kda.toFixed(2)}</span>
          <span>{s.potential}</span>
          <ChevronRight size={15} />
        </button>
      ))}
    </section>
  )
}
function App() {
  const ledger = useLedger()
  const { games, sample, status } = ledger
  const [tab, go] = useState(0)
  const announced = useRef('')
  const [auto, setAuto] = useState(() => {
    try {
      return localStorage.getItem('rift-open-on-start') !== 'off'
    } catch {
      return true
    }
  })
  const toggleAuto = () => {
    setAuto(!auto)
    try {
      localStorage.setItem('rift-open-on-start', auto ? 'off' : 'on')
    } catch {}
  }
  const [name, setName] = useState('')
  const [mode, filter] = useState<Mode>('all')
  const [size, setSize] = useState(0)
  const [modal, set] = useState<Modal>(null)
  const close = () => set(null)
  const openUpdates = () => {
    set('sync')
    requestAnimationFrame(() => {
      document.querySelector('.app-update')?.scrollIntoView({ block: 'end' })
    })
  }
  const data = sample ? example : games
  const available = useMemo(
    () => data.filter((g) => mode === 'all' || g.mode === mode),
    [data, mode],
  )
  const sizes = useMemo(() => sizesOf(data), [data])
  const selectedSize = sizes.includes(size) ? size : 0
  const filtered = useMemo(
    () =>
      selectedSize
        ? available.filter((g) => sizeOf(g) === selectedSize)
        : available,
    [available, selectedSize],
  )
  const profiles = useMemo(() => rank(filtered), [filtered])
  const s = profiles.find((p) => p.name === name) || profiles[0]
  const pick = (n: string) => {
    setName(n)
    go(0)
    close()
    window.scrollTo({ top: 0 })
  }
  const pending = games.filter((g) => g.pending)
  const info = () => set('help')
  useEffect(() => {
    setName('')
    filter('all')
    setSize(0)
    go((current) => (current === 3 ? 3 : 0))
  }, [sample])
  useEffect(() => {
    const id = status.opening?.id
    if (!id || announced.current === id || modal) return
    announced.current = id
    if (!auto) return
    ledger.setSample(false)
    go(3)
    window.scrollTo({ top: 0 })
  }, [status.opening, modal, auto, ledger.setSample])
  return (
    <>
      <header>
        <div className="wrap top">
          <Logo />
          <nav>
            {nav.map((l, i) => {
              const Svg = navIcons[i]
              return (
                <button
                  key={l}
                  aria-pressed={i === tab}
                  onClick={() => {
                    if (i === 3 && status.opening) ledger.setSample(false)
                    go(i)
                  }}
                >
                  <Svg size={18} />
                  {l}
                  {i === 3 && status.opening && (
                    <i className="on-air" aria-label="对局进行中" />
                  )}
                </button>
              )
            })}
          </nav>
          <div className="tools">
            {shared ? (
              <span className="muted">战绩快照</span>
            ) : (
              <button
                className="data-btn"
                onClick={() => set('sync')}
                title="战绩数据管理"
              >
                <i
                  className={
                    sample ? 'demo-dot' : status.error ? 'bad-dot' : ''
                  }
                />
                {sample ? '演示数据' : '我的战绩'}
                <ChevronDown size={14} />
              </button>
            )}
            <button className="icon help" onClick={info} title="评分规则">
              <CircleHelp size={20} />
            </button>
            {shared ? (
              <button className="primary" onClick={() => download(games)}>
                导出战绩
              </button>
            ) : (
              <button className="primary" onClick={() => set('sync')}>
                <RefreshCw size={16} className={status.busy ? 'spin' : ''} />
                同步战绩
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="wrap">
        {native &&
          status.update &&
          ['downloading', 'waiting', 'installing', 'updated'].includes(
            status.update.phase,
          ) && (
            <button className="update-banner" onClick={openUpdates}>
              <RefreshCw
                size={15}
                className={status.update.phase === 'downloading' ? 'spin' : ''}
              />
              {status.update.message}
              {status.update.phase === 'downloading' &&
                ' · ' + (status.update.progress ?? 0) + '%'}
              <ChevronRight size={16} />
            </button>
          )}
        {tab === 3 ? (
          <Preview
            ledger={ledger}
            example={example}
            auto={auto}
            toggleAuto={toggleAuto}
            sync={() => set('sync')}
          />
        ) : (
          <>
            <div className="filters">
              <div className="modes">
                {(Object.keys(modes) as Mode[]).map((k) => (
                  <button
                    key={k}
                    aria-pressed={mode === k}
                    onClick={() => filter(k)}
                  >
                    {modes[k]}
                  </button>
                ))}
              </div>
              {sizes.length > 0 && (
                <label className="size-picker">
                  <UsersRound size={15} />
                  <select
                    aria-label="按对局人数筛选"
                    value={selectedSize}
                    onChange={(e) => setSize(Number(e.target.value))}
                  >
                    <option value="0">全部人数</option>
                    {sizes.map((n) => (
                      <option key={n} value={n}>
                        {formatSize(n)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </label>
              )}
              {pending.length > 0 ? (
                <button className="link gold" onClick={() => set('sync')}>
                  {pending.length} 局待确认 <ChevronRight size={14} />
                </button>
              ) : (
                <div className="summary">
                  <Database size={14} />{' '}
                  {filtered.filter((g) => !g.pending).length} 局对战 <i />{' '}
                  {profiles.length} 位玩家
                </div>
              )}
            </div>
            {native && sample && !games.length && !status.error && (
              <button className="connection" onClick={() => set('sync')}>
                当前为演示数据　·　{status.history}
                <ChevronRight size={16} />
              </button>
            )}
            {native && status.error && (
              <p role="alert" className="notice">
                {status.error}
              </p>
            )}
            {tab === 1 && filtered.length > 0 ? (
              <Games all={filtered} show={set} />
            ) : !s ? (
              <section className="panel empty">
                <Database />
                <h2>
                  {data.length && !filtered.length
                    ? '没有符合筛选条件的对局'
                    : '还没有可计分的战绩'}
                </h2>
                {data.length && !filtered.length ? (
                  <button
                    className="primary"
                    onClick={() => {
                      filter('all')
                      setSize(0)
                    }}
                  >
                    查看全部对局
                  </button>
                ) : (
                  <>
                    <p>
                      {native
                        ? status.history
                        : '可导入朋友分享的战绩文件，或在 Windows 电脑上运行 RiftIndex.exe 自动同步。'}
                    </p>
                    <button className="primary" onClick={() => set('sync')}>
                      同步战绩 <ArrowRight size={16} />
                    </button>
                  </>
                )}
              </section>
            ) : tab === 0 ? (
              <>
                <div
                  className={
                    'layout' +
                    (profiles.length <= 4
                      ? ' small-list'
                      : profiles.length <= 7
                        ? ' mid-list'
                        : '')
                  }
                >
                  <div className="main-column">
                    <Hero
                      s={s}
                      n={profiles.indexOf(s) + 1}
                      open={() => set('players')}
                      info={info}
                    />
                    <KChart s={s} info={info} detail={(b) => set(b.game)} />
                  </div>
                  <Board
                    key={mode + selectedSize}
                    list={profiles}
                    current={s.name}
                    pick={pick}
                  />
                </div>
                <Recent s={s} show={set} more={() => go(1)} />
              </>
            ) : (
              <Compare
                key={
                  mode +
                  selectedSize +
                  sample +
                  profiles.map((p) => p.name).join('|')
                }
                profiles={profiles}
                pick={pick}
              />
            )}
          </>
        )}
      </main>
      <footer>
        峡谷身价 {import.meta.env.VITE_RIFT_VERSION}
        　·　好友自定义内战　·　仅供复盘参考
        {native && status.update && (
          <button className="update-settings" onClick={openUpdates}>
            {status.update.phase === 'error' ? '查看更新提示' : '更新设置'}
          </button>
        )}
      </footer>
      {modal && (
        <Dialog
          key={typeof modal === 'string' ? modal : modal.id}
          wide={typeof modal === 'object'}
          title={
            modal === 'sync'
              ? '同步战绩'
              : modal === 'players'
                ? '选择玩家'
                : modal === 'help'
                  ? '身价与评分规则'
                  : modes[modal.mode] + ' · 对局详情'
          }
          close={close}
        >
          {modal === 'sync' ? (
            <Sync ledger={ledger} done={close} openPending={set} />
          ) : modal === 'players' ? (
            <Board mobile list={profiles} current={s.name} pick={pick} />
          ) : modal === 'help' ? (
            <Rules />
          ) : (
            <Details
              game={modal}
              profiles={profiles}
              ledger={ledger}
              pick={pick}
              close={close}
            />
          )}
        </Dialog>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
