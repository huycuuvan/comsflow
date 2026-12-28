import { useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import OrderProductImage from './OrderProductImage'
import { fmtDate, fmtNum, fmtPct } from '../../lib/format'
import { Button, Drawer, Empty } from '../ui'
import { rankProducts, shirtQty, soldQty, type OrderStats, type Sold } from './OrderTypes'

const sizes = ['XS', 'S', 'M', 'L', 'XL', '2XL', 'Khác']
const searchable = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replaceAll('đ', 'd')
const states: Record<string, string> = {
  AWAITING_SHIPMENT: 'Chờ gửi hàng', PARTIALLY_SHIPPING: 'Đã gửi một phần', AWAITING_COLLECTION: 'Chờ lấy hàng',
  IN_TRANSIT: 'Đang giao', DELIVERED: 'Đã giao', COMPLETED: 'Hoàn tất',
}

function OrderList({ rows, shops, close }: { rows: Sold[]; shops: OrderStats['shops']; close: () => void }) {
  const [limit, setLimit] = useState(30)
  const groups = new Map<Sold['order'], Sold[]>()
  for (const row of rows) {
    const group = groups.get(row.order) ?? []
    group.push(row)
    groups.set(row.order, group)
  }
  const items = [...groups].sort(([a], [b]) => b.day.localeCompare(a.day))
  return <Drawer open title="Đơn hàng liên quan" onClose={close} subtitle={fmtNum(groups.size) + ' đơn · ' + fmtNum(soldQty(rows)) + ' sản phẩm'}>
    <div className="divide-y divide-ink-100 text-sm">
      {items.slice(0, limit).map(([o, lines]) => <div key={o.shop + ':' + o.id} className="space-y-2 py-4">
        <div className="flex flex-wrap justify-between gap-1"><strong className="break-all">#{o.id}</strong>
          <span className="text-xs text-teal-700">{states[o.status] ?? o.status}</span></div>
        <p className="text-xs text-ink-500">{fmtDate(o.day)} · {shops.find(s => s.id === o.shop)?.name} · {o.province ?? 'Chưa rõ tỉnh'}</p>
        {lines.map((l, i) => <p key={i} className="flex gap-3"><b className="shrink-0 text-brand-700">{fmtNum(l.qty)} ×</b>
          <span className="min-w-0 break-words">{l.sku}{l.seller && <small className="block text-ink-500">{l.seller}</small>}</span></p>)}
      </div>)}
      {items.length > limit && <Button variant="secondary" onClick={() => setLimit(limit + 30)}>Xem thêm đơn</Button>}
    </div>
  </Drawer>
}

function Matrix({ lines, show }: { lines: Sold[]; show: (rows: Sold[]) => void }) {
  const rows = new Map<string, Sold[]>()
  const used = new Set<string>()
  for (const line of lines) {
    const label = [line.color, line.style].filter(Boolean).join(' · ')
    const current = rows.get(label) ?? []
    current.push(line)
    rows.set(label, current)
    used.add(line.size)
  }
  const columns = sizes.filter(size => used.has(size))
  const sorted = [...rows].map(([label, group]) => ({
    label, group, total: soldQty(group), cells: columns.map(size => group.filter(l => l.size === size)),
  })).sort((a, b) => b.total - a.total)
  const max = sorted.reduce((peak, row) => Math.max(peak, ...row.cells.map(soldQty)), 1)
  return <div className="max-w-full overflow-x-auto">
    <table className="w-full border-separate border-spacing-1 text-right text-xs tabular-nums sm:text-sm">
      <thead className="text-ink-500"><tr><th className="w-2/5 min-w-28 text-left font-medium">Màu · Kiểu</th>
        {columns.map(size => <th key={size} className="min-w-10 text-center font-medium">{size}</th>)}
        <th className="min-w-10 pr-1">Tổng</th></tr></thead>
      <tbody>{sorted.map(({ label, cells, total, group }) => <tr key={label}>
        <th scope="row" className="py-1 pr-1 text-left font-medium text-ink-700 [overflow-wrap:anywhere]">{label}</th>
        {cells.map((cell, i) => {
          const qty = soldQty(cell)
          return <td key={columns[i]} className="text-center">{qty
            ? <button type="button" aria-label={label + ' · ' + columns[i] + ' · ' + qty + ' sản phẩm'} onClick={() => show(cell)}
              className={'w-full rounded-md px-1 py-2 font-semibold hover:ring-2 hover:ring-brand-400 ' + (qty / max > 0.57 ? 'text-white' : 'text-teal-950')}
              style={{ backgroundColor: 'rgba(13, 114, 103, ' + (0.07 + 0.93 * qty / max) + ')' }}>{fmtNum(qty)}</button>
            : <span className="text-ink-300">–</span>}</td>
        })}
        <td><button className="px-1 py-2 font-bold text-ink-900 hover:underline" onClick={() => show(group)}>{fmtNum(total)}</button></td>
      </tr>)}</tbody>
    </table>
  </div>
}

export default function OrderVariantMatrix({ data, orders = data.orders, compare = true }: {
  data: OrderStats; orders?: OrderStats['orders']; compare?: boolean
}) {
  const [search, setSearch] = useState('')
  const [size, setSize] = useState('')
  const [selected, setSelected] = useState<Sold[] | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [limit, setLimit] = useState(12)
  const query = searchable(search.trim())
  const all = useMemo(() => rankProducts(data.products, orders), [data.products, orders])
  const available = useMemo(() => new Set(all.flatMap(p => p.lines.map(l => l.size))), [all])
  const ranked = useMemo(() => !query && !size ? all : all.flatMap(p => {
    const match = !query || searchable(p.code + ' ' + p.name).includes(query)
    const lines = p.lines.filter(l => (!size || l.size === size) && (match || searchable(l.seller + ' ' + l.sku).includes(query)))
    if (!lines.length) return []
    return [{ ...p, lines, qty: soldQty(lines), shirts: shirtQty(lines), count: new Set(lines.map(l => l.order)).size }]
  }).sort((a, b) => b.qty - a.qty), [all, query, size])
  const peak = ranked[0]?.qty ?? 1
  const current = expanded ?? ranked[0]?.key
  return <div className="min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div className="text-xs text-ink-500"><b className="text-sm text-ink-800">{fmtNum(ranked.length)} sản phẩm</b> · {query || size
        ? 'Số bán theo bộ lọc ' + fmtNum(ranked.reduce((n, p) => n + p.qty, 0)) : 'Xếp theo số bán'}
        <p className="mt-1">Bấm vào ảnh hoặc biểu tượng hộp để xem ảnh sản phẩm.</p>
      </div>
      <div className="flex w-full min-w-0 flex-wrap gap-2 sm:w-auto">
        <input type="search" aria-label="Tìm sản phẩm hoặc phân loại" className="min-w-0 flex-1 sm:!w-60" value={search}
          placeholder="Tìm tên, mã, màu…" onChange={e => { setSearch(e.target.value); setExpanded(null); setLimit(12) }} />
        <select className="!w-28 !pl-2 !text-xs" aria-label="Lọc size" value={size}
          onChange={e => { setSize(e.target.value); setExpanded(null); setLimit(12) }}>
          <option value="">Tất cả size</option>
          {sizes.filter(s => available.has(s)).map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
    </div>
    {!ranked.length && <Empty>Không tìm thấy sản phẩm phù hợp.</Empty>}
    {ranked.slice(0, limit).map((p, index) => {
      const open = current === p.key
      const delta = p.qty - p.previous
      return <div key={p.key} className="border-t border-ink-100">
        <div className={'flex items-center gap-2 px-3 sm:gap-4 sm:px-5 ' + (open ? 'bg-teal-50/60' : 'hover:bg-ink-50')}>
          <span className="hidden text-xs text-ink-400 sm:block">{String(index + 1).padStart(2, '0')}</span>
          <OrderProductImage code={p.code} name={p.name} image={p.image} />
          <button aria-expanded={open} onClick={() => setExpanded(open ? '' : p.key)}
            className="flex min-w-0 flex-1 items-center gap-2 py-4 text-left sm:gap-4">
            <span className="min-w-0 flex-1">
              {p.code && <strong className="text-xs text-teal-700">{p.code}</strong>}
              <span className="line-clamp-2 break-words text-sm font-semibold text-ink-900" title={p.name}>{p.name}</span>
              <span className="mt-1 block text-xs text-ink-500">{fmtNum(p.count)} đơn · {p.shirts == null ? 'Chưa rõ số áo' : fmtNum(p.shirts) + ' áo'}</span>
            </span>
            <span className="hidden w-1/6 rounded-full bg-ink-100 lg:block">
              <span className="block h-2 rounded-full bg-teal-600" style={{ width: 100 * p.qty / peak + '%' }} /></span>
            <span className="shrink-0 text-right tabular-nums">
              <strong className="block text-lg text-ink-900">{fmtNum(p.qty)}</strong>
              <span className="text-xs text-ink-500">đã bán</span>
              {!size && !query && compare && data.compare && <span className={'block text-xs font-medium ' + (delta < 0 ? 'text-rose-700' : 'text-teal-700')}>
                {p.previous ? (delta > 0 ? '+' : '') + fmtPct(delta / p.previous) : 'Kỳ trước 0'}</span>}
            </span>
            <ChevronDown size={17} className={'shrink-0 text-ink-500 ' + (open ? 'rotate-180' : '')} />
          </button>
        </div>
        {open && <div className="space-y-3 px-2 py-3 sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
            <span>Ô đậm bán nhiều hơn · Bấm số để xem đơn</span>
            <button className="py-1 font-semibold text-brand-700" onClick={() => setSelected(p.lines)}>Xem {fmtNum(p.count)} đơn →</button>
          </div>
          {[false, true].map(combo => {
            const group = p.lines.filter(l => l.combo === combo)
            if (!group.length) return null
            return <div key={String(combo)}>
              <h4 className="mb-1 text-xs font-semibold text-teal-800">{combo ? 'Combo / bộ' : 'Sản phẩm lẻ'} · {fmtNum(soldQty(group))}</h4>
              <Matrix lines={group} show={setSelected} />
            </div>
          })}
        </div>}
      </div>
    })}
    {ranked.length > limit && <div className="p-4 text-center"><Button variant="secondary" onClick={() => setLimit(limit + 12)}>Xem thêm sản phẩm</Button></div>}
    {selected && <OrderList rows={selected} close={() => setSelected(null)} shops={data.shops} />}
  </div>
}
