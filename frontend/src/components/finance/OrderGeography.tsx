import { useState } from 'react'
import { ChevronRight, MapPin } from 'lucide-react'
import { fmtNum, fmtPct } from '../../lib/format'
import { Button, Card, Drawer, Empty, Notice } from '../ui'
import { rankProducts, type OrderStats, type PlacedOrder } from './OrderTypes'
import OrderVariantMatrix from './OrderVariantMatrix'

const regions = [
  ['Bắc', '#107467'], ['Trung', '#e97b3a'], ['Nam', '#4575ac'], [null, '#96a4ae'],
] as const

export default function OrderGeography({ data }: { data: OrderStats }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [region, setRegion] = useState<string>('all')
  const grouped = new Map<string, PlacedOrder[]>()
  for (const order of data.orders) {
    const label = order.province ?? 'Chưa xác định'
    const orders = grouped.get(label) ?? []
    orders.push(order)
    grouped.set(label, orders)
  }
  const unknown = grouped.get('Chưa xác định')?.length ?? 0
  const total = data.orders.length
  const rows = [...grouped].map(([name, orders]) => {
    const top = rankProducts(data.products, orders)[0]
    return { name, orders, area: orders[0].region, top: top?.code || top?.name }
  }).sort((a, b) => b.orders.length - a.orders.length || a.name.localeCompare(b.name, 'vi'))
  const places = rows.length - Number(unknown > 0)
  const groups = regions.map(([area, color]) => {
    const list = rows.filter(r => r.area === area)
    return { label: area ? 'Miền ' + area : 'Chưa xác định', list, color, count: list.reduce((n, r) => n + r.orders.length, 0) }
  }).filter(g => g.count || g.label !== 'Chưa xác định')
  if (!places) return <Empty title="Chưa có dữ liệu tỉnh thành">
    Cả {fmtNum(total)} đơn đều thiếu tỉnh nhận hàng hợp lệ. Số lượng sản phẩm vẫn có ở mục Sản phẩm.
  </Empty>
  const detail = selected && grouped.get(selected)
  return <>
    {unknown > 0 && <Notice tone="warning">{fmtNum(unknown)} đơn chưa rõ tỉnh thành. Tỷ trọng tính trên toàn bộ {fmtNum(total)} đơn.</Notice>}
    <Card title="Phân bổ đơn hàng" description={fmtNum(places) + ' tỉnh thành có đơn · Bấm từng miền để lọc'}
      actions={<Button variant="ghost" size="sm" onClick={() => setRegion('all')} aria-pressed={region === 'all'}>Tất cả</Button>}>
      <div className="mb-4 flex h-3 gap-0.5 overflow-hidden rounded-full">
        {groups.filter(g => g.count).map(g => <span key={g.label} title={g.label + ' · ' + fmtNum(g.count)} style={{ flex: g.count, backgroundColor: g.color }} />)}
      </div>
      <div className={'grid grid-cols-2 gap-2 ' + (unknown ? 'md:grid-cols-4' : 'md:grid-cols-3')}>
        {groups.map(g => <button key={g.label} disabled={!g.count} aria-pressed={region === g.label}
          className="rounded-lg border border-ink-100 p-3 text-left hover:bg-ink-50 disabled:opacity-50 aria-pressed:bg-teal-50 aria-pressed:ring-1 aria-pressed:ring-teal-700"
          onClick={() => setRegion(region === g.label ? 'all' : g.label)}>
          <span className="flex items-center gap-2 text-xs font-semibold text-ink-700"><span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: g.color }} />{g.label}</span>
          <span className="mt-1 flex flex-wrap items-baseline justify-between gap-x-1 text-xs tabular-nums text-ink-600">
            <b className="text-lg text-ink-900">{fmtNum(g.count)} đơn</b>{fmtPct(g.count / total)}
          </span>
        </button>)}
      </div>
    </Card>
    {groups.filter(g => g.count && (region === 'all' || g.label === region)).map(g => (
      <Card key={g.label} title={<span className="flex items-center gap-2"><MapPin size={17} color={g.color} />{g.label} · {fmtNum(g.count)} đơn</span>}
        description="Chọn tỉnh để xem màu, size và đơn liên quan" padded={false}>
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-b-xl bg-ink-100 lg:grid-cols-2">
          {g.list.map(({ name, orders, top }) => <button key={name} onClick={() => setSelected(name)}
            className="flex min-w-0 items-center gap-3 bg-white px-4 py-4 text-left hover:bg-ink-50">
            <span className="w-2/5 min-w-0"><b className="text-sm">{name}</b>
              <span className="block truncate text-xs text-ink-500" title={top}>Bán chạy · {top}</span></span>
            <span className="h-2 flex-1 overflow-hidden rounded-full bg-ink-100">
              <span className="block h-full rounded-full" style={{ width: 100 * orders.length / rows[0].orders.length + '%', backgroundColor: g.color }} />
            </span>
            <span className="text-right text-xs tabular-nums text-ink-500">
              <b className="block text-sm text-ink-900">{fmtNum(orders.length)} đơn</b>{fmtPct(orders.length / total)}
            </span>
            <ChevronRight size={15} className="text-ink-400" />
          </button>)}
        </div>
      </Card>
    ))}
    {detail && <Drawer wide open title={selected + ' · ' + fmtNum(detail.length) + ' đơn'} subtitle="Sức bán theo sản phẩm và phân loại" onClose={() => setSelected(null)}>
      <OrderVariantMatrix data={data} orders={detail} compare={false} />
    </Drawer>}
  </>
}
