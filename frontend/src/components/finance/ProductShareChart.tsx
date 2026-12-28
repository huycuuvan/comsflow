import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import type { Product } from './TikTokTrendChart'

type Metric = 'revenue' | 'orderShare' | 'profit'
type Props = {
  metric: Metric; products: Product[]; colors: Map<string, string>
  onSelect: (item: Product) => void; onGroup: (title: string, items: Product[]) => void
}
const titles = { revenue: 'Doanh thu thuần', orderShare: 'Đơn hàng', profit: 'Lợi nhuận dương' }
export default function ProductShareChart({ metric, products, colors, onSelect, onGroup }: Props) {
  const format = (n: number) => metric === 'orderShare' ? n.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + ' đơn' : fmtVnd(n)
  const positive = products.filter((p) => (p[metric] ?? 0) > 0).sort((a, b) => b[metric]! - a[metric]!)
  const losses = products.filter((p) => p.profit != null && p.profit < 0)
  const sum = (rows: Product[]) => rows.reduce((s, p) => s + (p[metric] ?? 0), 0)
  const total = sum(positive)
  const entries = positive.slice(0, 5).map((p) => ({
    name: p.code, amount: p[metric]!, color: colors.get(p.code), open: () => onSelect(p),
  }))
  const rest = positive.slice(5)
  if (rest.length) entries.push({
    name: 'Khác (' + rest.length + ')', amount: sum(rest), color: '#a1acb8', open: () => onGroup(titles[metric] + ' · Nhóm khác', rest),
  })
  return (
    <article className="min-w-0 rounded-xl border border-ink-100 bg-white p-4 shadow-sm">
      <h3 className="font-semibold">{titles[metric]}</h3>
      <p className="mt-1 text-xs text-ink-500">{positive.length ? fmtNum(positive.length) + ' nhóm · ' + format(total) : 'Chưa có tỷ trọng'}</p>
      <div className="relative h-44">
        {total > 0 ? (
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie data={entries} dataKey="amount" nameKey="name" innerRadius="63%" outerRadius="94%" paddingAngle={entries.length > 1 ? 2 : 0}
                startAngle={90} endAngle={-270} stroke="none" isAnimationActive={false} onClick={(_, i) => entries[i]?.open()}>
                {entries.map((e, i) => <Cell key={i} fill={e.color} cursor="pointer" />)}
              </Pie>
              <Tooltip wrapperStyle={{ zIndex: 5 }} formatter={(value) => format(Number(value)) + ' · ' + fmtPct(Number(value) / total)} />
            </PieChart>
          </ResponsiveContainer>
        ) : <div className="absolute inset-0 m-auto size-36 rounded-full border-[21px] border-ink-50" />}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="max-w-24 truncate text-xs text-ink-500">{entries[0]?.name ?? 'Chờ dữ liệu'}</span>
          <strong className="text-lg">{total ? fmtPct(entries[0].amount / total) : '—'}</strong>
        </div>
      </div>
      {entries.map((entry, i) => (
        <button key={i} type="button" className="flex w-full items-center gap-2 rounded-md px-1 py-2 text-left text-xs hover:bg-ink-50" onClick={entry.open}>
          <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="min-w-0 flex-1 truncate font-medium" title={entry.name}>{entry.name}</span>
          <span className="text-ink-500">{format(entry.amount)}</span>
          <b className="w-12 text-right tabular-nums">{fmtPct(entry.amount / total)}</b>
        </button>
      ))}
      {!entries.length && <p className="text-center text-xs text-ink-500">{metric === 'profit' && losses.length ? 'Không có mã lãi.' : 'Chưa đủ dữ liệu để tính.'}</p>}
      {metric === 'profit' && losses.length > 0 && (
        <button type="button" onClick={() => onGroup('Các mã đang lỗ', losses)} className="mt-2 w-full rounded-lg bg-red-50 p-2 text-xs font-medium text-red-700">
          {losses.length} nhóm lỗ · {fmtVnd(sum(losses))} →
        </button>
      )}
    </article>
  )
}
