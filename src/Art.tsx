import data from './champs.json'
import { Crown } from 'lucide-react'
const pictures = import.meta.glob<string>('./assets/portraits/*.png', {
  eager: true,
  import: 'default',
})
const banners = import.meta.glob<string>('./assets/splash/*.jpg', {
  eager: true,
  import: 'default',
})
const roster = new Map(Object.entries(data))
export const champion = (id: string) => roster.get(id)?.title || id
export function portrait(id: string) {
  return pictures['./assets/portraits/' + id + '.png']
}
export function splash(id: string) {
  return banners['./assets/splash/' + id + '.jpg']
}
export function Icon({ id, size = 36 }: { id: string; size?: number }) {
  return (
    <span
      className="portrait"
      style={{ width: size, height: size }}
      title={champion(id)}
    >
      {portrait(id) ? (
        <img alt={champion(id)} src={portrait(id)} />
      ) : (
        id.slice(0, 1)
      )}
    </span>
  )
}
export function Place({ n }: { n: number }) {
  return n <= 3 ? (
    <span className={'medal m' + n} aria-label={'第 ' + n + ' 名'}>
      <svg viewBox="0 0 28 32" fill="currentColor">
        <path d="M2 6L8 9 14 3 20 9 26 6 23 22 14 29 5 22Z" opacity=".22" />
        <path
          d="M2 6L8 9 14 3 20 9 26 6 23 22 14 29 5 22Z"
          strokeWidth="1.5"
          stroke="currentColor"
          fill="none"
        />
        <path d="M4 18l10 7 10-7-1 4-9 7-9-7z" />
      </svg>
      <strong>{n}</strong>
    </span>
  ) : (
    <span className="position">{n}</span>
  )
}
export const colors = [
  '#f7cc7f',
  '#60baff',
  '#bc99ff',
  '#44d6af',
  '#fe8993',
  '#ffac69',
  '#cbec75',
  '#e48ef5',
  '#a1bed3',
  '#fff',
]
export function Logo() {
  return (
    <div className="logo">
      <svg
        width="45"
        height="44"
        viewBox="0 0 48 46"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="metal" x2="0" y2="1">
            <stop stopColor="#ffedbd" />
            <stop offset=".65" stopColor="#e9bc67" />
            <stop offset="1" stopColor="#a87939" />
          </linearGradient>
        </defs>
        <path
          fill="url(#metal)"
          d="M24 1l5.6 8.3L24 26l-5.6-16.7zM0 6l15 6 9 23 9-23 15-6-8 11-5.5 1.3L24 45 13.5 18.3 8 17zm4 13 8.4 3L18 36zm40 0-8.4 3L30 36z"
        />
      </svg>
      <div>
        峡谷身价<small>RIFT INDEX</small>
      </div>
    </div>
  )
}
export function RankTag({ n }: { n: number }) {
  return (
    <span className="tag">
      <Crown size={14} strokeWidth={2} /> 排名 #{n}
    </span>
  )
}
