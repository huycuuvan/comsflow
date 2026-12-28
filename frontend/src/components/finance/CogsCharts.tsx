import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CHANNEL_LABEL, fmtDate, fmtNum, fmtPct, fmtVnd, shiftIso } from '../../lib/format'
import { cogsGroups, cogsTotals, type CogsPanel } from '../costs-model'
import { Card, Empty } from '../ui'

const palette: Record<string, string> = { tiktok: '#11776c', shopee: '#f57935', retail: '#6661bd' }
const short = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 })

export default function CogsCharts({ rows, inspect, start, days }: CogsPanel & { start: string; days: number }) {
  const daily = new Map(cogsGroups(rows, 'date').map(g => [g.name, g]))
  const series = Array.from({ length: days }, (_, i) => {
    const date = shiftIso(start, i)
    const day = daily.get(date)
    return { date, net: day?.net, cost: day?.cost, margin: day?.margin }
  })
  const channels = cogsGroups(rows, 'channel').sort((a, b) => b.known - a.known)
  const { known, pending } = cogsTotals(rows)
  const top = cogsGroups(rows, 'code').filter(r => r.known > 0).sort((a, b) => b.known - a.known).slice(0, 10)
  const detail = (name: string) => {
    const item = daily.get(name)
    if (item) inspect({ title: 'Ngày ' + fmtDate(name), rows: item.rows })
  }
  return <>
    <div className="grid min-w-0 gap-4 xl:grid-cols-[1.85fr_1fr]">
      <Card title="Từ doanh thu đến lãi gộp" description="Chọn cột để xem chi tiết ngày. Ngày thiếu giá sẽ ẩn giá vốn và biên lãi.">
        <div className="mb-3 flex flex-wrap gap-3 text-xs font-medium">
          <span className="text-teal-700">■ Doanh thu thuần</span><span className="text-orange-600">■ Giá vốn</span>
          <span className="text-indigo-700">━●━ Biên lãi gộp</span>
        </div>
        <div className="h-72 min-w-0 text-[11px]">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={series} margin={{ top: 10 }} barGap={2} style={{ cursor: 'pointer' }}
              onClick={s => detail(String(s.activeLabel))}>
              <CartesianGrid strokeDasharray="3 4" stroke="#e1e9ec" vertical={false} />
              <XAxis dataKey="date" tickFormatter={v => fmtDate(v).slice(0, 5)} tickLine={false} axisLine={false} minTickGap={16} />
              <YAxis width={48} tickLine={false} axisLine={false} tickFormatter={v => short.format(v)} />
              <YAxis yAxisId="pct" width={41} tickLine={false} axisLine={false} orientation="right" tickFormatter={v => fmtPct(v, 0)} />
              <Tooltip cursor={{ fill: '#f2f7f7' }} labelFormatter={d => fmtDate(String(d))}
                formatter={(v, name) => name === 'Biên lãi gộp' ? fmtPct(Number(v)) : fmtVnd(Number(v))} />
              <Bar dataKey="net" name="Doanh thu thuần" fill="#13796e" maxBarSize={34} radius={[4, 4, 0, 0]} />
              <Bar dataKey="cost" name="Giá vốn" fill="#fa904f" maxBarSize={34} radius={[4, 4, 0, 0]} />
              <Line dataKey="margin" yAxisId="pct" name="Biên lãi gộp" type="monotone" stroke="#6259bb" strokeWidth={2.6} dot={{ r: 2.5 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card title="Cơ cấu theo kênh" description="Tỷ trọng trên phần giá vốn đã xác định">
        {known > 0 && <div className="relative h-44">
          <ResponsiveContainer width="100%" height="100%">
            <PieChart><Pie data={channels} dataKey="known" innerRadius={58} outerRadius={79} stroke="none" paddingAngle={2} cursor="pointer"
              onClick={(_, i) => inspect({ title: CHANNEL_LABEL[channels[i].name], rows: channels[i].rows })}>
              {channels.map(c => <Cell key={c.name} fill={palette[c.name]} />)}
            </Pie></PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
            <strong className="text-lg">{short.format(known)}</strong><span className="text-xs text-ink-500">Giá vốn (₫)</span>
          </div>
        </div>}
        {channels.map(c => <button key={c.name} onClick={() => inspect({ title: CHANNEL_LABEL[c.name], rows: c.rows })}
          className="flex w-full flex-wrap items-center justify-between gap-1 border-b border-ink-100 py-3 text-xs hover:bg-teal-50">
          <span><span style={{ color: palette[c.name] }}>● </span>{CHANNEL_LABEL[c.name]}</span>
          <span className="ml-auto font-semibold">{fmtVnd(c.known || c.cost)}</span>
          <span className="w-14 text-right text-ink-500">{fmtPct(known && c.known ? c.known / known : null)}</span>
        </button>)}
      </Card>
    </div>
    <Card title="10 mã có giá vốn cao nhất" description={pending.length ? 'Tính theo phần đã rõ giá. Mã chưa đủ giá được đánh dấu *.' : 'Chọn mã để xem giá theo phân loại và từng ngày bán.'}>
      {!top.length && <Empty>Chưa có giá vốn để xếp hạng.</Empty>}
      <div className="grid gap-x-8 md:grid-cols-2">
        {top.map((g, i) => <button key={g.name} onClick={() => inspect({ title: g.name, rows: g.rows })}
          className="group flex items-center gap-3 rounded-lg py-3 text-left text-sm hover:bg-teal-50/50">
          <span className="rounded-md bg-ink-50 p-2 font-semibold text-ink-500">{String(i + 1).padStart(2, '0')}</span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center justify-between gap-1">
              <b className="break-all group-hover:text-teal-700">{g.name}{g.pending.length ? '*' : ''} ↗</b>
              <span className="text-xs text-ink-500">{fmtNum(g.qty)} đơn vị</span>
              <b>{fmtVnd(g.known)}</b>
            </span>
            <span className="mt-2 block h-2 overflow-hidden rounded-full bg-ink-100">
              <span className="block h-full rounded-full bg-linear-to-r from-teal-800 to-teal-500" style={{ width: g.known / top[0].known * 100 + '%' }} />
            </span>
          </span>
          <span className="w-14 text-right text-xs font-semibold text-teal-700">{fmtPct(g.known / known)}</span>
        </button>)}
      </div>
    </Card>
  </>
}
