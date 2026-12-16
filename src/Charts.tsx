import { useEffect, useId, useRef, useState } from 'react'
import {
  ChartCandlestick,
  ChartLine,
  CircleHelp,
  Maximize2,
  Minimize2,
} from 'lucide-react'
import {
  date,
  fmt,
  sign,
  tone,
  modes,
  sizeLabel,
  sizeOf,
  weightLabel,
  type Bar,
  type Profile,
} from './model'
import { champion } from './Art'
const up = '#ff666f',
  down = '#24ceaa'
const ink = (n: number) => (n > 0 ? up : n < 0 ? down : '#91a2ba')
const ma = ['#f4c267', '#9c94ff']
const path = (pts: number[][]) =>
  pts
    .map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2))
    .join('')
export function Spark({ s }: { s: Profile }) {
  const id = useId(),
    bars = s.history.slice(-15),
    v = [bars[0].open, ...bars.map((b) => b.close)]
  const lo = Math.min(...v),
    span = Math.max(1, Math.max(...v) - lo)
  const d = path(
    v.map((n, i) => [
      1 + (i * 76) / (v.length - 1),
      28 - ((n - lo) / span) * 24,
    ]),
  )
  const color = ink(s.delta)
  return (
    <svg className="spark" viewBox="0 0 78 34" aria-hidden="true">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".3" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={d + ' V34 H1 Z'} fill={'url(#' + id + ')'} />
      <path
        d={d}
        stroke={color}
        strokeWidth="1.8"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, set] = useState(800)
  useEffect(() => {
    const ob = new ResizeObserver(([e]) => set(Math.floor(e.contentRect.width)))
    ob.observe(ref.current!)
    return () => ob.disconnect()
  }, [])
  return { ref, w }
}
function nice(n: number) {
  const mag = 10 ** Math.floor(Math.log10(Math.max(1, n)))
  return [1, 2, 2.5, 3, 4, 5, 6, 8, 10].map((x) => x * mag).find((x) => x >= n)!
}
export function KChart({
  s,
  info,
  detail,
}: {
  s: Profile
  info: () => void
  detail: (g: Bar) => void
}) {
  const [range, setRange] = useState(30)
  const [line, setLine] = useState(false)
  const [hide, setHide] = useState([false, false])
  const [focus, setFocus] = useState(-1)
  const [big, setBig] = useState(false)
  const { ref, w } = useWidth()
  const mobile = w < 520
  const h = big ? Math.max(290, window.innerHeight - 230) : mobile ? 300 : 344
  const bars = s.history.slice(-range),
    last = bars.at(-1)!,
    N = bars.length
  useEffect(() => {
    setFocus(-1)
  }, [s, range])
  useEffect(() => {
    if (!big) return
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBig(false)
    }
    document.addEventListener('keydown', esc)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', esc)
      document.body.style.overflow = ''
    }
  }, [big])
  const values = bars.flatMap((b) => [
    b.low,
    b.high,
    ...(!hide[0] && b.ma5 ? [b.ma5] : []),
    ...(!hide[1] && b.ma10 ? [b.ma10] : []),
  ])
  const min = Math.min(...values),
    max = Math.max(...values),
    span = max - min || 30
  const step = nice(span / 4.8)
  const low = Math.floor((min - 0.07 * span) / step) * step,
    high = Math.ceil((max + 0.09 * span) / step) * step
  const ticks = Array.from(
    { length: Math.round((high - low) / step) + 1 },
    (_, i) => high - i * step,
  )
  const bottom = h - 104,
    scoreY = h - 28,
    right = w - (mobile ? 46 : 60),
    left = 6
  const stride = (right - left) / N
  const x = (i: number) => left + stride * (i + 0.5)
  const bw = Math.max(0.8, Math.min(22, stride * 0.57))
  const y = (v: number) => 10 + ((high - v) / (high - low)) * (bottom - 10)
  const interval = Math.ceil(N / Math.max(2, Math.floor((right - left) / 92)))
  const current = bars[focus] || last
  const points = bars.map((b, i) => [x(i), y(b.close)])
  const indexOf = (
    e: React.PointerEvent<SVGSVGElement> | React.MouseEvent<SVGSVGElement>,
  ) =>
    Math.max(
      0,
      Math.min(
        N - 1,
        Math.floor(
          (e.clientX - e.currentTarget.getBoundingClientRect().left - left) /
            stride,
        ),
      ),
    )
  const highBar = Math.max(...bars.map((b) => b.high)),
    lowBar = Math.min(...bars.map((b) => b.low))
  const peak = bars.findIndex((b) => b.high === highBar),
    valley = bars.findIndex((b) => b.low === lowBar)
  const highlight = bars[focus]
  return (
    <section className={'panel chart' + (big ? ' big' : '')}>
      <div className="chart-head">
        <h2>
          <ChartCandlestick />
          身价走势
          <button className="icon" onClick={info} title="身价和 K 线规则">
            <CircleHelp size={16} />
          </button>
        </h2>
        <div className="tabs">
          {[10, 20, 30, 0].map((r) => (
            <button
              key={r}
              aria-pressed={range === r}
              onClick={() => setRange(r)}
            >
              {r ? '近' + r + '局' : '全部'}
            </button>
          ))}
        </div>
        <div className="view-tools">
          <button
            className="icon"
            onClick={() => setLine(!line)}
            title={line ? '切换为 K 线图' : '切换为折线图'}
          >
            {line ? <ChartCandlestick /> : <ChartLine />}
          </button>
          <button
            className="icon"
            onClick={() => setBig(!big)}
            title={big ? '退出大图' : '放大图表'}
          >
            {big ? <Minimize2 /> : <Maximize2 />}
          </button>
        </div>
      </div>
      <div className="legend">
        {[current.ma5, current.ma10].map((v, i) => (
          <button
            key={i}
            style={{
              color: ma[i],
              opacity: hide[i] ? 0.45 : 1,
              textDecoration: hide[i] ? 'line-through' : 'none',
            }}
            aria-pressed={!hide[i]}
            onClick={() => setHide(hide.map((v, j) => (i === j ? !v : v)))}
          >
            <i />
            MA{i ? 10 : 5} <b>{v?.toFixed(1) ?? '—'}</b>
          </button>
        ))}
        <span>
          <i className="swatch red" />
          上涨
        </span>
        <span>
          <i className="swatch green" />
          下跌
        </span>
      </div>
      <div className="plot" ref={ref}>
        <svg
          width="100%"
          height={h}
          role="group"
          aria-label="身价走势，左右键选择一局，回车查看对局"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              detail(current)
              return
            }
            if (e.key === 'Escape') {
              setFocus(-1)
              return
            }
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              setFocus(
                Math.max(
                  0,
                  Math.min(
                    N - 1,
                    (focus < 0 ? N - 1 : focus) +
                      (e.key === 'ArrowLeft' ? -1 : 1),
                  ),
                ),
              )
            }
          }}
          onBlur={() => setFocus(-1)}
          onPointerMove={(e) => {
            if (e.pointerType !== 'touch') setFocus(indexOf(e))
          }}
          onPointerLeave={() => setFocus(-1)}
          onClick={(e) => {
            detail(bars[indexOf(e)])
            setFocus(-1)
          }}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line className="grid" x1="0" x2={right} y1={y(t)} y2={y(t)} />
              {Math.abs(y(t) - y(last.close)) > 16 && (
                <text x={right + 10} y={y(t) + 4}>
                  {fmt(t)}
                </text>
              )}
            </g>
          ))}
          {bars.map(
            (b, i) =>
              i % interval === 0 && (
                <g key={i}>
                  <line
                    className="grid vertical"
                    x1={x(i)}
                    x2={x(i)}
                    y1={10}
                    y2={scoreY}
                  />
                  <text x={Math.max(18, x(i))} y={h - 4} textAnchor="middle">
                    {i >= interval &&
                    date(b.game.time) === date(bars[i - interval].game.time)
                      ? '#' + (s.history.length - N + 1 + i)
                      : date(b.game.time)}
                  </text>
                </g>
              ),
          )}
          <text x={0} y={bottom + 22}>
            单局评分
          </text>
          <line
            x1={0}
            x2={right}
            y1={scoreY}
            y2={scoreY}
            className="baseline"
          />
          <line
            x1={0}
            x2={right}
            y1={y(last.close)}
            y2={y(last.close)}
            stroke={ink(s.delta)}
            strokeOpacity=".68"
            strokeDasharray="4 4"
          />
          {bars.map((b, i) => {
            const color = ink(b.close - b.open)
            const bodyTop = y(Math.max(b.open, b.close))
            return (
              <g key={b.game.id} fill={color}>
                {!line && (
                  <>
                    <line
                      x1={x(i)}
                      x2={x(i)}
                      y1={y(b.high)}
                      y2={y(b.low)}
                      stroke={color}
                      strokeWidth={1.35}
                    />
                    <rect
                      x={x(i) - bw / 2}
                      width={bw}
                      y={bodyTop}
                      height={Math.max(1.8, Math.abs(y(b.close) - y(b.open)))}
                      rx={1}
                    />
                  </>
                )}
                <rect
                  x={x(i) - bw / 2}
                  width={bw}
                  y={scoreY - b.score * 0.52}
                  height={b.score * 0.52}
                  opacity={focus === i ? 0.95 : 0.52}
                  rx={1}
                />
              </g>
            )
          })}
          {line && (
            <path
              d={path(points)}
              stroke="#67c8ff"
              strokeWidth={2}
              fill="none"
            />
          )}
          {line && N === 1 && (
            <circle cx={x(0)} cy={y(last.close)} fill="#67c8ff" r="4.5" />
          )}
          {ma.map(
            (c, j) =>
              !hide[j] && (
                <path
                  key={j}
                  fill="none"
                  stroke={c}
                  strokeWidth="1.65"
                  strokeLinejoin="round"
                  d={path(
                    bars.flatMap((b, i) => {
                      let v = j === 0 ? b.ma5 : b.ma10
                      return v == null ? [] : [[x(i), y(v)]]
                    }),
                  )}
                />
              ),
          )}
          {!line &&
            !mobile &&
            [peak, valley].map((i, j) => {
              const v = j === 0 ? highBar : lowBar,
                dy = j === 0 ? -11 : 12,
                dx = x(i) > right - 74 ? -17 : 17
              return (
                <g key={j}>
                  <path
                    d={`M${x(i)} ${y(v)} v${dy} h${dx}`}
                    stroke="#9caabd"
                    fill="none"
                  />
                  <text
                    x={x(i) + dx * 1.23}
                    y={y(v) + dy + 4}
                    style={{ fill: '#c4ceda' }}
                    textAnchor={dx > 0 ? 'start' : 'end'}
                  >
                    {fmt(v)}
                  </text>
                </g>
              )
            })}
          <rect
            x={right}
            width={w - right}
            y={y(last.close) - 11}
            height="22"
            fill={ink(s.delta)}
            rx={4}
          />
          <text
            x={(right + w) / 2}
            y={y(last.close) + 4}
            textAnchor="middle"
            style={{ fontWeight: 700, fill: '#0a1019' }}
          >
            {fmt(last.close)}
          </text>
          {highlight && (
            <g>
              <line
                x1={x(focus)}
                x2={x(focus)}
                y1={0}
                y2={scoreY}
                stroke="#c4d3e5"
                strokeDasharray="4 4"
              />
              <circle
                cx={x(focus)}
                cy={y(highlight.close)}
                r="4.5"
                fill={ink(highlight.close - highlight.open)}
                stroke="#fff"
              />
            </g>
          )}
        </svg>
        {highlight && (
          <div
            className="tooltip"
            style={{
              left:
                x(focus) > w / 2
                  ? Math.max(0, x(focus) - 242)
                  : Math.min(w - 222, x(focus) + 16),
            }}
          >
            <strong>
              {date(highlight.game.time, true)}　{modes[highlight.game.mode]}
            </strong>
            <div>
              {champion(highlight.p.hero)} · {highlight.win ? '胜利' : '失败'}{' '}
              <b>
                {highlight.p.k}/{highlight.p.d}/{highlight.p.a}
              </b>
            </div>
            <div>
              {sizeLabel(highlight.game)} 参团率<b>{highlight.kp}%</b>
            </div>
            <div>
              人数系数<b>×{weightLabel(sizeOf(highlight.game))}</b>
            </div>
            <div>
              开盘 / 收盘
              <b>
                {highlight.open} / {highlight.close}
              </b>
            </div>
            <div>
              最高 / 最低
              <b>
                {highlight.high} / {highlight.low}
              </b>
            </div>
            <div>
              胜负分 / 表现分
              <b>
                {sign(highlight.team)} / {sign(highlight.perf)}
              </b>
            </div>
            <div>
              本局涨跌
              <b className={tone(highlight.close - highlight.open)}>
                {sign(highlight.close - highlight.open)}
              </b>
            </div>
            <div>
              评分 / 潜力
              <b>
                {highlight.score} / {highlight.potential}
              </b>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
