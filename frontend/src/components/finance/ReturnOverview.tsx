import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtNum, fmtPct, fmtVnd, shiftIso } from '../../lib/format'
import { Card, Empty } from '../ui'
import { affected, affectedRateAvailable, caption, colors, denominator, group, kinds, metrics, metricSummary, orderCount, rate, resolvedDeliveries, total, type Entry, type Metric, type View } from './ReturnTypes'

const accents = { delivered: 'bg-orange-100 text-orange-900', resolved: 'bg-rose-100 text-rose-900', day: 'bg-amber-100 text-amber-900' }

export function RateCard({ data, metric, open }: Pick<View, 'data' | 'open'> & { metric: Metric }) {
  const { title, rows, count, ratio, note } = metricSummary(data, metric)
  return <button className="min-w-0 rounded-xl border border-white/10 bg-white/10 p-3 text-left last:col-span-2 enabled:hover:bg-white/20 sm:last:col-auto"
    disabled={!rows.length} onClick={() => open({ title, rows })}>
    <span className="text-xs text-teal-50">{title} {!!rows.length && '↗'}</span>
    <span className="my-1 flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
      <strong className="text-2xl">{fmtNum(count)}</strong>
      {data.basis === 'placed' && <b className={'rounded-full px-2 py-1 text-xs ' + (ratio == null ? 'bg-white/10' : accents[metric])}>
        {fmtPct(ratio, 2)}
      </b>}
    </span>
    <span className="block text-xs leading-5 text-teal-100">{note}</span>
  </button>
}

export function RateHeader({ data, metric, open, children }: Pick<View, 'data' | 'open'> & { metric: Metric; children: React.ReactNode }) {
  if (data.basis !== 'placed') return null
  return <div className="grid items-center gap-3 rounded-2xl bg-gradient-to-br from-[#102f36] to-[#107667] p-3 text-white sm:grid-cols-[15rem_1fr] sm:gap-5">
    <RateCard data={data} metric={metric} open={open} />
    <p className="text-xs leading-5 text-teal-50 sm:pr-4">{children}</p>
  </div>
}

export function Metrics({ items, open }: { items: [string, Entry[], string?, string?][]; open: View['open'] }) {
  return <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
    {items.map(([title, rows, value, note], i) => <button key={title} disabled={!rows.length} onClick={() => open({ title, rows })}
      className="min-w-0 rounded-xl border border-ink-100 bg-white p-3 text-left shadow-sm transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-md sm:p-4">
      <span className="flex items-center gap-2 text-xs font-medium text-ink-600">
        <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[i] }} />{title}
        {!!rows.length && <span className="ml-auto text-ink-400">↗</span>}
      </span>
      <strong className="my-2 block text-lg tabular-nums text-ink-900 [overflow-wrap:anywhere] sm:text-2xl">{value ?? fmtNum(orderCount(rows))}</strong>
      <span className="block text-xs text-ink-500">{note ?? caption(rows)}</span>
    </button>)}
  </div>
}

export function Breakdown({ title, rows, by, open }: { title: string; rows: Entry[]; by: (r: Entry) => string; open: View['open'] }) {
  const groups = group(rows, by)
  const parts = groups.length > 6 ? [...groups.slice(0, 5), { name: 'Khác', rows: groups.slice(5).flatMap(g => g.rows) }] : groups
  const slices = parts.map(g => ({ ...g, value: g.rows.length }))
  return <Card title={title} description="Theo số lượt · Bấm từng nhóm để xem đơn">
    {!rows.length ? <Empty>Chưa có lượt để phân tích.</Empty> : <div className="flex min-h-56 flex-wrap items-center justify-center gap-4">
      <div className="relative size-40">
        <PieChart width={160} height={160}>
          <Pie data={slices} dataKey="value" innerRadius={53} outerRadius={77} startAngle={90} endAngle={-270} paddingAngle={2}
            onClick={(_, i) => open({ title: slices[i].name, rows: slices[i].rows })}>
            {slices.map((_, i) => <Cell key={i} fill={colors[i]} cursor="pointer" />)}
          </Pie>
        </PieChart>
        <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
          <strong className="text-2xl">{fmtNum(rows.length)}</strong><span className="text-xs text-ink-500">lượt</span>
        </div>
      </div>
      <div className="min-w-[min(100%,170px)] flex-1">
        {slices.map((s, i) => <button key={i} onClick={() => open({ title: s.name, rows: s.rows })}
          className="flex w-full items-center gap-2 rounded-lg px-1 py-2 text-left text-xs hover:bg-ink-50">
          <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: colors[i] }} />
          <span className="line-clamp-2 min-w-0 flex-1 break-words" title={s.name}>{s.name}</span>
          <b>{fmtNum(s.value)}</b><span className="w-12 text-right text-ink-500">{fmtPct(s.value / rows.length)}</span>
        </button>)}
      </div>
    </div>}
  </Card>
}

export function Trend({ data, rows, open, metric }: View & { metric?: Metric }) {
  const days = new Map(group(rows, r => r.day).map(g => [g.name, g.rows]))
  const daily: { day: string; orders: number; ratio: number | null; count: number; entries: Entry[] }[] = []
  const placed = data.basis === 'placed'
  const showRate = metric ? metricSummary(data, metric).ratio != null : affectedRateAvailable(data)
  for (let day = data.from; day <= data.to; day = shiftIso(day, 1)) {
    const entries = days.get(day) ?? []
    const known = metric === 'day' || metric === 'resolved' || entries.length > 0
    daily.push({ day, orders: orderCount(entries), ratio: showRate && known ? rate(data, entries, metric ?? 'day', day) : null,
      count: entries.length, entries })
  }
  const ratio = daily.some(d => d.ratio != null)
  return <Card title={placed ? 'Theo ngày đặt đơn' : 'Theo ngày phát sinh'}
    description={'Cột · Số đơn' + (ratio ? '     /     Đường · Tỷ lệ trên ' + (metric ? metrics[metric].base : 'đơn đặt') + ' của ngày đặt' : '     /     Đường · Số lượt') + ' · Bấm cột xem chi tiết'}>
    {!rows.length ? <Empty>Chưa có dữ liệu trong kỳ này.</Empty> : <div className="h-60">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={daily} margin={{ top: 14, right: 2, bottom: 0, left: 0 }}>
          <defs><linearGradient id="reverseBar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#1c9a8b" /><stop offset="100%" stopColor="#145356" />
          </linearGradient></defs>
          <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="#e5eeed" />
          <XAxis dataKey="day" axisLine={false} tickLine={false} fontSize={11} tickFormatter={d => fmtDate(d).slice(0, 5)} minTickGap={12} />
          <YAxis allowDecimals={false} width={34} axisLine={false} tickLine={false} fontSize={11} />
          <YAxis yAxisId="right" orientation="right" tickFormatter={v => ratio ? fmtPct(v, 0) : fmtNum(v)}
            width={42} axisLine={false} tickLine={false} fontSize={11} />
          <Tooltip cursor={{ fill: '#f4f8f8' }} labelFormatter={d => fmtDate(String(d))}
            formatter={(v, name) => name === 'Tỷ lệ' ? fmtPct(Number(v), 2) : fmtNum(Number(v))} />
          <Bar name="Số đơn" dataKey="orders" fill="url(#reverseBar)" maxBarSize={44} radius={[5, 5, 0, 0]} cursor="pointer"
            onClick={(_, i) => open({ title: fmtDate(daily[i].day), rows: daily[i].entries })} />
          <Line yAxisId="right" name={ratio ? 'Tỷ lệ' : 'Số lượt'} dataKey={ratio ? 'ratio' : 'count'} type="monotone"
            stroke="#f48037" strokeWidth={3} dot={{ r: 3, strokeWidth: 2 }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>}
  </Card>
}

export default function ReturnOverview({ data, rows, open }: View) {
  const active = rows.filter(affected)
  const paid = rows.filter(r => r.paid && r.refund != null)
  const lost = rows.filter(r => r.loss != null)
  const count = denominator(data)
  const hasCases = rows.some(r => r.request)
  const known = active.length > 0
  const ratio = known && affectedRateAvailable(data) ? rate(data, active) : null
  return <>
    <section className="grid gap-5 rounded-2xl bg-gradient-to-br from-[#102f36] via-[#164c4c] to-[#107667] p-5 text-white shadow-sm sm:p-6 lg:grid-cols-[1.05fr_2fr]">
      <button disabled={!active.length} className="text-left" onClick={() => open({ title: 'Đơn bị ảnh hưởng', rows: active })}>
        <span className="text-xs font-semibold uppercase tracking-widest text-teal-100">Đơn bị ảnh hưởng ↗</span>
        <span className="mt-2 flex flex-wrap items-center gap-3">
          <b className="text-4xl">{fmtNum(known ? orderCount(active) : null)}</b>
          {ratio != null && <span className="rounded-full bg-orange-100 px-2.5 py-1 text-sm font-bold text-orange-900">{fmtPct(ratio)}</span>}
        </span>
        <span className="mt-2 block text-xs text-teal-100">{count != null ? 'Trên ' + fmtNum(count) + ' đơn đặt · mọi trạng thái' : 'Theo dữ liệu đã ghi nhận'}</span>
      </button>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <RateCard data={data} metric="delivered" open={open} />
        <RateCard data={data} metric="resolved" open={open} />
        <RateCard data={data} metric="day" open={open} />
      </div>
      <p className="text-xs leading-5 text-teal-100 lg:col-span-2">Mỗi đơn chỉ tính một lần theo shop. Tính cả yêu cầu hoàn bị từ chối. Loại trừ yêu cầu đã rút, hàng mẫu và hủy một phần. {data.basis === 'placed'
        ? 'Mỗi tỷ lệ dùng tổng số đơn ghi dưới từng ô.' : 'Chọn ngày đặt đơn để xem ba tỷ lệ.'}</p>
    </section>
    <Metrics open={open} items={[
      ['Tiền đã hoàn', paid, fmtVnd(total(paid, 'refund')), 'Theo hồ sơ xác nhận đã chi'],
      ['Hỏng / thiếu ước tính', lost.filter(r => r.loss), fmtVnd(total(lost, 'loss')), 'Theo giá vốn của hàng đã kiểm'],
      ['Chờ về kho', rows.filter(r => r.awaiting), !hasCases ? '—' : undefined, 'Có yêu cầu nhận hàng'],
      ['Đã phát lại', resolvedDeliveries(rows), !hasCases ? '—' : undefined, 'Khách đã nhận hàng'],
    ]} />
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(340px,1fr)]">
      <Trend data={data} rows={active} open={open} />
      <Breakdown title="Cơ cấu lượt ảnh hưởng" by={r => kinds[r.kind]} rows={active} open={open} />
    </div>
    <p className="text-xs leading-5 text-ink-500">Tiền hoàn và giá trị hàng hỏng, thiếu được trình bày riêng. Chỉ cộng khoản có số liệu, chưa trừ bồi thường. Báo cáo này không ghi thêm chi phí vào P&amp;L.</p>
  </>
}
