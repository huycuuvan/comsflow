import { useState } from 'react'
import { fmtNum, profitClass } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import OrderProductImage from './OrderProductImage'
import { average, change, signals, type OrderDay, type OrderProduct, type OrderProps } from './OrderTypes'

function Sparkline({ product, days }: { product: OrderProduct; days: OrderDay[] }) {
  const values = days.map(d => d.qty == null ? null : product.byDay[d.date] ?? 0)
  const max = Math.max(1, ...values.map(n => n ?? 0))
  const points = values.map((n, i) => {
    if (n == null) return ''
    const x = values.length === 1 ? 50 : 2 + i * 96 / (values.length - 1)
    const y = 26 - 23 * n / max
    return `${values[i - 1] == null ? 'M' : 'L'}${x},${y}h0.1`
  })
  return <svg width="100" height="30" aria-label="Số bán theo ngày" role="img">
    <path d="M2 27H98" stroke="#e1ebea" />
    <path d={points.join(' ')} fill="none" stroke={product.growth != null && product.growth < 0 ? '#df7440' : '#10816e'} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
  </svg>
}

const sorts = { qty: 'Số bán', orders: 'Số đơn', growth: 'Tăng trưởng', previous: 'Số bán kỳ trước', code: 'Mã sản phẩm' }

export default function OrderProductAnalysis({ data, open }: OrderProps) {
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('')
  const [by, setBy] = useState<keyof typeof sorts>('qty')
  const [asc, setAsc] = useState(false)
  const rows = data.products.filter(p => p.code.toLowerCase().includes(search.trim().toLowerCase()) && (!filter || p.status === filter))
    .sort((a, b) => {
      if (by === 'growth' && (a.growth == null || b.growth == null)) return Number(a.growth == null) - Number(b.growth == null)
      const diff = by === 'code' ? a.code.localeCompare(b.code, 'vi', { numeric: true }) : (a[by] ?? 0) - (b[by] ?? 0)
      return asc ? diff : -diff
    })
  return (
    <Card title="Phân tích sản phẩm" padded={false} description="Bấm mã để xem lịch sử bán, biến thể và đơn liên quan. Một đơn có thể có nhiều mã.">
      <div className="grid grid-cols-2 gap-2 p-4 lg:grid-cols-[1fr_200px_200px_auto]">
        <input className="col-span-2 sm:col-auto" type="search" placeholder="Tìm mã sản phẩm" aria-label="Tìm mã sản phẩm" value={search} onChange={e => setSearch(e.target.value)} />
        <select className="col-span-2 sm:col-auto" aria-label="Lọc đánh giá" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="">Tất cả đánh giá</option>
          {Object.entries(signals).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select className="max-sm:!text-[13px] max-sm:!pl-2" aria-label="Sắp xếp theo" value={by} onChange={e => setBy(e.target.value as keyof typeof sorts)}>
          {Object.entries(sorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <button className="rounded-lg border border-ink-200 px-3 py-2 text-sm font-medium hover:bg-ink-50" onClick={() => setAsc(!asc)}>{asc ? '↑ Tăng dần' : '↓ Giảm dần'}</button>
      </div>
      {!rows.length ? <div className="p-4"><Empty>Không có mã phù hợp với bộ lọc.</Empty></div> :
        <div className="prd"><Table stack paginate unit="mã" pageParam="orderProducts" resetKey={[search, filter, by, asc].join('|')} head={[
          { label: 'Mã sản phẩm' }, { label: 'Xu hướng' }, { label: 'Số đơn', right: true }, { label: 'Số bán', right: true },
          { label: 'TB/ngày', right: true }, { label: 'Kỳ trước', right: true }, { label: 'Tăng trưởng', right: true }, { label: 'Đánh giá' },
        ]}>
          {rows.map(p => <tr key={p.code} className="cursor-pointer hover:bg-teal-50/60" onClick={() => open(p)}>
            <Td label="Mã sản phẩm"><div className="flex items-center gap-2">
              <OrderProductImage code={p.code} compact />
              <button className="font-semibold text-teal-800 hover:underline">{p.code}</button>
            </div></Td>
            <Td label="Xu hướng"><Sparkline product={p} days={data.daily} /></Td>
            <Td label="Số đơn" right>{fmtNum(p.orders)}</Td><Td label="Số bán" right className="font-semibold">{fmtNum(p.qty)}</Td>
            <Td label="TB/ngày" right>{average(p.qty, data.covered)}</Td><Td label="Kỳ trước" right>{fmtNum(data.previousCovered ? p.previous : null)}</Td>
            <Td label="Tăng trưởng" right className={profitClass(p.growth ?? 0)}>{change(p)}</Td>
            <Td label="Đánh giá"><span className={`whitespace-nowrap rounded-md px-2 py-1 text-xs ${signals[p.status][2]}`}>{signals[p.status][0]}</span></Td>
          </tr>)}
        </Table></div>}
    </Card>
  )
}
