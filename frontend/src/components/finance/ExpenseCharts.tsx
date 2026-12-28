import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { expenseCategory, expenseChannels, scopeLabel, totalRows, type ExpensePanel, type ExpenseRow } from '../expenses-model'
import { Card, Empty, Segmented } from '../ui'

const palette = ['#14766c', '#f47b42', '#536fac', '#cf9e38', '#8b68a4', '#55989f', '#aab7bf']
const small = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 })
const axis = { tickFormatter: (n: number) => small.format(n), axisLine: false, tickLine: false, width: 46 }

export default function ExpenseCharts({ data, rows, scope, inspect }: ExpensePanel) {
  const [mode, set] = useState<'split' | 'total'>('split')
  const channels = expenseChannels(scope)
  const total = totalRows(rows)
  const byCategory = new Map<string, ExpenseRow[]>()
  const ranked = rows.filter(r => r.amountInView > 0).sort((a, b) => b.amountInView - a.amountInView)
  for (const item of ranked) {
    const k = expenseCategory(item)
    if (!byCategory.has(k)) byCategory.set(k, [])
    byCategory.get(k)!.push(item)
  }
  const groups = Array.from(byCategory, ([name, items]) => ({ name, items, amount: totalRows(items) })).sort((a, b) => b.amount - a.amount)
  if (groups.length > 7) {
    const rest = groups.splice(6).flatMap(g => g.items)
    groups.push({ name: 'Nhóm còn lại', items: rest, amount: totalRows(rest) })
  }
  const daily = data.series.map(d => {
    const gmv = channels.map(c => d[c].gmv).filter((v): v is number => v != null)
    const costs = { fixed: 0, variable: 0 }
    for (const e of rows) for (const l of e.lines) costs[e.kind] += l.daily[d.date] ?? 0
    return { date: d.date, ...costs, total: costs.fixed + costs.variable, gmv: gmv.length ? gmv.reduce((a, b) => a + b, 0) : null }
  })
  const comparison = channels.map(c => {
    const costs = { fixed: 0, variable: 0 }
    for (const e of rows) for (const l of e.lines) if (l.channel === c) costs[e.kind] += l.amount
    return { channel: c, label: scopeLabel(c), ...costs, total: costs.fixed + costs.variable }
  })
  const dayDetail = (day: string) => inspect({ title: `Chi phí ngày ${fmtDate(day)}`, day, rows: rows.filter(r => r.lines.some(l => day in l.daily)) })
  function channelDetail(i: number) {
    const item = comparison[i]
    if (item) inspect({ title: `Phân bổ · ${item.label}`, channel: item.channel, rows: rows.filter(e => e.lines.some(l => l.channel === item.channel)) })
  }
  return <>
    <div className="grid gap-4 xl:grid-cols-[1.8fr_1fr]">
      <Card title="Biến động chi phí" description="Chi phí bên trái · Doanh thu bên phải · Chọn ngày để xem chi tiết"
        actions={<Segmented<'split' | 'total'> label="Cách xem chi phí" options={[[ 'split', 'Tách loại' ], ['total', 'Tổng chi']]} value={mode} onChange={set} />}>
        {!rows.length && !daily.some(d => d.gmv != null) ? <Empty>Chưa có phân bổ hoặc doanh thu trong kỳ.</Empty> : <>
          <div className="mb-3 flex flex-wrap items-center gap-3 text-xs font-semibold">
            <span className="text-teal-700">■ {mode === 'split' ? 'Định phí' : 'Chi phí'}</span>
            {mode === 'split' && <span className="text-orange-600">■ Biến phí</span>}
            <span className="text-indigo-600">─●─ Doanh thu</span>
          </div>
          <div className="h-64 min-w-0 text-[11px]">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={daily} style={{ cursor: 'pointer' }} margin={{ top: 8 }}
                onClick={s => { if (s.activeLabel) dayDetail(String(s.activeLabel)) }}>
                <CartesianGrid stroke="#e3edeb" strokeDasharray="3 4" vertical={false} />
                <XAxis dataKey="date" tickFormatter={v => fmtDate(v).slice(0, 5)} tickLine={false} axisLine={false} minTickGap={18} />
                <YAxis {...axis} /><YAxis {...axis} yAxisId="gmv" orientation="right" />
                <Tooltip formatter={v => fmtVnd(Number(v))} labelFormatter={d => fmtDate(String(d))} cursor={{ fill: '#eef7f6' }} />
                <Bar dataKey={mode === 'split' ? 'fixed' : 'total'} stackId="cost" name={mode === 'split' ? 'Định phí' : 'Tổng chi'} fill={palette[0]} maxBarSize={44} />
                {mode === 'split' && <Bar dataKey="variable" stackId="cost" name="Biến phí" fill={palette[1]} maxBarSize={44} radius={[4,4,0,0]} />}
                <Line yAxisId="gmv" type="monotone" dataKey="gmv" name="Doanh thu" stroke="#615ab3" strokeWidth={2.5} dot={{ r: 2.2 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <select className="!min-h-8 !w-auto max-w-full text-xs" value="" aria-label="Mở ngày" onChange={e => dayDetail(e.target.value)}>
            <option disabled value="">Xem chi tiết theo ngày</option>
            {daily.map(d => <option key={d.date} value={d.date}>{fmtDate(d.date)} · {fmtVnd(d.total)}</option>)}
          </select>
        </>}
      </Card>
      <Card title="Cơ cấu chi phí" description="Tỷ trọng theo nhóm chi đã phân bổ">
        {!groups.length ? <Empty>Chưa có chi phí để tính tỷ trọng.</Empty> : <>
          <div className="relative h-40">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart><Pie data={groups} innerRadius={54} outerRadius={76} paddingAngle={2} dataKey="amount" stroke="none" cursor="pointer"
                onClick={(_, i) => inspect({ title: groups[i].name, rows: groups[i].items })}>
                {groups.map((g, i) => <Cell key={i + g.name} fill={palette[i]} />)}
              </Pie></PieChart>
            </ResponsiveContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-xs text-ink-500"><b className="text-2xl text-teal-900">{byCategory.size}</b>nhóm chi</div>
          </div>
          {groups.map((g, i) => <button key={i + g.name} onClick={() => inspect({ title: g.name, rows: g.items })} className="grid w-full grid-cols-[1fr_auto_46px] items-center gap-1 rounded-lg px-1 py-2 text-right text-xs hover:bg-ink-50">
            <span className="truncate text-left"><span style={{ color: palette[i] }}>● </span>{g.name}</span><b>{fmtNum(g.amount)}</b><span>{fmtPct(g.amount / total)}</span>
          </button>)}
        </>}
      </Card>
    </div>
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Chi phí theo kênh" description="Xanh là định phí · Cam là biến phí">
        {!total ? <Empty>Chưa có chi phí đã phân bổ.</Empty> : <>
          <div className="h-52 text-xs">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={comparison} style={{ cursor: 'pointer' }} onClick={s => { if (s.activeTooltipIndex != null) channelDetail(Number(s.activeTooltipIndex)) }}>
                <CartesianGrid stroke="#e3edeb" vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} />
                <YAxis {...axis} /><Tooltip formatter={v => fmtVnd(Number(v))} cursor={{ fill: '#eef7f6' }} />
                <Bar dataKey="fixed" name="Định phí" stackId="channel" fill={palette[0]} maxBarSize={60} />
                <Bar dataKey="variable" name="Biến phí" stackId="channel" fill={palette[1]} radius={[5, 5, 0, 0]} maxBarSize={60} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {comparison.map((c, i) => <button key={c.channel} onClick={() => channelDetail(i)} className="flex w-full flex-wrap justify-between gap-1 rounded-lg px-2 py-2 text-xs hover:bg-ink-50">
            <span>{c.label} ↗</span><b>{fmtVnd(c.total)} · {fmtPct(c.total / total)}</b>
          </button>)}
        </>}
      </Card>
      <Card title="10 khoản chi lớn nhất" description="Theo số tiền đã tính trong kỳ · Chọn khoản để xem cách tính">
        {!ranked.length && <Empty>Chưa ghi nhận khoản chi nào.</Empty>}
        <div className="max-h-80 overflow-auto">
          {ranked.slice(0,10).map((r, i) => <button key={r.id} onClick={() => inspect({ title: r.name, rows: [r] })} className="w-full space-y-2 rounded-lg p-2 text-xs hover:bg-teal-50">
            <span className="flex items-center gap-2"><span className="text-ink-400">{i+1}</span><span className="flex-1 truncate text-left font-medium">{r.name}</span><b>{fmtVnd(r.amountInView)}</b></span>
            <span className="block h-1.5 rounded-full bg-ink-50"><span className="block h-full rounded-full" style={{ backgroundColor: r.kind === 'fixed' ? palette[0] : palette[1], width: `${100 * r.amountInView / ranked[0].amountInView}%` }} /></span>
          </button>)}
        </div>
      </Card>
    </div>
  </>
}
