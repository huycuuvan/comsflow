import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fmtNum, fmtPct } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import OrderProductImage from './OrderProductImage'
import { affected, affectedRateAvailable, denominator, group, isRefund, locationName, metricSummary, orderCount, rate, type Dimension, type Entry, type Line, type View } from './ReturnTypes'

const dimensions = { code: 'Sản phẩm', variant: 'Màu / size', carrier: 'Vận chuyển', province: 'Tỉnh thành' }
const filters = ['Tất cả', 'Trả / hoàn', 'Giao thất bại', 'Hủy']
type Segment = { name: string; rows: Entry[]; lines: Line[] }

function segments(rows: Entry[], dimension: Dimension) {
  const index = new Map<string, Segment>()
  function add(name: string, r: Entry, item?: Line) {
    const segment = index.get(name) ?? { name, rows: [], lines: [] }
    if (segment.rows.at(-1) !== r) segment.rows.push(r)
    if (item) segment.lines.push(item)
    index.set(name, segment)
  }
  for (const r of rows) {
    if (dimension === 'carrier') add(r.carrier || 'Chưa rõ hãng', r)
    else if (dimension === 'province') add(locationName(r), r)
    else {
      if (!r.lines.length) add('Chưa có mã', r)
      for (const item of r.lines) {
        const code = item.code || item.name || 'Chưa có mã'
        add(dimension === 'code' ? code : code + ' · ' + (item.sku || 'Chưa rõ phân loại'), r, item)
      }
    }
  }
  return [...index.values()]
}

export default function ReturnInsights({ data, rows, open }: View) {
  const [dim, setDim] = useState<keyof typeof dimensions>('code')
  const [which, setWhich] = useState(0)
  const [sort, setSort] = useState('count')
  const [search, setSearch] = useState('')
  const active = rows.filter(r => affected(r) && (!which || (which === 1 ? isRefund(r) : r.kind === (which === 2 ? 'failed' : 'cancel'))))
  const canRate = which === 0 ? affectedRateAvailable(data)
    : metricSummary(data, which === 1 ? 'delivered' : which === 2 ? 'resolved' : 'day').ratio != null
  const avg = canRate && active.length ? rate(data, active) : null
  const parts = segments(active, dim).map(g => {
    const count = orderCount(g.rows)
    const base = denominator(data, dim, g.name)
    const unlinked = g.lines.some(l => dim === 'code' ? l.codeMatched === false : l.variantMatched === false)
    const ratio = !canRate || unlinked ? null : rate(data, g.rows, dim, g.name)
    const flag = ratio != null && avg != null && ratio > avg && count >= 3
    return { ...g, count, base, ratio, flag }
  }).sort((a, b) => (sort === 'rate' ? (b.ratio ?? -1) - (a.ratio ?? -1) : 0) || b.count - a.count)
  const visible = parts.filter(g => g.name.toLowerCase().includes(search.trim().toLowerCase()))
  const risky = parts.filter(p => p.flag).sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0))
  const areas = group(active, locationName).map(g => ({ ...g, count: orderCount(g.rows) })).sort((a, b) => b.count - a.count)
  const product = dim === 'code' || dim === 'variant'
  const warnings: [string, Entry[]][] = [
    ['Quá hạn về kho', rows.filter(r => r.overdue)],
    ['Đã hoàn tiền, chờ hàng', rows.filter(r => r.paid && r.awaiting)],
    ['Cần đối chiếu', rows.filter(r => r.conflict || r.kind === 'verify')],
    ['Thiếu giá vốn hàng lỗi', rows.filter(r => r.missingCost)],
  ]
  return <>
    <Card title="Cần kiểm tra" description="Bấm vào cảnh báo để xem hồ sơ liên quan">
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {warnings.map(([title, list]) => <button key={title} disabled={!list.length} onClick={() => open({ title, rows: list })}
          className={'flex items-center justify-between gap-2 rounded-lg p-3 text-left text-sm ' + (list.length ? 'bg-orange-50 text-orange-900 hover:bg-orange-100' : 'bg-ink-50 text-ink-500')}>
          {title}<strong className="text-lg">{fmtNum(rows.some(r => r.request) ? list.length : null)}</strong>
        </button>)}
      </div>
    </Card>
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-medium text-ink-600">Lọc xếp hạng và khu vực</span>
      {filters.map((label, i) => <button key={label} onClick={() => setWhich(i)} aria-pressed={which === i}
        className="rounded-full border border-ink-100 bg-white px-3 py-2 text-xs font-medium text-ink-700 aria-pressed:bg-teal-800 aria-pressed:text-white">{label}</button>)}
    </div>
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-semibold text-teal-800">
      <Link to="?report=returns&view=refunds&analysis=products" className="hover:underline">Tỷ lệ hoàn trên đơn đã giao theo sản phẩm ↗</Link>
      <Link to="?report=returns&view=refunds&analysis=customers" className="hover:underline">Khách hoàn nhiều lần và từ chối nhận ↗</Link>
    </div>
    <Card title="Xếp hạng rủi ro" description={avg != null ? 'Đánh dấu khi có ít nhất 3 đơn bị ảnh hưởng và tỷ lệ cao hơn mức chung ' + fmtPct(avg)
      : 'Chọn ngày đặt đơn và đối chiếu đủ nguồn để xem tỷ lệ.'} padded={false}>
      <div className="flex flex-wrap items-center gap-2 p-4">
        {Object.entries(dimensions).map(([key, label]) => <button key={key} onClick={() => { setDim(key as keyof typeof dimensions); setSearch('') }}
          aria-pressed={key === dim} className="rounded-lg px-2 py-2 text-xs font-semibold hover:bg-ink-50 aria-pressed:bg-orange-50 aria-pressed:text-orange-800">{label}</button>)}
        <input type="search" aria-label="Tìm trong xếp hạng" placeholder="Tìm trong bảng…" value={search}
          className="min-w-0 sm:ml-auto sm:!w-48" onChange={e => setSearch(e.target.value)} />
        <select aria-label="Sắp xếp xếp hạng" value={sort} className="!w-36" onChange={e => setSort(e.target.value)}>
          <option value="count">Theo số đơn</option><option value="rate">Theo tỷ lệ</option>
        </select>
      </div>
      {risky.length > 0 && <button onClick={() => open({ title: risky[0].name, rows: risky[0].rows })}
        className="mx-4 mb-3 max-w-[90%] break-words text-left text-sm font-medium text-orange-800 hover:underline">
        Cần chú ý · {risky[0].name} · {fmtPct(risky[0].ratio)} trên {fmtNum(risky[0].base)} đơn ↗
      </button>}
      {!visible.length ? <Empty>Chưa có nhóm phù hợp.</Empty> :
        <Table className="prd" stack paginate unit="nhóm" pageParam="returnRank" resetKey={[dim, sort, search, which].join('|')}
          head={[{ label: dimensions[dim], className: 'min-w-56' }, { label: 'Đơn ảnh hưởng', right: true }, { label: 'Đơn đặt', right: true },
            { label: 'Tỷ lệ trên đơn đặt', right: true }, { label: product ? 'SL liên quan' : 'Số lượt', right: true }]}>
          {visible.map(g => {
            const line = g.lines.find(i => i.image) ?? g.lines[0]
            const qty = g.lines.some(l => l.qty == null) ? null : g.lines.reduce((n, l) => n + (l.qty ?? 0), 0)
            return <tr key={g.name}>
              <Td className="cell-full" label={dimensions[dim]}><div className="flex min-w-0 items-center gap-2">
                {line && <OrderProductImage code={line.code} image={line.image} name={line.name} compact />}
                <button onClick={() => open({ title: g.name, rows: g.rows })} className="max-w-xs text-left font-semibold whitespace-normal text-teal-800 hover:underline [overflow-wrap:anywhere]">{g.name} ↗</button>
              </div></Td>
              <Td label="Đơn ảnh hưởng" right>{fmtNum(g.count)}</Td>
              <Td label="Đơn đặt" right>{fmtNum(g.base || null)}</Td>
              <Td label="Tỷ lệ trên đơn đặt" right><span className={g.flag ? 'rounded-md bg-rose-50 px-2 py-1 font-semibold text-rose-700' : ''}>{fmtPct(g.ratio)}</span></Td>
              <Td label={product ? 'SL liên quan' : 'Số lượt'} right>{fmtNum(product ? line ? qty : null : g.rows.length)}</Td>
            </tr>
          })}
        </Table>}
      <p className="p-4 text-xs text-ink-500">Một đơn có thể chứa nhiều mã. Số lượng theo dòng của từng lượt, không phải số hàng đã về kho.</p>
    </Card>
    <Card title="Bản đồ nhiệt theo tỉnh thành" description="Màu đậm hơn khi có nhiều đơn bị ảnh hưởng. Bấm vào tỉnh để xem đơn.">
      {!areas.length ? <Empty>Chưa có dữ liệu theo khu vực.</Empty> :
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6">
          {areas.map(g => {
            const weight = g.count / Math.max(1, areas[0].count)
            return <button key={g.name} onClick={() => open({ title: g.name, rows: g.rows })}
              className={'rounded-xl p-3 text-left hover:ring-2 hover:ring-orange-400 ' + (weight > 0.55 ? 'text-white' : 'text-teal-950')}
              style={{ backgroundColor: 'rgba(10, 92, 88, ' + (0.06 + 0.94 * weight) + ')' }}>
              <span className="text-xs">{g.name}</span><b className="mt-1 block">{fmtNum(g.count)} đơn</b>
              <span className="text-xs">{g.rows[0].region ? 'Miền ' + g.rows[0].region : 'Chưa rõ miền'}</span>
            </button>
          })}
        </div>}
    </Card>
  </>
}
