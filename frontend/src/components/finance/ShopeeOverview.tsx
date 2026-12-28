import { useState } from 'react'
import { Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import ShopeeProfitBridge from './ShopeeProfitBridge'
import { costParts, pct, productName, type DashboardProps, type Report, type Totals } from './ShopeeTypes'
import ShopeeAds from './ShopeeAds'

export function Trend({ data }: { data: Report }) {
  const hourly = data.total.span === 1 && data.total.gmv > 0 && data.orders.every(o => o.hour != null)
  const points = hourly ? Array.from({ length: 24 }, (_, h) => {
    const orders = data.orders.filter(o => !o.canceled && o.hour === h)
    return { label: `${h}h`, net: orders.reduce((sum, o) => sum + (o.net ?? 0), 0), orders: orders.length,
      profit: data.total.profit == null ? null : orders.reduce((sum, o) => sum + (o.profit ?? 0), 0) }
  }) : data.daily.map(d => ({ ...d, label: fmtDate(d.date).slice(0, 5) }))
  return <Card title={hourly ? 'Nhịp bán theo giờ' : 'Kết quả theo ngày'} description={hourly ? 'Theo giờ đặt hàng · Chỉ tính đơn có giờ' : 'Chỉ hiển thị ngày có dữ liệu'}>
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold">
      <span className="text-teal-700">▮ Doanh thu thuần</span><span className="text-orange-600">● Đơn hàng</span>
      <span className="text-indigo-600">● Lợi nhuận {data.total.profit == null && '· chờ dữ liệu'}</span>
    </div>
    <div className="h-64 min-w-0 text-xs">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={points} margin={{ top: 10, right: 0, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke="#e6efee" strokeDasharray="4 4" />
          <XAxis dataKey="label" axisLine={false} tickLine={false} minTickGap={16} />
          <YAxis axisLine={false} tickLine={false} width={48} tickFormatter={n => Intl.NumberFormat('vi', { notation: 'compact' }).format(n)} />
          <YAxis yAxisId="count" orientation="right" axisLine={false} tickLine={false} width={30} allowDecimals={false} />
          <Tooltip formatter={(v, name) => name === 'Đơn hàng' ? fmtNum(Number(v)) : fmtVnd(Number(v))} cursor={{ fill: '#eef7f6' }} />
          <Bar name="Doanh thu thuần" dataKey="net" fill="#168477" radius={[5, 5, 0, 0]} maxBarSize={42} />
          <Line name="Đơn hàng" dataKey="orders" type="monotone" yAxisId="count" stroke="#f26a2d" strokeWidth={2.5} dot={points.length < 32} />
          {data.total.profit != null && <Line name="Lợi nhuận" dataKey="profit" type="monotone" stroke="#6255bd" strokeWidth={2.5} dot={points.length < 32} />}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  </Card>
}

export function CostMix({ t }: { t: Totals }) {
  const parts = costParts(t)
  const total = parts.reduce((sum, p) => sum + (p.value ?? 0), 0)
  return <Card title="Cơ cấu chi phí" description="Tỷ trọng trên các khoản đã xác định">
    <div className="relative h-40">
      {total > 0 && <ResponsiveContainer width="100%" height="100%"><PieChart>
        <Pie data={parts} dataKey="value" innerRadius={58} outerRadius={76} paddingAngle={2} stroke="none">
          {parts.map(p => <Cell key={p.name} fill={p.color} />)}
        </Pie>
      </PieChart></ResponsiveContainer>}
      <div className="absolute inset-0 flex flex-col items-center justify-center text-xs text-ink-500">Đã ghi nhận<b className="text-sm text-ink-900">{fmtNum(total)}</b></div>
    </div>
    <div className="mt-3 space-y-2 text-xs">{parts.map(p => <div key={p.name} className="grid grid-cols-[1fr_auto_54px] items-center gap-1">
      <span><span style={{ color: p.color }}>● </span>{p.name}</span><b>{fmtNum(p.value)}</b><span className="text-right">{pct(p.value, total)}</span>
    </div>)}</div>
  </Card>
}

function Share({ data, select }: DashboardProps) {
  const options = { net: 'Doanh thu', orders: 'Đơn hàng', profit: 'Lợi nhuận' }
  const [metric, set] = useState<keyof typeof options>('net')
  const base = data.total[metric]
  const rows = data.products.filter(p => p.orders).sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0))
  return <Card title="Đóng góp theo mã" description={metric === 'orders' ? 'Đơn nhiều mã được tính cho từng mã có mặt.' : 'Chọn mã để xem phân loại và đơn liên quan.'}
    actions={Object.entries(options).map(([k, label]) => <button key={k} aria-pressed={k === metric} className={`rounded-lg px-2 py-2 text-xs font-semibold ${metric === k ? 'bg-teal-800 text-white' : 'bg-ink-50 text-ink-600'}`} onClick={() => set(k as keyof typeof options)}>{label}</button>)}>
    {base == null ? <Empty>Chưa đủ chi phí để tính lợi nhuận từng mã.</Empty> : !rows.length ? <Empty>Chưa có đơn hợp lệ.</Empty> :
      <div className="max-h-72 space-y-1 overflow-auto">{rows.map((p, i) => {
        const v = p[metric] ?? 0
        return <button className="grid w-full grid-cols-[minmax(60px,1fr)_1.5fr_minmax(70px,auto)_50px] items-center gap-2 rounded-lg p-2 text-right text-xs hover:bg-teal-50" key={p.code} onClick={() => select(p.code)}>
          <b className="text-left text-teal-800">{productName(p.code)}</b>
          <span className="h-2 rounded-full bg-ink-50"><span className={`block h-full rounded-full ${v < 0 ? 'bg-rose-500' : i === 0 ? 'bg-orange-400' : 'bg-teal-600'}`} style={{ width: `${Math.min(100, 100 * Math.abs(v) / (Math.abs(base) || Math.abs(v) || 1))}%` }} /></span>
          <b>{fmtNum(v)}</b><span>{base > 0 ? pct(v, base) : '—'}</span>
        </button>
      })}</div>}
  </Card>
}

function Plan({ data }: { data: Report }) {
  const { targets, total: t } = data
  const rows = [['Doanh thu thuần', 'net', t.net], ['Phí sàn', 'platform', t.fees], ['Ngân sách ADS', 'adTotal', t.adsActual],
    ['Giá vốn', 'cogs', t.cogs], ['Định phí', 'fixed', t.fixed], ['Biến phí và agency', 'variable', t.variable + t.agency], ['Lợi nhuận', 'profit', t.profit]] as const
  return <Card title="So với kế hoạch tháng" description="Thực tế trong kỳ chọn / chỉ tiêu cả tháng">
    {!targets ? <Empty>Chọn kỳ trong một tháng đã có kế hoạch Shopee để so sánh.</Empty> : rows.map(([name, key, value]) => {
      const target = targets[key]
      const high = key !== 'profit' && key !== 'net' && value != null && value > target
      return <div key={key} className="mb-4 text-xs">
        <div className="flex flex-wrap justify-between gap-1"><b>{name}</b><span>{fmtNum(value)} / {fmtNum(target)} · <b className={high ? 'text-rose-600' : 'text-teal-700'}>{high && 'Vượt · '}{pct(value, target)}</b></span></div>
        <div className="mt-2 h-2 rounded bg-ink-50"><div className={`h-full rounded ${high ? 'bg-rose-500' : 'bg-teal-600'}`} style={{ width: `${target ? Math.max(0, Math.min(100, 100 * (value ?? 0) / target)) : 0}%` }} /></div>
      </div>
    })}
  </Card>
}

export default function ShopeeOverview(props: DashboardProps) {
  const { data } = props
  if (!data.orders.length) return <ShopeeAds data={data} />
  const fields = ['orders', 'net', 'fees', 'ads', 'cogs', 'agency', 'ops', 'profit'] as const
  const labels = ['Ngày', 'Đơn', 'Thuần', 'Phí sàn', 'ADS', 'Giá vốn', 'Agency', 'Nội bộ', 'Lợi nhuận']
  return <>
    <div className="grid min-w-0 gap-4 xl:grid-cols-[1.8fr_1fr]"><Trend data={data} /><CostMix t={data.total} /></div>
    <ShopeeProfitBridge t={data.total} />
    <div className="grid gap-4 xl:grid-cols-2"><Share {...props} /><Plan data={data} /></div>
    <Card title="Lãi lỗ từng ngày" padded={false}>
      <Table stack paginate pageParam="spDay" head={labels.map((label, i) => ({ label, right: !!i }))}>
        {data.daily.map(d => <tr key={d.date}><Td label="Ngày">{fmtDate(d.date)}</Td>
          {fields.map((k, i) => <Td key={k} label={labels[i+1]} right>{fmtNum(d[k])}</Td>)}</tr>)}
      </Table>
    </Card>
  </>
}
