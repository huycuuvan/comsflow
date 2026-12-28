import { useState } from 'react'
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtNum, fmtPct } from '../../lib/format'
import { Card, Empty } from '../ui'
import { palette, type OrderProps } from './OrderTypes'

export default function OrderTrend({ data, open }: OrderProps) {
  const [orders, setOrders] = useState(true)
  const [qty, setQty] = useState(true)
  const sold = data.products.filter(p => p.qty > 0)
  const total = sold.reduce((n, p) => n + p.qty, 0)
  const slices = sold.slice(0, 5).map(p => ({ name: p.code, value: p.qty, product: p }))
  const rest = sold.slice(5).reduce((n, p) => n + p.qty, 0)
  const pie = rest ? [...slices, { name: 'Còn lại', value: rest, product: null }] : slices
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(330px,1fr)]">
      <Card title="Xu hướng đơn hàng" description="Theo ngày giao dịch" actions={
        <div className="flex gap-2 text-xs">
          <button type="button" aria-pressed={orders} disabled={!qty} onClick={() => setOrders(!orders)}
            className="flex items-center gap-1.5 rounded-md bg-teal-50 px-2 py-1.5 text-teal-900 aria-[pressed=false]:opacity-40">
            <span className="h-3 w-2 rounded-sm bg-teal-700" />Số đơn
          </button>
          <button type="button" aria-pressed={qty} disabled={!orders} onClick={() => setQty(!qty)}
            className="flex items-center gap-1.5 rounded-md bg-orange-50 px-2 py-1.5 text-orange-900 aria-[pressed=false]:opacity-40">
            <span className="h-0.5 w-3 bg-orange-500" />Số bán
          </button>
        </div>
      }>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.daily} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="#e5eeed" strokeDasharray="4 4" />
              <XAxis dataKey="date" fontSize={11} tickLine={false} axisLine={false} minTickGap={16} tickFormatter={d => fmtDate(d).slice(0, 5)} />
              <YAxis width={40} fontSize={11} axisLine={false} tickLine={false} allowDecimals={false} tickFormatter={fmtNum} />
              <Tooltip cursor={{ fill: '#eef6f5' }} labelFormatter={d => fmtDate(String(d))} formatter={v => fmtNum(Number(v))} />
              {orders && <Bar name="Số đơn" dataKey="orders" maxBarSize={46} fill="url(#orderVolume)" radius={[4, 4, 0, 0]} />}
              <defs><linearGradient id="orderVolume" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#138276" /><stop offset="100%" stopColor="#194b4c" />
              </linearGradient></defs>
              {qty && <Line name="Số bán" dataKey="qty" type="monotone" stroke={palette[1]} strokeWidth={3} dot={{ r: data.daily.length > 35 ? 1 : 3 }} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>
      <Card title="Cơ cấu sản phẩm" description="Tỷ trọng theo số lượng bán">
        {!total ? <Empty>Chưa ghi nhận số lượng bán.</Empty> : (
          <div className="flex min-h-64 flex-wrap items-center justify-center gap-3">
            <div className="relative h-40 w-40">
              <PieChart width={160} height={160}>
                <Pie data={pie} dataKey="value" innerRadius={54} outerRadius={78} startAngle={90} endAngle={-270} paddingAngle={2}
                  onClick={(_, i) => { const p = pie[i].product; if (p) open(p) }}>
                  {pie.map((s, i) => <Cell key={i} fill={palette[i]} cursor={s.product ? 'pointer' : 'default'} />)}
                </Pie>
                <Tooltip formatter={v => fmtNum(Number(v))} />
              </PieChart>
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                <b className="text-2xl">{fmtNum(sold.length)}</b><span className="text-xs text-ink-500">mã có bán</span>
              </div>
            </div>
            <div className="min-w-36 flex-1 space-y-1">
              {pie.map(({ name, value, product }, i) => (
                <button type="button" key={i} disabled={!product} onClick={() => product && open(product)}
                  className="flex w-full items-center gap-2 rounded-md p-1.5 text-xs enabled:hover:bg-ink-50">
                  <span className="size-2 shrink-0 rounded-full" style={{ background: palette[i] }} />
                  <span className="truncate">{name}</span><b className="ml-auto">{fmtPct(value / total)}</b>
                </button>
              ))}
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}
