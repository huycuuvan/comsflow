import { useState } from 'react'
import { Card, Drawer, Empty, Table, Td } from '../ui'
import { fmtNum, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import ProductShareChart from './ProductShareChart'
import ProductDetailDrawer from './ProductDetailDrawer'
import type { Analysis, Product } from './TikTokTrendChart'

const palette = ['#205f62', '#ec8744', '#7299d0', '#8d72ac', '#43a882', '#c55f77', '#938653', '#508a9c']
const sorting = { revenue: 'Doanh thu', orders: 'Đơn hàng', profit: 'Lợi nhuận', margin: 'Biên lợi nhuận', change: 'Tăng trưởng' }
type Sort = keyof typeof sorting

export default function ProductRanking({ current, previous }: { current: Analysis; previous?: Analysis }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [group, setGroup] = useState<{ title: string; items: Product[] } | null>(null)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [sort, setSort] = useState<Sort>('revenue')
  const [descending, setDescending] = useState(true)
  const prior = new Map(previous?.products.map((p) => [p.code, p.revenue]))
  const colors = new Map(current.products.map((p, i) => [p.code, palette[i % palette.length]]))
  const active = current.products.find((p) => p.code === selected)
  const open = (p: Product) => { setGroup(null); setSelected(p.code) }
  const ranks = current.products.map((p) => {
    const prev = prior.get(p.code)
    return { ...p, margin: p.profit != null && p.revenue > 0 ? p.profit / p.revenue : null,
      change: prev && prev > 0 ? (p.revenue - prev) / prev : null }
  }).filter((p) => p.code.toLowerCase().includes(search.trim().toLowerCase()) &&
    (filter === 'all' || (filter === 'gain' && (p.profit ?? 0) > 0) || (filter === 'loss' && (p.profit ?? 0) < 0)))
    .sort((a, b) => {
      const x = a[sort], y = b[sort]
      if (x == null || y == null) return Number(x == null) - Number(y == null)
      return (descending ? y - x : x - y) || a.code.localeCompare(b.code)
    })
  return (
    <>
      <div>
        <h2 className="text-lg font-semibold">Tỷ trọng theo mã sản phẩm</h2>
        <p className="mb-3 text-xs leading-5 text-ink-500">Chọn một phần biểu đồ hoặc tên mã để xem chi tiết. Đơn nhiều mã chia đều cho các mã khi tính tỷ trọng. Các mã lỗ được tách riêng.</p>
        <div className="grid gap-3 lg:grid-cols-3">
          {(['revenue', 'orderShare', 'profit'] as const).map((key) => (
            <ProductShareChart key={key} products={current.products} metric={key} colors={colors}
              onSelect={open} onGroup={(title, items) => setGroup({ title, items })} />
          ))}
        </div>
      </div>
      <Card title="Hiệu quả sản phẩm" description="Số đơn là số đơn thực tế có chứa mã. Tăng trưởng so với doanh thu thuần kỳ trước." padded={false}>
        <div className="flex flex-wrap gap-2 p-4 text-sm">
          <input type="search" className="min-w-0 flex-1 sm:!w-auto" placeholder="Tìm mã sản phẩm…" aria-label="Tìm mã sản phẩm" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="sm:!w-auto" aria-label="Lọc kết quả kinh doanh" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">Tất cả mã</option><option value="gain">Có lãi</option><option value="loss">Bị lỗ</option>
          </select>
          <select className="sm:!w-auto" aria-label="Sắp xếp theo" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {Object.entries(sorting).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
          <button type="button" className="rounded-lg border border-ink-200 px-3 py-2 text-xs" onClick={() => setDescending(!descending)}>{descending ? '↓ Giảm dần' : '↑ Tăng dần'}</button>
        </div>
        {ranks.length ? (
          <Table paginate pageParam="productPage" resetKey={[sort, filter, search, descending].join(':')} unit="mã" head={[
            { label: 'Mã sản phẩm' }, { label: 'Doanh thu', right: true }, { label: 'Đơn', right: true }, { label: 'SL bán', right: true },
            { label: 'Lợi nhuận', right: true }, { label: 'Biên LN', right: true }, { label: 'Tăng trưởng', right: true },
          ]}>
            {ranks.map((p) => (
              <tr key={p.code} className="cursor-pointer hover:bg-teal-50" onClick={() => open(p)}>
                <Td><button type="button" className="flex items-center gap-2 text-left font-semibold text-teal-800 hover:underline">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: colors.get(p.code) }} />{p.code} →</button></Td>
                <Td right>{fmtVnd(p.revenue)}</Td><Td right>{fmtNum(p.orders)}</Td><Td right>{fmtNum(p.qty)}</Td>
                <Td right className={p.profit == null ? '' : profitClass(p.profit)}>{fmtVnd(p.profit)}</Td><Td right>{fmtPct(p.margin)}</Td>
                <Td right className={p.change == null ? '' : profitClass(p.change)}>{p.change != null && p.change > 0 ? '+' : ''}{fmtPct(p.change)}</Td>
              </tr>
            ))}
          </Table>
        ) : <Empty>{current.products.length ? 'Không có mã phù hợp với bộ lọc.' : 'Chưa có chi tiết sản phẩm trong kỳ.'}</Empty>}
        <p className="p-4 text-xs leading-5 text-ink-500">ADS và vận hành chung được phân bổ theo tỷ trọng doanh thu thuần. Ngày nhập tay không có chi tiết sản phẩm được tách riêng. Thiếu chi phí thì lợi nhuận hiển thị dấu —.</p>
      </Card>
      {active && <ProductDetailDrawer key={active.code} product={active} onClose={() => setSelected(null)} />}
      {group && <Drawer open title={group.title} onClose={() => setGroup(null)}>
        {group.items.map((p) => <button key={p.code} type="button" onClick={() => open(p)} className="flex w-full flex-wrap justify-between gap-1 border-b border-ink-100 p-3 text-sm hover:bg-teal-50">
          <b>{p.code}</b><span>{fmtNum(p.orders)} đơn · {fmtVnd(p.revenue)} doanh thu</span><span>Lãi lỗ {fmtVnd(p.profit)} →</span>
        </button>)}
      </Drawer>}
    </>
  )
}
