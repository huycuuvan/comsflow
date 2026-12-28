import { useState } from 'react'
import { CHANNEL_LABEL, fmtNum, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import { cogsGroups, lowMargin, type CogsPanel } from '../costs-model'
import { Badge, Card, Empty, Table, Td } from '../ui'

export default function CogsProducts({ rows, inspect }: CogsPanel) {
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('net')
  const [filter, setFilter] = useState('all')
  const products = cogsGroups(rows, 'code').filter(p => {
    const q = search.trim().toLowerCase()
    return (p.name.toLowerCase().includes(q) || p.rows.some(r => r.variant.toLowerCase().includes(q))) &&
      (filter === 'all' || (filter === 'review' ? p.pending.length : lowMargin(p)))
  }).sort((a, b) => {
    if (sort === 'margin') return (a.margin ?? Infinity) - (b.margin ?? Infinity)
    if (sort === 'cost') return (b.cost ?? -1) - (a.cost ?? -1)
    return sort === 'qty' ? b.qty - a.qty : b.net - a.net
  })
  return <Card title="Hiệu quả theo mã sản phẩm" description="Số lượng theo đơn vị bán. Một set hoặc combo tính là một đơn vị. Tìm phân loại sẽ hiện toàn bộ mã tương ứng.">
    <div className="mb-4 flex flex-wrap gap-2 text-sm">
      <input className="min-w-0 flex-1 basis-52" value={search} aria-label="Tìm sản phẩm" placeholder="Tìm mã hoặc phân loại…" onChange={e => setSearch(e.target.value)} />
      <select aria-label="Lọc hiệu quả" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="all">Mọi trạng thái</option><option value="review">Cần kiểm tra</option><option value="low">Lỗ hoặc biên dưới 20%</option>
      </select>
      <select aria-label="Sắp xếp sản phẩm" value={sort} onChange={e => setSort(e.target.value)}>
        <option value="net">Doanh thu cao nhất</option><option value="cost">Giá vốn cao nhất</option>
        <option value="margin">Biên lãi thấp nhất</option><option value="qty">Số lượng cao nhất</option>
      </select>
    </div>
    {!products.length ? <Empty>Không có mã phù hợp với bộ lọc.</Empty> :
      <Table paginate unit="mã" pageParam="cpage" head={['Sản phẩm', 'SL bán', 'Doanh thu thuần', 'Giá vốn', 'Lãi gộp', 'Biên lãi'].map((label, i) => ({ label, right: i > 0 }))}>
        {products.map(p => <tr key={p.name} className="cursor-pointer hover:bg-teal-50/60" onClick={() => inspect({ title: p.name, rows: p.rows })}>
          <Td><button className="font-semibold text-teal-800">{p.name} ↗</button>
            <div className="mt-1 text-xs text-ink-500">{[...new Set(p.rows.map(r => CHANNEL_LABEL[r.channel]))].join(' · ')}</div>
          </Td>
          <Td right>{fmtNum(p.qty)}</Td><Td right>{fmtVnd(p.net)}</Td><Td right>{fmtVnd(p.cost)}</Td>
          <Td right className={profitClass(p.gross ?? 0)}>{fmtVnd(p.gross)}</Td>
          <Td right>{p.pending.length ? <Badge tone="amber">Cần kiểm tra</Badge> :
            <span className={lowMargin(p) ? 'font-semibold text-orange-700' : 'font-semibold text-teal-700'}>{fmtPct(p.margin)}</span>}</Td>
        </tr>)}
      </Table>}
  </Card>
}
