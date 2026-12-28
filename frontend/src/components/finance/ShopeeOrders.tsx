import { useState } from 'react'
import { fmtNum, fmtVnd } from '../../lib/format'
import { Card, Empty } from '../ui'
import { OrderList } from './ShopeeDetailDrawer'
import ShopeeGeography from './ShopeeGeography'
import { Trend } from './ShopeeOverview'
import { pct, productName, type DashboardProps } from './ShopeeTypes'

export default function ShopeeOrders({ data, select }: DashboardProps) {
  const { total: t, orders } = data
  const [filter, setFilter] = useState('Tất cả')
  const [sort, setSort] = useState('Bán chạy')
  const [dimension, setDimension] = useState<'color' | 'size' | 'combo'>('color')
  const active = orders.filter(o => !o.canceled)
  const groups = new Map<string, number>()
  const statuses = new Map<string, number>()
  for (const o of orders) statuses.set(o.status, (statuses.get(o.status) ?? 0) + 1)
  for (const o of active) for (const l of o.lines) {
    const key = dimension === 'combo' ? (l.combo ? 'Set / combo' : 'Sản phẩm lẻ') : l[dimension]
    groups.set(key, (groups.get(key) ?? 0) + l.qty - l.back)
  }
  const qty = [...groups.values()].reduce((a, b) => a + b, 0)
  const ranked = data.products.map(p => ({ ...p, delta: p.qty - (p.previous ?? 0) }))
    .filter(p => sort === 'Bán chạy' ? p.orders : p.previous != null && (sort === 'Tăng' ? p.delta > 0 : p.delta < 0))
    .sort((a, b) => sort === 'Bán chạy' ? b.qty - a.qty : Math.abs(b.delta) - Math.abs(a.delta))
  const subsets: Record<string, typeof orders> = {
    'Tất cả': orders, 'Không hủy': active, 'Đã hủy': orders.filter(o => o.canceled),
    'Trả hàng / Hoàn tiền': orders.filter(o => o.back > 0 || o.returns),
    'Có hàng hoàn': active.filter(o => o.back > 0), 'Cần đối chiếu': active.filter(o => o.review),
    'Thiếu giá vốn': active.filter(o => o.missing), 'Set / combo': active.filter(o => o.lines.some(l => l.combo)),
  }
  const selected = subsets[filter] ?? orders.filter(o => `Trạng thái · ${o.status}` === filter)
  if (!orders.length) return <Empty>Chưa có đơn để phân tích.</Empty>
  return <>
    <div className="grid gap-4 xl:grid-cols-[1.7fr_1fr]">
      <Trend data={data} />
      <Card title="Hủy và trả hàng" description="Chọn nhóm để xem danh sách đơn bên dưới">
        {[
          ['Đã hủy', pct(t.canceledOrders, orders.length), 'trên tổng đơn'],
          ['Có hàng hoàn', pct(t.returnedOrders, active.length), 'trên đơn không hủy'],
          ['Cần đối chiếu', fmtNum(t.review), 'chưa rõ lượng hoàn'],
        ].map(([name, value, note]) => <a key={name} href="#sp-orders" onClick={() => setFilter(name)} className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-ink-50 p-3 hover:bg-orange-50">
          <div><b className="text-sm">{name} · {subsets[name].length} đơn</b><p className="text-xs text-ink-500">{note}</p></div>
          <strong className="text-lg text-orange-700">{value}</strong></a>)}
        <p className="mt-4 text-sm">Đã trừ theo hàng hoàn <b>{fmtVnd(t.returnedRevenue)}</b></p>
      </Card>
    </div>
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Xếp hạng sản phẩm" description="Số lượng sau hoàn · So với kỳ liền trước cùng độ dài"
        actions={<select aria-label="Xếp hạng mã" value={sort} onChange={e => setSort(e.target.value)}>{['Bán chạy', 'Tăng', 'Giảm'].map(k => <option key={k}>{k}</option>)}</select>}>
        {!ranked.length && <Empty>{data.products.some(p => p.previous != null) ? 'Không có mã phù hợp.' : 'Cần đủ hai kỳ đã kết thúc để so sánh.'}</Empty>}
        <div className="max-h-60 overflow-auto">
          {ranked.map((p, i) => <button key={p.code} className="flex w-full items-center gap-3 border-b border-ink-50 py-3 text-sm hover:bg-teal-50" onClick={() => select(p.code)}>
            <span className="text-ink-400">{i+1}</span><b className="flex-1 text-left text-teal-800">{productName(p.code)}</b><span>{p.qty} SP</span>
            <span className={p.delta < 0 ? 'text-rose-600' : 'text-teal-700'}>{p.previous == null ? '—' : p.previous ? pct(p.delta, p.previous) : 'Mới'}</span>
          </button>)}
        </div>
      </Card>
      <Card title="Phân loại bán ra" description="Theo số lượng sau hoàn · Combo tính theo gói"
        actions={<select aria-label="Phân loại" value={dimension} onChange={e => setDimension(e.target.value as typeof dimension)}>
          <option value="color">Màu sắc</option><option value="size">Kích cỡ</option><option value="combo">Combo</option>
        </select>}>
        {!groups.size && <Empty>Chưa có sản phẩm bán ra.</Empty>}
        <div className="max-h-60 space-y-4 overflow-auto">
          {[...groups].sort((a,b) => b[1] - a[1]).map(([name, n]) => <div key={name} className="space-y-2 pr-2 text-xs">
            <div className="flex justify-between gap-2"><span>{name}</span><b>{n} · {pct(n, qty)}</b></div>
            <div className="h-2 rounded bg-ink-50"><div className="h-full rounded bg-linear-to-r from-teal-800 to-teal-400" style={{ width: `${qty ? 100*n/qty : 0}%` }} /></div>
          </div>)}
        </div>
      </Card>
    </div>
    {!!active.length && <ShopeeGeography orders={active} />}
    <div id="sp-orders" className="scroll-mt-24">
      <Card title="Tra cứu đơn hàng" description="Đơn hủy vẫn tra cứu được. Yêu cầu hoàn chưa rõ số lượng được tách riêng." padded={false}
        actions={<select aria-label="Lọc đơn" value={filter} onChange={e => setFilter(e.target.value)}>
          {Object.entries(subsets).map(([label, entries]) => <option key={label} value={label}>{label} ({entries.length})</option>)}
          {[...statuses].filter(([s]) => s && !(s in subsets)).map(([s, n]) => <option key={s} value={`Trạng thái · ${s}`}>Trạng thái gốc · {s} ({n})</option>)}
        </select>}>
        <OrderList key={filter} orders={selected} select={select} />
      </Card>
    </div>
  </>
}
