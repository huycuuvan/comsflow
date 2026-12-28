import { useState } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { CHANNEL_LABEL, fmtNum, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import type { ChannelSummary, Overview } from './OverviewValues'
import { Card, Table, Td } from '../ui'

const rows = [
  ['gmv', 'GMV / Doanh thu'], ['net', 'Doanh thu thuần'], ['orders', 'Số đơn'], ['cogs', 'Giá vốn'], ['fees', 'Phí sàn'],
  ['ads', 'Quảng cáo'], ['other_direct', 'Chi phí trực tiếp khác'], ['profit_base', 'Lợi nhuận gốc'],
  ['additional_expense', 'Chi phí bổ sung'], ['profit', 'Lợi nhuận điều chỉnh'], ['margin', 'Biên lợi nhuận'],
] as const

export default function OverviewComparison({ channels, data, compare }: { channels: ChannelSummary[]; data: Overview; compare: boolean }) {
  const [percent, setPercent] = useState(false)
  const columns = channels.map((c) => ({ key: c.channel as string, ready: c.ready, active: !!data.reports[c.channel].daily.length, values: c as ChannelSummary | Overview['total'] }))
  if (channels.length > 1) columns.push({ key: 'all', ready: columns.every((c) => c.active && c.ready), active: columns.some((c) => c.active), values: data.total })
  return <>
    {compare && columns.some((c) => c.active) && <Card title="Doanh thu, lợi nhuận và chi phí theo kênh" description="Đơn vị trên trục dọc là triệu đồng">
      <div className="h-72">
        <ResponsiveContainer>
          <BarChart data={channels} barGap={2}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="channel" tickFormatter={(key) => CHANNEL_LABEL[key]} tickLine={false} />
            <YAxis tickFormatter={(n) => (n / 1e6).toLocaleString('vi-VN')} width={46} axisLine={false} tickLine={false} />
            <ReferenceLine y={0} stroke="#98adab" />
            <Tooltip labelFormatter={(key) => CHANNEL_LABEL[String(key)]} formatter={(value) => fmtVnd(Number(value))} />
            <Legend />
            <Bar name="Doanh thu" dataKey="gmv" fill="#20565c" maxBarSize={30} />
            <Bar name="Giá vốn" dataKey="cogs" fill="#7264be" maxBarSize={30} />
            <Bar name="Phí sàn" dataKey="fees" fill="#78a9c2" maxBarSize={30} />
            <Bar name="Quảng cáo" dataKey="ads" fill="#f57936" maxBarSize={30} />
            <Bar name="Chi phí bổ sung" dataKey="additional_expense" fill="#deab46" maxBarSize={30} />
            <Bar name="Lợi nhuận" dataKey="profit" fill="#159477" maxBarSize={30} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </Card>}
    <Card title="Bảng so sánh hiệu quả" padded={false} actions={<label className="flex items-center gap-2 text-xs">
      <input type="checkbox" checked={percent} onChange={(e) => setPercent(e.target.checked)} />Theo % doanh thu thuần
    </label>}>
      <Table head={[{ label: 'Chỉ số' }, ...columns.map(({ key }) => ({
        label: key === 'all' ? 'Tổng cộng' : <Link to={'/finance/' + key} className="inline-flex items-center gap-1 hover:text-brand-700">{CHANNEL_LABEL[key]} <ArrowUpRight size={13} /></Link>, right: true,
      }))]}>
        <tr><Td>Trạng thái</Td>{columns.map(({ key, active, ready }) => <Td key={key} right><span className={active && ready ? 'text-emerald-700' : 'text-amber-800'}>{!active ? 'Chưa có đơn' : ready ? 'Đủ dữ liệu' : 'Tạm tính'}</span></Td>)}</tr>
        {rows.map(([metric, label]) => <tr key={metric} className={metric === 'profit' ? 'bg-teal-50 font-bold' : ''}>
          <Td>{label}</Td>
          {columns.map(({ key, values, active }) => {
            const amount = values[metric === 'margin' ? 'profit' : metric]
            const ratio = metric === 'margin' || (percent && metric !== 'orders')
            const value = ratio ? fmtPct(values.net > 0 && amount != null ? amount / values.net : null, 2) : metric === 'orders' ? fmtNum(amount) : fmtVnd(amount)
            return <Td key={key} right><span className={(metric.startsWith('profit') || metric === 'margin' ? profitClass(amount ?? 0) : '') + (key === 'all' ? ' font-semibold' : '')}>{!active && !amount ? '—' : value}</span></Td>
          })}
        </tr>)}
      </Table>
    </Card>
  </>
}
