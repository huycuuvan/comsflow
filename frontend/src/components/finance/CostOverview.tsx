import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import { Card, Empty } from '../ui'
import { colors, compact, keys, names, ratio, type Category, type CostReport } from './CostTypes'

function Waterfall({ data }: { data: CostReport }) {
  const t = data.totals
  let balance = t.net
  const rows = [{ name: 'Doanh thu thuần', value: balance, base: 0, color: '#173d43' }]
  for (const key of keys) {
    const amount = t[key]
    const end: number | null = balance == null || amount == null ? null : balance - amount
    rows.push({ name: names[key], value: amount == null ? null : -amount,
      base: end == null || balance == null ? 0 : Math.min(end, balance), color: colors[key] })
    balance = end
  }
  rows.push({ name: 'Lợi nhuận', value: t.profit, base: Math.min(0, t.profit ?? 0), color: (t.profit ?? 0) < 0 ? '#be3453' : '#12977d' })
  const min = Math.min(...rows.map(r => r.base))
  const range = Math.max(1, ...rows.map(r => r.base + Math.abs(r.value ?? 0) - min))
  return (
    <Card title="Từ doanh thu đến lợi nhuận" description="Sau hoàn dự kiến · Dự phòng thuế theo cài đặt">
      <div className="space-y-4">
        {rows.map(row => <div key={row.name}>
          <div className="mb-1 flex flex-wrap justify-between gap-1 text-xs"><span>{row.name}</span><b className="tabular-nums">{fmtVnd(row.value)}</b></div>
          <div className="relative h-2.5 rounded-sm bg-ink-50">
            {row.value != null && <div className="absolute h-full rounded-sm" style={{ background: row.color, left: `${(row.base - min) / range * 100}%`, width: `${Math.abs(row.value) / range * 100}%` }} />}
          </div>
        </div>)}
      </div>
    </Card>
  )
}

export default function CostOverview({ data: d, go }: { data: CostReport; go: (i: number) => void }) {
  const [hidden, setHidden] = useState<Category[]>([])
  const t = d.totals
  const series = d.daily.map(day => {
    const sum = keys.reduce((amount, key) => amount + (day[key] ?? 0), 0)
    return { ...day, rate: keys.every(k => day[k] != null) ? ratio(sum, day.net) : null }
  })
  const slices = keys.map(key => ({ key, name: names[key], value: t[key] ?? 0 })).filter(p => p.value > 0)
  const complete = t.total != null && t.total > 0 && keys.every(k => (t[k] ?? 0) >= 0)
  const previous = d.previous
  const plan = d.plan
  return <>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(310px,1fr)]">
      <Card title="Xu hướng chi phí" description="Cột theo nhóm chi phí · Đường cam là tổng chi phí / doanh thu thuần">
        <div className="mb-4 flex flex-wrap gap-2">
          {keys.map(k => <button key={k} aria-pressed={!hidden.includes(k)} onClick={() => setHidden(hidden.includes(k) ? hidden.filter(h => h !== k) : [...hidden, k])}
            className="flex items-center gap-1.5 rounded-md bg-ink-50 px-2 py-1.5 text-xs aria-[pressed=false]:opacity-40">
            <span className="size-2 rounded-sm" style={{ background: colors[k] }} />{names[k]}
          </button>)}
        </div>
        {!d.covered ? <Empty>Chọn kỳ có giao dịch để xem xu hướng.</Empty> :
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series} stackOffset="sign" margin={{ top: 10, right: 0, left: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#e2ebed" />
                <XAxis dataKey="date" fontSize={10} tickLine={false} axisLine={false} minTickGap={16} tickFormatter={v => fmtDate(v).slice(0, 5)} />
                <YAxis fontSize={10} tickLine={false} axisLine={false} width={44} tickFormatter={compact} />
                <YAxis yAxisId="pct" orientation="right" fontSize={10} tickLine={false} axisLine={false} width={38} tickFormatter={v => fmtPct(v, 0)} />
                <Tooltip cursor={{ fill: '#eef5f4' }} labelFormatter={v => fmtDate(String(v))}
                  formatter={(v, name) => name === 'Tỷ lệ chi phí' ? fmtPct(Number(v)) : fmtVnd(Number(v))} />
                {keys.map(k => <Bar key={k} dataKey={k} name={names[k]} stackId="cost" fill={colors[k]} maxBarSize={44} hide={hidden.includes(k)} />)}
                <Line dataKey="rate" name="Tỷ lệ chi phí" yAxisId="pct" type="monotone" stroke="#d85b17" strokeWidth={2.5} dot={{ r: d.daily.length > 30 ? 1 : 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>}
        <p className="mt-3 text-xs text-ink-500">ADS phân bổ theo thiết lập kỳ. Phần vận hành bổ sung phân bổ theo doanh thu thuần để xem xu hướng.</p>
      </Card>
      <Card title="Cơ cấu chi phí" description="Tỷ trọng trên tổng chi phí">
        {complete ? <div className="relative mx-auto size-40">
          <PieChart width={160} height={160}>
            <Pie data={slices} dataKey="value" startAngle={90} endAngle={-270} outerRadius={77} innerRadius={55} paddingAngle={2}>
              {slices.map(s => <Cell key={s.key} fill={colors[s.key]} />)}
            </Pie>
            <Tooltip formatter={v => fmtVnd(Number(v))} />
          </PieChart>
          <div className="pointer-events-none absolute inset-0 grid place-content-center text-center"><b className="text-xl">{fmtPct(ratio(t.total, t.net))}</b><span className="text-xs text-ink-500">doanh thu</span></div>
        </div> : <p className="mb-2 text-xs text-ink-500">Tỷ trọng chỉ hiện khi đủ dữ liệu, tổng dương và không có nhóm âm.</p>}
        {keys.map(k => <div key={k} className="flex items-center gap-2 border-b border-ink-100 py-2 text-xs last:border-0">
          <span className="size-2 shrink-0 rounded-full" style={{ background: colors[k] }} />{names[k]}
          <b className="ml-auto text-right tabular-nums">{fmtVnd(t[k])}</b><span className="w-12 text-right text-ink-500">{complete ? fmtPct(ratio(t[k], t.total)) : '—'}</span>
        </div>)}
      </Card>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Waterfall data={d} />
      <Card title="Ngân sách TikTok Shop" description="Chi phí kỳ chọn so với hạn mức cả tháng" actions={<Link to="/finance/cashbook" className="text-xs font-semibold text-brand-700">Mở kế hoạch →</Link>}>
        {!plan ? <Empty title="Chưa có hạn mức để đối chiếu">{d.start.slice(0, 7) === d.end.slice(0, 7) ? 'Thiết lập kế hoạch TikTok Shop cho tháng này.' : 'Chọn các ngày trong cùng một tháng để so sánh.'}</Empty> :
          <div className="space-y-5">{keys.map(k => {
            const rate = ratio(t[k], plan[k])
            const over = (t[k] ?? 0) > plan[k]
            return <div key={k} className="space-y-1.5 text-xs">
              <div className="flex justify-between"><b>{names[k]}</b><b className={over ? 'text-rose-700' : 'text-teal-700'}>{over ? 'Vượt ' + fmtVnd((t[k] ?? 0) - plan[k]) : fmtPct(rate)}</b></div>
              <div className="h-2 rounded-full bg-ink-50"><div className={`h-full rounded-full ${over ? 'bg-rose-500' : 'bg-teal-600'}`} style={{ width: `${Math.max(0, Math.min(1, rate ?? (over ? 1 : 0))) * 100}%` }} /></div>
              <div className="text-ink-500">{fmtVnd(t[k])} / {fmtVnd(plan[k])}</div>
            </div>
          })}</div>}
      </Card>
    </div>
    <Card title="So với kỳ trước" description={previous ? fmtDate(previous.from) + ' – ' + fmtDate(previous.to) : 'Chỉ so sánh hai kỳ đã kết thúc và có đủ ngày giao dịch.'}>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">{keys.map(k => {
        const then = previous?.[k], now = t[k]
        const delta = then != null && now != null ? now - then : null
        return <div key={k} className="rounded-xl bg-ink-50 p-3 text-xs">
          <div className="flex justify-between gap-2"><b>{names[k]}</b><span className={profitClass(-(delta ?? 0))}>{delta != null && delta > 0 ? '+' : ''}{fmtVnd(delta)}</span></div>
          <p className="mt-2 text-ink-600">{fmtVnd(then)} → {fmtVnd(now)}</p>
        </div>
      })}</div>
    </Card>
    <Card title="Chi phí vận hành" actions={<button onClick={() => go(3)} className="text-xs font-semibold text-brand-700">Xem theo mã →</button>}>
      {t.ops == null ? <Empty>Chưa đủ căn cứ phân bổ vận hành.</Empty> :
        <div className="divide-y divide-ink-100 text-sm">
          <div className="flex justify-between gap-2 py-2"><span>Vận hành theo tỷ lệ</span><b>{fmtVnd(t.ops - d.allocation.reduce((n, a) => n + a.amount, 0))}</b></div>
          {d.allocation.map((a, i) => <div key={i} className="flex justify-between gap-2 py-2"><span>{a.kind === 'fixed' ? 'Định phí' : 'Biến phí'} · {a.name}</span><b>{fmtVnd(a.amount)}</b></div>)}
        </div>}
    </Card>
  </>
}
