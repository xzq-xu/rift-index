import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Database,
  Download,
  FolderInput,
  Monitor,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react'
import {
  clock,
  date,
  fmt,
  comparableMetrics,
  metrics,
  scoring,
  modes,
  sign,
  tone,
  readBackup,
  roster,
  sizeLabel,
  sizeOf,
  weightLabel,
  formatSize,
  type Game,
  type Profile,
} from './model'
import { Backfill } from './Backfill'
import { champion, Icon } from './Art'
import { download, native, shared, share, type Ledger } from './store'

export function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? 'wide' : ''}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal">
        <div className="modal-head">
          <h2>{title}</h2>
          <button title="关闭" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Rules() {
  return (
    <div className="prose">
      <h3>身价从 1,000 点起步</h3>
      <p>
        只统计双方人数相等的自定义召唤师峡谷和海克斯大乱斗。按模式或人数筛选后，从
        1,000 点重新计算所选对局。身价最低为 1 点。
      </p>
      <h3>人数如何影响评分？</h3>
      <p>
        人数越少，单局对身价的影响越小。单局评分也会向 65
        分靠拢。比如双方实力相当、个人表现持平时，5v5 获胜加 13 点，3v3 获胜加
        10 点。
      </p>
      <div className="weight-grid">
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n}>
            {formatSize(n)}
            <b>×{weightLabel(n)}</b>
          </span>
        ))}
      </div>
      <h3>个人表现看什么？</h3>
      <p>
        每次击杀或助攻都算一次参战。与队内平均水平相比，参战越多、死亡越少，表现分越高。1v1
        比较双方。个人表现最多加减 30 点。比如势均力敌的 5v5 里，输掉比赛扣 13
        点，个人表现加 17 点，最终身价仍涨 4 点。
      </p>
      <p>
        结算数据齐全时，还会看英雄伤害、伤害减免、控制、目标伤害、给队友的治疗和护盾。峡谷另计视野。只比较全场都有记录的项目，取每人最突出的单项做小幅修正。没有这些数据时只用击杀、死亡和助攻。点开一局的「身价拆分」可查看每人明细。
      </p>
      <h3>怎样读一根 K 线？</h3>
      <p>
        一根代表一局，红涨绿跌。实体连接局前、局后身价。影线包含局中每 30
        秒采样的估值极值，仅有结算记录时只显示实体。MA5 和 MA10 是最近 5 局和 10
        局的收盘均值。点选 K 线可查看双方详情。
      </p>
      <h3>单局评分和潜力分</h3>
      <p>
        原始评分从 65 起算，叠加表现分，胜负再加减 {scoring.result} 分，限制在 0
        到 100。潜力分取近 20 局调整后评分最高的四分之一的均分，不足 5 局时向 65
        分收拢。它反映近期打出过的高水平，无法预测下一局。
      </p>
      <details>
        <summary>展开计算公式</summary>
        <p>
          人数系数 = √(每队人数 ÷ 5)，保留两位小数，最高为 1。身价涨跌 = (胜负分
          + 表现分) × 人数系数。单局评分 = 65 + (原始评分 − 65) ×
          人数系数。局中身价变化采用相同系数，所有变化量四舍五入到整数。
        </p>
        <p>
          预期胜率 = 1 ÷ (1 + 10 ^ ((对方均价 − 己方均价) ÷ 400))。胜负分 ={' '}
          {scoring.elo} × (实际胜负 − 预期胜率)，胜为 1，败为
          0。身价直接使用表现分，胜负只计一次。
        </p>
        <p>
          参战与生存 = 32 × (个人参战 − 队均参战) ÷ (队均参战 + 3) + 22 ×
          (队均死亡 − 个人死亡) ÷ (队均死亡 + 3)。局中估值用 {scoring.lead} ×
          tanh(击杀差 ÷ 模式系数) 暂代胜负分，峡谷系数为 7，大乱斗为 14。
        </p>
        <p>
          各单项取 (个人值 − 队均值) ÷ (队均值 + 平滑值)，限制在 0 至
          1，取最高值。专项修正 = {scoring.extra} × (个人最高值 −
          队内最高值的平均数)。参战与生存分加上修正前后都限制在
          ±30。仅在结算后应用修正，局中采样不使用结算数据。
        </p>
      </details>
      <p className="note">
        本工具用于好友内战复盘，分数由本地算法计算，与官方段位无关。英雄图片及资料来自
        Riot Games Data Dragon。
      </p>
    </div>
  )
}
export function Sync({
  ledger,
  done,
  openPending,
}: {
  ledger: Ledger
  done: () => void
  openPending: (g: Game) => void
}) {
  const { games, act, status, sample, setSample } = ledger
  const pending = games.filter((g) => g.pending)
  const file = useRef<HTMLInputElement>(null)
  const [notice, say] = useState('')
  const [archive, showHistory] = useState(false)
  const [gameID, setID] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (f: () => Promise<void>) => {
    setBusy(true)
    say('')
    try {
      await f()
    } catch (e) {
      say((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (native && archive)
    return (
      <Backfill ledger={ledger} back={() => showHistory(false)} done={done} />
    )
  return (
    <div className="sync">
      <div className="source">
        <h3>
          <Monitor size={19} />
          Windows 国服客户端
        </h3>
        {native ? (
          <>
            <p>
              {status.account && status.account + ' · '}
              {status.live}
            </p>
            <p role="status">{status.error || status.history}</p>
            <button
              disabled={busy || status.busy}
              className="primary"
              onClick={() =>
                run(async () => {
                  await act('history')
                })
              }
            >
              <RefreshCw className={status.busy ? 'spin' : ''} size={16} />
              {status.busy ? '正在查询' : '查询最近战绩'}
            </button>
            <button
              className="history-entry"
              disabled={busy}
              onClick={() => showHistory(true)}
            >
              批量回溯 <ChevronRight size={15} />
            </button>
            <form
              className="lookup"
              onSubmit={(e) => {
                e.preventDefault()
                run(async () => {
                  await act('history', { id: gameID })
                })
              }}
            >
              <input
                className="search"
                inputMode="numeric"
                pattern="[0-9]{1,18}"
                maxLength={18}
                required
                placeholder="或输入对局 ID"
                aria-label="对局 ID"
                value={gameID}
                onChange={(e) => setID(e.target.value.trim())}
              />
              <button
                className="link"
                disabled={busy || status.busy || !gameID}
              >
                补查单局 <ArrowRight size={14} />
              </button>
            </form>
          </>
        ) : (
          <>
            <p>
              当前是离线看板。要自动查询战绩，请在玩游戏的 Windows
              电脑上登录国服，运行配套的 <b>RiftIndex.exe</b>
              ，使用自动打开的看板。
            </p>
            <p>朋友发来的战绩文件可直接在下方导入。</p>
          </>
        )}
      </div>
      <p className="muted">
        近期同步先查最近 20 场。首次使用可在 Windows
        助手中点「批量回溯」，从更早的战绩中选择内战。
      </p>
      {pending.length > 0 && (
        <>
          <h3>待确认的对局 · {pending.length}</h3>
          {pending.map((g) => (
            <button
              className="pending"
              key={g.id}
              onClick={() => openPending(g)}
            >
              {date(g.time, true)}　{modes[g.mode]}　{sizeLabel(g)}　
              {clock(g.duration)}
              <ChevronRight size={16} />
            </button>
          ))}
        </>
      )}
      <div className="lined">
        <h3>
          <Database size={17} />
          我的战绩 · {games.length - pending.length} 局
        </h3>
        <button
          className="link"
          onClick={() => {
            setSample(!sample)
            done()
          }}
        >
          {sample ? '切到我的战绩' : '查看演示数据'} <ArrowRight size={15} />
        </button>
      </div>
      <div className="actions">
        <button disabled={busy} onClick={() => file.current?.click()}>
          <FolderInput size={17} />
          导入战绩
        </button>
        <button disabled={!games.length} onClick={() => download(games)}>
          <Download size={17} />
          导出我的战绩
        </button>
      </div>
      {native && (
        <div className="actions sharing">
          <button
            disabled={busy || !games.some((g) => !g.pending)}
            onClick={() => run(share)}
          >
            <Download size={17} />
            生成离线分享页 · HTML
          </button>
        </div>
      )}
      <input
        hidden
        ref={file}
        type="file"
        accept=".json"
        multiple
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files || [])
          e.currentTarget.value = ''
          if (!files.length) return
          run(async () => {
            if (files.reduce((sum, f) => sum + f.size, 0) > 48 * 1024 * 1024)
              throw Error('所选文件合计不能大于 48 MB')
            const list: Game[] = []
            let skipped = 0
            for (const f of files) {
              let data: unknown
              try {
                data = JSON.parse(await f.text())
              } catch {
                throw Error(f.name + ' 无法读取，请选择看板导出的 JSON 文件')
              }
              const backup = readBackup(data)
              if (!backup || backup.games.some((g) => g.source === 'demo'))
                throw Error(f.name + ' 不是有效的看板战绩备份')
              list.push(...backup.games)
              skipped += backup.legacy.length
            }
            if (list.length > 10000)
              throw Error('一次最多导入 10000 条，请分批选择文件')
            if (!list.length)
              throw Error('没有符合条件的战绩，普通极地大乱斗不计入统计')
            const count = await act('import', { games: list })
            say(
              '已更新 ' +
                count +
                ' 局，重复战绩已跳过。' +
                (skipped ? '已排除 ' + skipped + ' 局普通极地大乱斗。' : ''),
            )
          })
        }}
      />
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <p className="note">
        可以同时选择多位朋友导出的 JSON 备份，重复对局会自动跳过。
        {native ? '分享页只包含已计分的对局，朋友用浏览器打开即可查看。' : ''}
        文件含玩家 ID 和战绩，请只分享给同意参与的好友。
      </p>
      {native && status.update && (
        <section className="app-update">
          <div className="lined">
            <h3>
              <RefreshCw size={17} />
              助手更新 <small>{status.update.current}</small>
            </h3>
            <label className="auto-switch">
              <input
                type="checkbox"
                checked={status.update.auto}
                disabled={busy || status.update.phase === 'installing'}
                onChange={() =>
                  run(() =>
                    ledger.update(status.update?.auto ? 'disable' : 'enable'),
                  )
                }
              />
              自动更新
            </label>
          </div>
          <div className="update-info">
            <span
              aria-live="polite"
              className={status.update.phase === 'error' ? 'rise' : ''}
            >
              {status.update.message || '仅安装通过签名验证的 GitHub 正式版'}
              {status.update.phase === 'downloading' &&
                ' · ' + (status.update.progress ?? 0) + '%'}
            </span>
            <button
              className="link"
              disabled={
                busy ||
                ['checking', 'downloading', 'waiting', 'installing'].includes(
                  status.update.phase,
                )
              }
              onClick={() => run(() => ledger.update('check'))}
            >
              检查并更新
            </button>
          </div>
          <p className="note">
            仅从 GitHub Releases
            获取正式版。关闭弹窗后，助手会在空闲时自动安装并重启，保留本机战绩。
          </p>
        </section>
      )}
    </div>
  )
}
export function Details({
  game,
  profiles,
  ledger,
  pick,
  close,
}: {
  game: Game
  profiles: Profile[]
  ledger: Ledger
  pick: (n: string) => void
  close: () => void
}) {
  const [deleting, del] = useState(false),
    [err, say] = useState('')
  const [view, switchView] = useState('战绩总览')
  const keys = comparableMetrics(game)
  const breakdown = view === '身价拆分'
  const raw = view === '贡献数据'
  const columns = raw
    ? keys.map((k) => metrics[k].label)
    : breakdown
      ? ['胜负', '参战生存', '专项修正', '个人合计', '涨跌']
      : ['击杀 / 死亡 / 助攻', '评分', '潜力', '身价', '涨跌']
  async function change(winner?: number) {
    try {
      await ledger.act(winner ? 'confirm' : 'remove', { id: game.id, winner })
      if (winner) ledger.setSample(false)
      close()
    } catch (e) {
      say((e as Error).message)
    }
  }
  return (
    <div className="details">
      <p className="muted match-meta">
        <span className="gold">
          {sizeLabel(game)} · 人数系数 ×{weightLabel(sizeOf(game))}
        </span>
        <span>{date(game.time, true)}</span>
        <span>{clock(game.duration)}</span>
        <span>
          {game.source === 'demo'
            ? '演示数据'
            : game.source === 'sgp'
              ? '大区历史'
              : game.source === 'lcu'
                ? '客户端历史'
                : '对局采集'}
        </span>
        <span>{game.frames?.length || 0} 次采样</span>
      </p>
      {game.pending && (
        <p className="notice">
          暂未计入排行。请核对是否为自定义峡谷或海克斯内战，确认胜方后即可计入。
        </p>
      )}
      {!game.pending && (
        <>
          <div className="tabs detail-tabs">
            {['战绩总览', '身价拆分', ...(keys.length ? ['贡献数据'] : [])].map(
              (label) => (
                <button
                  key={label}
                  aria-pressed={view === label}
                  onClick={() => switchView(label)}
                >
                  {label}
                </button>
              ),
            )}
          </div>
          {breakdown && (
            <p className="calculation-note">
              涨跌 = 胜负 + 参战生存 + 专项修正。已计入人数系数。
              {keys.length
                ? '小字标出个人强项，修正分取决于该项领先队均的幅度。'
                : '这局只有 KDA 可用，不作专项修正。'}
            </p>
          )}
          {raw && (
            <p className="calculation-note">
              只列出全场数据齐全且有贡献的项目。金色数字表示该项在本队最高，治疗和护盾仅统计对队友的贡献。
            </p>
          )}
        </>
      )}
      <div
        className={
          raw ? 'raw-table' : breakdown ? 'breakdown-table' : 'result-table'
        }
      >
        {([1, 2] as const).map((side) => {
          const team = roster(game, side)
          return (
            <section
              className="team"
              key={side}
              style={raw ? { minWidth: 136 + keys.length * 74 } : undefined}
            >
              <h3 className={side === 1 ? 'blue' : 'rise'}>
                {side === 1 ? '蓝色方' : '红色方'}
                {' · '}
                {team.reduce((s, p) => s + p.k, 0)} 杀{' '}
                {game.winner === side && <span>胜利</span>}
              </h3>
              <div className="detail-row labels">
                <span>玩家 / 英雄</span>
                {columns.map((c) => (
                  <span key={c}>{c}</span>
                ))}
              </div>
              {team.map((p) => {
                const bar = profiles
                  .find((s) => s.name === p.name)
                  ?.history.find((b) => b.game.id === game.id)
                return (
                  <button
                    className="detail-row"
                    key={p.name}
                    disabled={!bar}
                    onClick={() => pick(p.name)}
                    title={
                      bar
                        ? '胜负 ' + sign(bar.team) + '，个人 ' + sign(bar.perf)
                        : p.name
                    }
                  >
                    <span className="identity">
                      <Icon id={p.hero} size={30} />
                      <span>
                        {p.name}
                        <small>{champion(p.hero)}</small>
                      </span>
                    </span>
                    {raw ? (
                      keys.map((k) => {
                        const value = p.metrics![k]!
                        const best =
                          value > 0 &&
                          team.every((q) => q.metrics![k]! <= value)
                        return (
                          <span key={k} className={best ? 'gold' : ''}>
                            {fmt(value)}
                          </span>
                        )
                      })
                    ) : (
                      <>
                        {breakdown && bar ? (
                          <>
                            <span className={tone(bar.team)}>
                              {sign(bar.team)}
                            </span>
                            <span className={tone(bar.combat)}>
                              {sign(bar.combat)}
                            </span>
                            <span className={tone(bar.extra)}>
                              {keys.length ? sign(bar.extra) : '—'}
                              {bar.specialty && (
                                <small>{metrics[bar.specialty].label}</small>
                              )}
                            </span>
                            <b className={tone(bar.perf)}>{sign(bar.perf)}</b>
                          </>
                        ) : (
                          <>
                            <span>
                              {p.k} / {p.d} / {p.a}
                            </span>
                            <span>{bar?.score ?? '—'}</span>
                            <span>{bar?.potential ?? '—'}</span>
                            <span>{bar ? fmt(bar.close) : '—'}</span>
                          </>
                        )}
                        <b className={tone(bar ? bar.close - bar.open : 0)}>
                          {bar ? sign(bar.close - bar.open) : '—'}
                        </b>
                      </>
                    )}
                  </button>
                )
              })}
            </section>
          )
        })}
      </div>
      {!shared && game.source !== 'demo' && (
        <div className="actions">
          {deleting ? (
            <>
              <button onClick={() => del(false)}>取消</button>
              <button className="danger" onClick={() => change()}>
                确认从本机移除
              </button>
            </>
          ) : (
            <>
              <button onClick={() => del(true)}>
                <Trash2 size={15} />
                移除
              </button>
              {game.pending &&
                [1, 2].map((n) => (
                  <button
                    className={n === 1 ? 'blue' : 'rise'}
                    key={n}
                    onClick={() => change(n)}
                  >
                    <Check size={16} />
                    {n === 1 ? '蓝方胜' : '红方胜'}
                  </button>
                ))}
            </>
          )}
        </div>
      )}
      {err && <p role="alert">{err}</p>}
    </div>
  )
}
