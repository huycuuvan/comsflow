import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Area, AreaChart, Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtPct, fmtVnd, shiftIso } from '../../lib/format'
import type { TiktokReport } from '../tiktok-types'
import { Card, Empty } from '../ui'
import ProductRanking from './ProductRanking'

export type ProductLine = { date: string; order: string; sku: string; qty: number | null; revenue: number; settle: number; cogs: number }
export type Product = {
  code: string; manual: boolean; orders: number; orderShare: number; qty: number | null; revenue: number
  fees: number; tax: number; ads: number | null; ops: number | null; cogs: number | null; profit: number | null; lines: ProductLine[]
}
export type Day = { date: string; revenue: number; orders: number; profit: number | null }
export type Analysis = {
  products: Product[]; orders: number; trend: Day[]; ready: boolean; pending: boolean
  expenses: { name: string; kind: string; amount: number }[]
}
export type DetailedReport = TiktokReport & { productAnalysis?: Analysis }

const metrics = [
  { id: 'revenue', name: 'Doanh thu thuần', color: '#276368' },
  { id: 'orders', name: 'Đơn hàng', color: '#e37330' },
  { id: 'profit', name: 'Lợi nhuận', color: '#039269' },
] as const
type Metric = typeof metrics[number]['id']
type Unit = 'day' | 'week' | 'month'
const short = (n: number) => new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 }).format(n)
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

function groupDays(rows: Day[], start: string, end: string, unit: Unit, alignTo = start) {
  const dates = new Map(rows.map((row) => [row.date, row]))
  const grouped = new Map<string, Day>()
  const points = []
  for (let date = start; date <= end; date = shiftIso(date, 1)) {
    // Match prior periods by elapsed days even when the month boundaries differ.
    const aligned = alignTo === start ? date : shiftIso(alignTo, daysBetween(start, date))
    const key = unit === 'month' ? aligned.slice(0, 7) : unit === 'week' ? shiftIso(start, Math.floor(daysBetween(start, date) / 7) * 7) : date
    const row = dates.get(date)
    if (!grouped.has(key)) {
      grouped.set(key, { date, revenue: 0, orders: 0, profit: 0 })
      points.push({ key, count: 0, end: date })
    }
    const point = points[points.length - 1]
    point.end = date
    if (!row) continue
    point.count++
    const g = grouped.get(key)!
    g.revenue += row.revenue
    g.orders += row.orders
    g.profit = g.profit == null || row.profit == null ? null : g.profit + row.profit
  }
  return points.map(({ key, end, count }) => {
    const row = grouped.get(key)!
    const label = unit === 'month' ? key.slice(5) + '/' + key.slice(0, 4) : fmtDate(row.date).slice(0, 5)
    return { label, range: fmtDate(row.date) + (end === row.date ? '' : ' – ' + fmtDate(end)), count,
      revenue: count ? row.revenue : null, orders: count ? row.orders : null, profit: count ? row.profit : null }
  })
}

function values(rows: Day[]) {
  if (!rows.length) return []
  const revenue = rows.reduce((n, r) => n + r.revenue, 0)
  const orders = rows.reduce((n, r) => n + r.orders, 0)
  const profit = rows.some((r) => r.profit == null) ? null : rows.reduce((n, r) => n + (r.profit ?? 0), 0)
  const margin = revenue > 0 && profit != null ? profit / revenue : null
  return [revenue, orders, profit, orders ? revenue / orders : null, margin, margin == null ? null : 1 - margin]
}

function Kpis({ rows, previous }: { rows: Day[]; previous: Day[] }) {
  const now = values(rows)
  const before = values(previous)
  const series = rows.map((r) => values([r]))
  return (
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 md:gap-3 xl:grid-cols-6">
      {['Doanh thu thuần', 'Đơn hàng', 'Lợi nhuận', 'Giá trị đơn TB', 'Biên lợi nhuận', 'Tỷ lệ chi phí'].map((name, i) => {
        const n = now[i], old = before[i]
        const difference = n == null || old == null || (i < 4 && !old) ? null : i >= 4 ? n - old : (n - old) / Math.abs(old)
        const color = metrics[i % 3].color
        return (
          <div key={name} className="min-w-0 rounded-xl border border-ink-100 bg-white p-3 shadow-sm">
            <p className="text-xs font-medium text-ink-600">{name}</p>
            <p className="mt-1 break-words text-sm font-bold tabular-nums sm:text-base 2xl:text-lg">{i >= 4 ? fmtPct(n, 2) : i === 1 ? fmtNum(n) : fmtVnd(n)}</p>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
              {difference == null ? <span className="text-xs text-ink-500">{n == null ? 'Thiếu dữ liệu' : 'Chưa có mốc'}</span> :
                <span className={'text-xs font-semibold ' + (difference === 0 ? 'text-ink-500' : (difference > 0) !== (i === 5) ? 'text-emerald-700' : 'text-red-700')}>
                  {difference > 0 ? '+' : ''}{i >= 4 ? (difference * 100).toFixed(1).replace('.', ',') + ' đ.%' : fmtPct(difference)}
                </span>}
              {series.length > 1 && n != null && <div aria-hidden className="h-7 w-16">
                <ResponsiveContainer><AreaChart data={series.map((s) => ({ v: s[i] }))}>
                  <YAxis hide domain={['dataMin', 'dataMax']} /><Area type="monotone" dataKey="v" stroke={color} fill={color} fillOpacity={0.12} isAnimationActive={false} />
                </AreaChart></ResponsiveContainer>
              </div>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export default function TikTokTrendChart({ data }: { data: DetailedReport }) {
  const [unit, setUnit] = useState<Unit>('day')
  const [compare, setCompare] = useState(false)
  const [shown, setShown] = useState<Record<Metric, boolean>>({ revenue: true, orders: true, profit: true })
  const analysis = data.productAnalysis
  const end = data.to
  const length = daysBetween(data.from, end) + 1
  const lastFrom = shiftIso(data.from, -length)
  const lastTo = shiftIso(data.from, -1)
  const previous = useQuery({ queryKey: ['tiktok', 'report', lastFrom, lastTo, 'automatic'], enabled: length > 0 && !!analysis?.trend.length,
    queryFn: () => get<DetailedReport>('/pnl/tiktok', { date_from: lastFrom, date_to: lastTo, automatic_only: true }) })
  if (!analysis) return <Empty>Chưa tải được dữ liệu phân tích sản phẩm.</Empty>
  const old = previous.data?.productAnalysis
  const prior = groupDays(old?.trend ?? [], lastFrom, lastTo, unit, data.from)
  const points = groupDays(analysis.trend, data.from, end, unit).map((d, i) => ({
    ...d, priorRevenue: prior[i]?.revenue, priorOrders: prior[i]?.orders, priorProfit: prior[i]?.profit,
  }))
  const showComparison = compare && !!old?.trend.length
  return (
    <section className="space-y-4" aria-label="Hiệu quả kinh doanh TikTok">
      <Kpis rows={analysis.trend} previous={old?.trend ?? []} />
      <Card title="Doanh thu, đơn hàng và lợi nhuận"
        description={length > 0 ? `${analysis.trend.length}/${length} ngày có dữ liệu · Kỳ trước ${fmtDate(lastFrom)} – ${fmtDate(lastTo)}${old ? ' · ' + old.trend.length + '/' + length + ' ngày có dữ liệu' : ''}` : 'Kỳ đã chọn nằm trong tương lai'}
        actions={<div className="flex flex-wrap gap-1 rounded-lg bg-ink-50 p-1">
          {([['day', 'Ngày'], ['week', 'Tuần'], ['month', 'Tháng']] as const).map(([key, name]) =>
            <button type="button" key={key} aria-pressed={unit === key} onClick={() => setUnit(key)}
              className={'rounded-md px-3 py-2 text-xs font-semibold ' + (unit === key ? 'bg-white text-teal-800 shadow-sm' : 'text-ink-500')}>{name}</button>)}
        </div>}>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            {metrics.map((m) => <button key={m.id} type="button" aria-pressed={shown[m.id]}
              onClick={() => { if (!shown[m.id] || Object.values(shown).filter(Boolean).length > 1) setShown({ ...shown, [m.id]: !shown[m.id] }) }}
              className={'flex items-center gap-1.5 rounded-full border border-ink-100 px-2.5 py-1.5 text-xs ' + (shown[m.id] ? 'text-ink-800' : 'text-ink-400 line-through')}>
              <span className={m.id === 'revenue' ? 'h-3 w-2 rounded-sm' : 'h-1 w-3 rounded-full'} style={{ background: m.color }} />{m.name}
            </button>)}
          </div>
          <label className="flex items-center gap-2 text-xs text-ink-600">
            <input type="checkbox" checked={showComparison} disabled={!old?.trend.length} onChange={(e) => setCompare(e.target.checked)} />
            {previous.isError ? 'Không tải được kỳ trước' : previous.isLoading ? 'Đang tải kỳ trước…' : old?.trend.length ? 'So sánh kỳ trước' : 'Kỳ trước chưa có dữ liệu'}
          </label>
        </div>
        {!analysis.trend.length ? <Empty>Chưa có doanh thu trong kỳ đã chọn.</Empty> : (
          <div className="h-72 min-w-0 sm:h-80">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 8, left: 0, right: 0 }}>
                <defs><linearGradient id="tkProfit" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#10b981" stopOpacity={0.22} /><stop offset="100%" stopColor="#10b981" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid vertical={false} stroke="#e7ebed" strokeDasharray="4 4" />
                <XAxis dataKey="range" tickFormatter={(range) => points.find((p) => p.range === range)?.label ?? range} fontSize={11} minTickGap={14} tickLine={false} axisLine={false} />
                <YAxis yAxisId="cash" width={52} tickFormatter={short} fontSize={11} tickLine={false} axisLine={false} />
                <YAxis yAxisId="orders" orientation="right" hide={!shown.orders} width={40} allowDecimals={false} tickFormatter={short} fontSize={11} tickLine={false} axisLine={false} />
                <ReferenceLine yAxisId="cash" y={0} stroke="#a4b8ba" />
                <Tooltip cursor={{ fill: '#edf4f4', fillOpacity: 0.6 }} content={({ active, label }) => {
                  const i = points.findIndex((d) => d.range === label)
                  if (!active || i < 0) return null
                  return <div className="max-w-[230px] rounded-lg border border-ink-100 bg-white p-3 text-xs shadow-lg">
                    {[points[i], ...(showComparison && prior[i] ? [prior[i]] : [])].map((row) => <div key={row.range} className="mb-1.5 space-y-1">
                      <b>{row.range}</b>
                      {!row.count ? <p>Thiếu dữ liệu</p> : metrics.filter((m) => shown[m.id]).map((m) =>
                        <p key={m.id} className="flex justify-between gap-3"><span>{m.name}</span><b>{m.id === 'orders' ? fmtNum(row.orders) : fmtVnd(row[m.id])}</b></p>)}
                    </div>)}
                  </div>
                }} />
                {shown.revenue && <Bar yAxisId="cash" dataKey="revenue" fill="#276368" fillOpacity={0.66} radius={[4, 4, 0, 0]} maxBarSize={42} />}
                {shown.profit && <Area yAxisId="cash" type="monotone" dataKey="profit" fill="url(#tkProfit)" stroke="#00704f" strokeWidth={3} dot={{ r: 3, fill: "#fff" }} />}
                {shown.orders && <Line yAxisId="orders" type="monotone" dataKey="orders" stroke="#e37330" strokeWidth={2.5} dot={{ r: 2.5 }} />}
                {showComparison && metrics.filter((m) => shown[m.id]).map((m) => (
                  <Line key={m.id} yAxisId={m.id === 'orders' ? 'orders' : 'cash'} dataKey={'prior' + m.id[0].toUpperCase() + m.id.slice(1)} type="monotone" stroke={m.color} strokeDasharray="5 5" dot={points.length === 1} strokeOpacity={0.7} />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="mt-3 text-xs leading-5 text-ink-500">Trái · VND &nbsp; / &nbsp; Phải · Số đơn. {showComparison && 'Nét đứt là kỳ trước. '}
          {unit === 'week' && 'Nhóm 7 ngày từ đầu kỳ. '}{unit === 'month' && 'Theo tháng lịch. '}
          Lợi nhuận sau phân bổ và dự phòng thuế theo cài đặt. Ngày thiếu dữ liệu để trống.</p>
      </Card>
      <ProductRanking current={analysis} previous={old} />
    </section>
  )
}
