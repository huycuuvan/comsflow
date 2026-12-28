import { useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CHANNEL_LABEL, fmtDate, fmtNum, fmtVnd, shiftIso } from '../../lib/format'
import type { ChannelSummary, Overview } from './OverviewValues'
import { Card, Empty } from '../ui'

const metrics = [
  { id: 'gmv', title: 'Doanh thu', color: '#247378' },
  { id: 'orders', title: 'Đơn hàng', color: '#e96815' },
  { id: 'profit', title: 'Lợi nhuận gốc', color: '#059669' },
] as const
type Unit = 'Ngày' | 'Tuần' | 'Tháng'
type Values = { gmv: number; orders: number; profit: number }
const small = (value: number) => {
  const n = Math.abs(value)
  const [div, suffix] = n >= 1e9 ? [1e9, ' tỷ'] : n >= 1e6 ? [1e6, ' tr'] : n >= 1000 ? [1000, 'k'] : [1, '']
  return (value / div).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + suffix
}

function groups(data: Overview, channels: ChannelSummary[], unit: Unit) {
  const incomplete = channels.some(c => c.ads_incomplete)
  const rows = channels.map(({ channel }) => [channel, new Map(data.reports[channel].daily.map((d) => [d.date, d]))] as const)
  const buckets = new Map<string, { start: string; end: string; byChannel: Map<string, Values> }>()
  for (let date = data.from, i = 0; date <= data.to; date = shiftIso(date, 1), i++) {
    const key = unit === 'Tháng' ? date.slice(0, 7) : unit === 'Tuần' ? String(Math.floor(i / 7)) : date
    const bucket = buckets.get(key) ?? { start: date, end: date, byChannel: new Map<string, Values>() }
    bucket.end = date
    for (const [ch, index] of rows) {
      const d = index.get(date)
      if (!d) continue
      const v = bucket.byChannel.get(ch) ?? { gmv: 0, orders: 0, profit: 0 }
      v.gmv += Number(d.gmv ?? d.revenue)
      v.orders += Number(d.orderCount ?? d.orders)
      v.profit += Number(d.profitAfter ?? d.profit ?? d.profit_before_allocation)
      bucket.byChannel.set(ch, v)
    }
    buckets.set(key, bucket)
  }
  return Array.from(buckets.values(), ({ start, end, byChannel }) => {
    const sum = (key: keyof Values) => byChannel.size ? [...byChannel.values()].reduce((a, v) => a + v[key], 0) : null
    return { start, range: fmtDate(start) + (start === end ? '' : ' – ' + fmtDate(end)), byChannel,
      gmv: sum('gmv'), orders: sum('orders'), profit: incomplete ? null : sum('profit') }
  })
}

export default function OverviewTrend({ data, channels }: { data: Overview; channels: ChannelSummary[] }) {
  const [unit, setUnit] = useState<Unit>('Ngày')
  const [selected, setSelected] = useState<number | null>(null)
  const [shown, setShown] = useState({ gmv: true, orders: true, profit: true })
  const points = groups(data, channels, unit)
  const hasRows = points.some((p) => p.byChannel.size)
  const chosen = selected == null ? null : points[selected]
  return <Card title="Xu hướng kinh doanh" actions={<div className="flex rounded-lg bg-ink-50 p-1">
    {(['Ngày', 'Tuần', 'Tháng'] as const).map((u) => <button key={u} aria-pressed={unit === u}
      onClick={() => { setSelected(null); setUnit(u) }}
      className={'rounded-md px-3 py-1.5 text-xs font-semibold ' + (unit === u ? 'bg-white text-brand-700 shadow-sm' : 'text-ink-500')}>{u}</button>)}
  </div>}>
    <div className="mb-4 flex flex-wrap gap-x-4 gap-y-2">
      {metrics.map(({ id, title, color }) => <button key={id} aria-pressed={shown[id]} disabled={shown[id] && Object.values(shown).filter(Boolean).length === 1}
        className={'flex items-center gap-1.5 text-xs font-medium ' + (!shown[id] ? 'text-ink-400 line-through' : 'text-ink-700')}
        onClick={() => setShown({ ...shown, [id]: !shown[id] })}>
        <span className="size-2.5 rounded-sm" style={{ background: shown[id] ? color : '#d1d5db' }} />{title}</button>)}
    </div>
    {!hasRows ? <Empty>Chưa có dữ liệu trong kỳ này.</Empty> : <>
      <div className="h-60 cursor-pointer">
        <ResponsiveContainer>
          <ComposedChart data={points} margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            onClick={(state) => { if (state.activeTooltipIndex != null) setSelected(Number(state.activeTooltipIndex)) }}>
            <defs><linearGradient id="overview-bars" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#227178" /><stop offset="100%" stopColor="#9bd6ce" />
            </linearGradient></defs>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="start" tickFormatter={(s: string) => unit === 'Tháng' ? fmtDate(s).slice(3) : fmtDate(s).slice(0, 5)} minTickGap={18} tickLine={false} />
            <YAxis width={54} hide={!shown.gmv && !shown.profit} tickFormatter={small} axisLine={false} tickLine={false} />
            <YAxis yAxisId="orders" orientation="right" width={34} hide={!shown.orders} tickFormatter={small} allowDecimals={false} axisLine={false} tickLine={false} />
            <ReferenceLine y={0} stroke="#c8d7d8" />
            <Tooltip content={({ active, label }) => {
              const row = points.find((p) => p.start === label)
              if (!active || !row) return null
              return <div className="space-y-2 rounded-lg border border-ink-100 bg-white p-3 text-xs shadow-lg">
                <b>{row.range}</b>
                {metrics.filter((m) => shown[m.id]).map(({ id, title }) => <div key={id} className="flex justify-between gap-3">{title}<b>{id === 'orders' ? fmtNum(row[id]) : fmtVnd(row[id])}</b></div>)}
                <div>{row.byChannel.size}/{channels.length} kênh có dữ liệu</div>
              </div>
            }} />
            {shown.gmv && <Bar dataKey="gmv" fill="url(#overview-bars)" radius={[4, 4, 0, 0]} maxBarSize={50} />}
            {shown.profit && <Line dataKey="profit" type="monotone" stroke="#007954" strokeWidth={3} dot={{ r: 2, fill: 'white' }} />}
            {shown.orders && <Line dataKey="orders" type="monotone" yAxisId="orders" stroke="#e96815" strokeWidth={2.5} dot={{ r: 2, fill: 'white' }} />}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-500">Lợi nhuận trước chi phí bổ sung{unit === 'Tuần' ? ' · Mỗi 7 ngày từ đầu kỳ' : ''}</p>
        <select aria-label="Xem chi tiết khoảng thời gian" className="w-auto! max-w-full text-xs!" value={selected ?? ''} onChange={(e) => setSelected(e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">Xem chi tiết theo kênh</option>
          {points.map((p, i) => <option key={p.start} value={i}>{p.range}</option>)}
        </select>
      </div>
      {chosen && <div className="mt-3 space-y-2 rounded-xl bg-ink-50 p-3 text-xs">{channels.map(({ channel, ads_incomplete }) => {
        const value = chosen.byChannel.get(channel)
        return <div key={channel} className="flex flex-wrap justify-between gap-1"><b>{CHANNEL_LABEL[channel]}</b>
          {value ? <span>{fmtVnd(value.gmv)} · {fmtNum(value.orders)} đơn · LN {fmtVnd(ads_incomplete ? null : value.profit)}</span> : 'Chưa có dữ liệu'}</div>
      })}</div>}
    </>}
  </Card>
}
