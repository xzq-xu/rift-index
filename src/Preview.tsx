import { useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Copy,
  Crosshair,
  Eye,
  EyeOff,
  Flame,
  History,
  Info,
  Radio,
  RotateCcw,
  Swords,
  Trophy,
} from 'lucide-react'
import { champion, Icon, splash } from './Art'
import {
  date,
  fmt,
  formatSize,
  modes,
  nick,
  sizeLabel,
  type Game,
} from './model'
import {
  asOpening,
  forecast,
  versus,
  type Contender,
  type Opening,
} from './opening'
import { native, shared, type Ledger } from './store'
import './preview.css'

export function Preview({
  ledger,
  example,
  auto,
  toggleAuto,
  sync,
}: {
  ledger: Ledger
  example: Game[]
  auto: boolean
  toggleAuto: () => void
  sync: () => void
}) {
  const { games, sample, status } = ledger
  const live = status.opening
  const data = sample && !live ? example : games
  const [id, choose] = useState('')
  const matches = useMemo(
    () =>
      data
        .filter((g) => !g.pending)
        .slice()
        .sort((a, b) => b.time - a.time),
    [data],
  )
  const current = matches.find((g) => g.id === id) ?? matches[0]
  const lineup = useMemo(
    () => live ?? (current && asOpening(current)),
    [live, current],
  )
  return (
    <div className="preview">
      <div className="preview-tools">
        <h2>
          {live ? <Radio /> : <Swords />}开局前瞻
          <span className={live ? 'live-label' : 'review-label'}>
            {live
              ? '对局进行中'
              : sample
                ? '演示回看'
                : shared
                  ? '快照回看'
                  : '赛前回看'}
          </span>
        </h2>
        {native && (
          <label className="auto-switch">
            <input type="checkbox" checked={auto} onChange={toggleAuto} />
            开局自动切换
          </label>
        )}
        {!live && current && (
          <label className="match-choice">
            <History size={15} />
            <select
              aria-label="选择回看的对局"
              value={current.id}
              onChange={(e) => choose(e.target.value)}
            >
              {matches.map((g) => (
                <option key={g.id} value={g.id}>
                  {date(g.time, true)} · {modes[g.mode]} · {sizeLabel(g)}
                </option>
              ))}
            </select>
            <ChevronDown size={15} />
          </label>
        )}
      </div>
      {native && !live && (
        <div className="watch-hint" role="status">
          <Radio size={15} />
          {status.error || status.live}　
          {!status.error &&
            (auto
              ? '确认自定义内战后将自动切到本局。'
              : '已关闭自动切换，可在开局后手动打开本页。')}
        </div>
      )}
      {lineup ? (
        <Matchup
          key={lineup.id}
          opening={lineup}
          games={data}
          replay={live ? undefined : current}
          clock={
            live ? status.live.replace(/^采集中 · \d+v\d+ · /, '已进行 ') : ''
          }
        />
      ) : (
        <section className="panel empty">
          <Radio />
          <h2>{native ? '等待下一场内战' : '还没有可回看的对局'}</h2>
          <p>
            保持 Windows
            助手和看板打开。游戏开始后，双方英雄和队员会显示在这里。也可以先导入战绩，回看当时的赛前预测。
          </p>
          {!shared && (
            <button className="primary" onClick={sync}>
              同步战绩
            </button>
          )}
        </section>
      )}
    </div>
  )
}

type Outlook = ReturnType<typeof forecast>
const display = (p: Contender) => nick(p.name)
function PlayerLine({
  p,
  right,
  selector,
}: {
  p: Contender
  right?: boolean
  selector?: React.ReactNode
}) {
  return (
    <div className={'starter' + (right ? ' red-side' : '')} title={p.name}>
      <Icon id={p.hero} size={44} />
      <div className="player-title">
        {selector || <b>{p.name}</b>}
        <small>{champion(p.hero)}</small>
      </div>
      <div className="pick-record">
        <b>
          {p.heroCount
            ? p.heroWins + '胜 ' + (p.heroCount - p.heroWins) + '负'
            : '暂无记录'}
        </b>
        <small>本英雄</small>
      </div>
      <div className="form-record">
        <div
          aria-label={
            '近五局 ' + p.recent.map((w) => (w ? '胜' : '负')).join('')
          }
        >
          {Array.from({ length: 5 }, (_, i) => {
            const result = p.recent[i - 5 + p.recent.length]
            return (
              <i
                key={i}
                className={result === undefined ? '' : result ? 'won' : 'lost'}
                title={result === undefined ? '无记录' : result ? '胜' : '负'}
              />
            )
          })}
        </div>
        <small>
          {p.played
            ? '近' +
              p.recent.length +
              '局 · ' +
              p.recent.filter(Boolean).length +
              '胜'
            : '暂无战绩'}
        </small>
      </div>
      <div className="starter-value">
        <b>{fmt(p.value)}</b>
        <small>{p.played ? p.played + ' 局' : '初始值'}</small>
      </div>
    </div>
  )
}

function TeamBillboard({
  team,
  red,
  average,
  chance,
}: {
  team: Contender[]
  red?: boolean
  average: number
  chance: number
}) {
  const image = [...team]
    .sort((a, b) => b.value - a.value)
    .map((p) => splash(p.hero))
    .find(Boolean)
  return (
    <div className={'billboard ' + (red ? 'bill-red' : 'bill-blue')}>
      {image && (
        <div
          className="billboard-image"
          style={{ backgroundImage: 'url(' + image + ')' }}
        />
      )}
      <div className="odds">
        <b>
          {red ? '红色方' : '蓝色方'}
          <small>平均身价 {fmt(average)}</small>
        </b>
        <strong>
          {chance}
          <span>%</span>
        </strong>
      </div>
    </div>
  )
}

function highlights(outlook: Outlook) {
  const { blue, red } = outlook
  const duels = blue.flatMap((a) => red.map((b) => ({ a, b, ...versus(a, b) })))
  const rivalry = duels.sort((a, b) => b.total - a.total)[0]
  const regular = [...blue, ...red].sort(
    (a, b) => b.heroCount - a.heroCount || b.heroWins - a.heroWins,
  )[0]
  const streaks = [...blue, ...red]
    .map((p) => ({
      p,
      streak: p.recent.reduce((n, win) => (win ? n + 1 : 0), 0),
    }))
    .sort((a, b) => b.streak - a.streak)
  const leader = streaks[0]
  return [
    {
      icon: Swords,
      title: '老对手',
      main: rivalry.total
        ? display(rivalry.a) +
          '  ' +
          rivalry.wins +
          ' : ' +
          rivalry.losses +
          '  ' +
          display(rivalry.b)
        : '初次交锋',
      text: rivalry.total
        ? '双方已有 ' + rivalry.total + ' 次交手，战绩按蓝方在前展示。'
        : '本地还没有双方的交手记录。',
    },
    {
      icon: Crosshair,
      title: '熟练之选',
      main: regular.heroCount
        ? display(regular) + ' · ' + champion(regular.hero)
        : '新英雄，新故事',
      text: regular.heroCount
        ? '此前使用 ' +
          regular.heroCount +
          ' 局，取得 ' +
          regular.heroWins +
          ' 胜 ' +
          (regular.heroCount - regular.heroWins) +
          ' 负。'
        : '当前英雄在本模式下均无个人记录。',
    },
    {
      icon: Flame,
      title: '近期手感',
      main:
        leader.streak >= 2
          ? display(leader.p) + ' · ' + leader.streak + ' 连胜'
          : '连胜席位空缺',
      text:
        leader.streak >= 2
          ? '近五局内的连胜还在继续，本局能守住吗？'
          : '近五局里，还没人带着两连胜进入本局。',
    },
  ]
}

function Matchup({
  opening,
  games,
  replay,
  clock,
}: {
  opening: Opening
  games: Game[]
  replay?: Game
  clock: string
}) {
  const outlook = useMemo(() => forecast(opening, games), [opening, games])
  const stories = useMemo(() => highlights(outlook), [outlook])
  const [swaps, setSwaps] = useState<Map<string, string>>()
  const [show, setShow] = useState(false)
  const [explain, setExplain] = useState(false)
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState('')
  const { pairs, blueChance, redChance, weight, covered } = outlook
  const n = opening.blueSize
  // The client may fill in positions after the user has already paired
  // opponents. Preserve their choices by name even if the rows re-sort.
  const custom = pairs.map(({ blue }) =>
    pairs.findIndex(({ red }) => red.name === swaps?.get(blue.name)),
  )
  const order = custom.includes(-1) ? pairs.map((_, i) => i) : custom
  const adjusted = order.some((v, i) => v !== i)
  const matchups = pairs.map((pair, i) => ({
    ...pair,
    red: pairs[order[i]].red,
    lane: order[i] === i ? pair.lane : undefined,
  }))
  const change = (i: number, j: number) => {
    const next = order.slice(),
      other = next.indexOf(j)
    ;[next[i], next[other]] = [next[other], next[i]]
    setSwaps(
      next.every((v, k) => v === k)
        ? undefined
        : new Map(
            pairs.map(({ blue }, k) => [blue.name, pairs[next[k]].red.name]),
          ),
    )
    setManual('')
    setCopied(false)
  }
  const roleCount = pairs.filter((p) => p.lane).length
  const method = adjusted
    ? '手动对照'
    : roleCount === n
      ? '按分路对位'
      : roleCount
        ? '分路优先，其余按身价'
        : '按身价对照'
  const meta = modes[opening.mode] + ' · ' + formatSize(n)
  const split =
    weight === 0
      ? '样本不足，双方按五五开显示'
      : weight < 1
        ? '样本偏少，估值向 50% 收拢'
        : '基于双方赛前平均身价'
  async function copy() {
    const lines = [
      '峡谷身价 · ' +
        meta +
        (replay
          ? replay.source === 'demo'
            ? '（演示回看）'
            : '（赛前回看）'
          : ''),
      '赛前估算　蓝方 ' + blueChance + '% vs ' + redChance + '% 红方',
      split + '，仅供娱乐',
      method + '（蓝方 / 红方）',
      ...matchups.map(
        ({ blue, red, lane }, i) =>
          (lane || '对照 ' + (i + 1)) +
          '　' +
          display(blue) +
          '（' +
          champion(blue.hero) +
          '） vs ' +
          display(red) +
          '（' +
          champion(red.hero) +
          '）',
      ),
      ...stories
        .filter((_, i) => i === 0 && covered > 0)
        .map((s) => s.title + '　' + s.main),
    ].join('\n')
    try {
      await navigator.clipboard.writeText(lines)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setManual(lines)
    }
  }
  return (
    <>
      <section className="panel odds-panel">
        <div className="odds-heading">
          <span>{meta}</span>
          <span>{replay ? date(opening.time, true) : clock}</span>
        </div>
        <div className="billboards">
          <TeamBillboard
            team={outlook.blue}
            average={outlook.avgBlue}
            chance={blueChance}
          />
          <div className="odds-center">
            <span>赛前预估胜率</span>
            <b>VS</b>
          </div>
          <TeamBillboard
            red
            team={outlook.red}
            average={outlook.avgRed}
            chance={redChance}
          />
        </div>
        <div
          className="split-meter"
          aria-label={'蓝方 ' + blueChance + '%，红方 ' + redChance + '%'}
        >
          <i style={{ width: blueChance + '%' }} />
          <i />
        </div>
        <div className="odds-meta">
          <span>
            同模式历史 {outlook.samples} 局　·　{covered}/{2 * n} 人有战绩
          </span>
          <button onClick={() => setExplain(!explain)} aria-expanded={explain}>
            <Info size={14} />
            {split}
          </button>
        </div>
        {explain && (
          <div className="odds-help">
            只使用开局前已结算的同模式内战。新人身价按 1,000 计算。蓝方基础胜率
            = 1 ÷ (1 + 10 ^ ((红方均价 − 蓝方均价) ÷ 400))。每人打满 5 局记为
            100% 样本，取两队平均样本比例中较低的一个，按该比例保留基础胜率与
            50% 的差值。英雄、换位、当局比分和赛果均不影响预测。估算仅供娱乐。
          </div>
        )}
      </section>
      <section className="panel match-board">
        <div className="match-heading">
          <h2>
            <Swords />
            双方对阵
          </h2>
          <span>{method}</span>
          <div className="preview-actions">
            {adjusted && (
              <button
                onClick={() => {
                  setSwaps(undefined)
                  setManual('')
                  setCopied(false)
                }}
              >
                <RotateCcw size={14} />
                重置对位
              </button>
            )}
            {replay && (
              <button className="reveal" onClick={() => setShow(!show)}>
                {show ? <EyeOff size={15} /> : <Eye size={15} />}
                {show ? '隐藏赛果' : '揭晓赛果'}
              </button>
            )}
            <button className="copy-brief" onClick={copy}>
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? '已复制' : '复制前瞻'}
            </button>
          </div>
        </div>
        {manual && (
          <textarea
            aria-label="手动复制前瞻"
            className="manual-brief"
            value={manual}
            readOnly
            onFocus={(e) => e.currentTarget.select()}
          />
        )}
        {show && replay && (
          <div className="revealed" role="status">
            <Trophy size={16} />
            {replay.winner === 1 ? '蓝色方' : '红色方'}胜利　·　
            {blueChance === 50
              ? '双方赛前持平'
              : blueChance > 50 === (replay.winner === 1)
                ? '优势方拿下本局'
                : '下风方逆袭成功'}
          </div>
        )}
        <div className="versus-head">
          <b>蓝色方</b>
          <span>历史交锋</span>
          <b>红色方</b>
        </div>
        {matchups.map(({ blue, red, lane }, i) => {
          const h = versus(blue, red)
          const picker =
            n > 1 ? (
              <label className="swap-opponent">
                <ArrowLeftRight size={13} />
                <b>{red.name}</b>
                <select
                  aria-label={'调整 ' + blue.name + ' 的对位'}
                  value={order[i]}
                  onChange={(e) => change(i, Number(e.target.value))}
                >
                  {pairs.map(({ red: p }, j) => (
                    <option key={p.name} value={j}>
                      {p.name} · {champion(p.hero)}
                    </option>
                  ))}
                </select>
              </label>
            ) : undefined
          return (
            <div key={blue.name} className="duel">
              <PlayerLine p={blue} />
              <div className="duel-center">
                <small>{lane ?? '对照 ' + (i + 1)}</small>
                {h.total ? (
                  <b>
                    <span className="blue">{h.wins}</span> :{' '}
                    <span className="rise">{h.losses}</span>
                  </b>
                ) : (
                  <small>暂无交锋</small>
                )}
              </div>
              <PlayerLine p={red} right selector={picker} />
            </div>
          )
        })}
        <div className="pair-hint">
          {opening.mode === 'hex'
            ? '海克斯大乱斗无固定分路。'
            : roleCount !== n
              ? '未确认的分路仅按身价配对。'
              : replay
                ? '演示分路仅供体验。'
                : '分路来自客户端。'}
          {n > 1 && '点红方玩家名交换对位。'}
          交锋记录统计两人分属不同队伍的历史胜场。
        </div>
      </section>
      <div className="story-grid">
        {stories.map(({ icon: Icon, title, main, text }) => (
          <section className="panel story" key={title}>
            <h3>
              <Icon size={16} />
              {title}
            </h3>
            <b>{main}</b>
            <small>{text}</small>
          </section>
        ))}
      </div>
    </>
  )
}
