import { useMemo, useState } from 'react'
import { AlertTriangle, Eye, Users, UserRoundX } from 'lucide-react'
import { fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import { affected, buyerLabel, isRefund, lookup, metricSummary, orderCount, refused, total, type Entry, type View } from './ReturnTypes'

function profiles(data: View['data']) {
  const byRef = new Map<number, Entry[]>()
  const unknown: Entry[] = []
  for (const row of data.rows) {
    if (!row.customerRef) {
      if (isRefund(row) || refused(row)) unknown.push(row)
      continue
    }
    const list = byRef.get(row.customerRef) ?? []
    list.push(row)
    byRef.set(row.customerRef, list)
  }
  const canRate = metricSummary(data, 'delivered').ratio != null
  const people = (data.customers ?? []).flatMap(({ ref, history }) => {
    const rows = byRef.get(ref)
    if (!rows || !rows.some(r => isRefund(r) || refused(r))) return []
    const returns = rows.filter(r => affected(r) && isRefund(r))
    const refusals = rows.filter(refused)
    const count = orderCount(returns)
    const denied = orderCount(refusals)
    const delivered = history.filter(h => h.delivered).length
    const ratio = canRate && delivered && count > 0 && count <= delivered ? count / delivered : null
    const paid = total(rows.filter(r => r.paid), 'refund')
    const name = rows.find(r => r.customerName)?.customerName || buyerLabel(rows.find(r => r.recipient) ?? rows[0]) || 'Chưa có tên'
    const high = count >= 3 && ratio != null && ratio >= 0.3
    const repeat = denied >= 2
    return [{ ref, rows, returns, refusals, count, denied, delivered, ratio, name, paid, high, repeat, history,
      shop: rows[0].shopName, score: (repeat ? 4 : 0) + (high ? 2 : count >= 2 ? 1 : 0) }]
  })
  return { people, unknown }
}

export default function ReturnCustomerAnalysis({ data, open }: View) {
  const { people, unknown } = useMemo(() => profiles(data), [data])
  const [filter, select] = useState(0)
  const [sort, setSort] = useState('risk')
  const [query, setQuery] = useState('')
  const term = lookup(query.trim())
  const cards = [
    { label: 'Khách có hồ sơ', note: 'Theo mã người mua từng shop', icon: Users, match: () => true, color: 'bg-teal-50 text-teal-800' },
    { label: 'Hoàn nhiều lần', note: 'Từ 2 đơn yêu cầu hoàn', icon: Eye, match: (p: typeof people[number]) => p.count >= 2, color: 'bg-amber-50 text-amber-800' },
    { label: 'Rủi ro cao', note: 'Từ 3 đơn hoàn và tỷ lệ ≥ 30%', icon: AlertTriangle, match: (p: typeof people[number]) => p.high, color: 'bg-orange-50 text-orange-800' },
    { label: 'Từ chối nhận nhiều lần', note: 'Từ 2 đơn từ chối nhận', icon: UserRoundX, match: (p: typeof people[number]) => p.repeat, color: 'bg-rose-50 text-rose-800' },
  ]
  const visible = people.filter(cards[filter].match).filter(p => !term ||
    lookup([p.name, p.shop, ...p.rows.map(r => r.recipient), ...p.history.map(h => h.order)].join(' ')).includes(term))
    .sort((a, b) => (sort === 'ratio' ? (b.ratio ?? -1) - (a.ratio ?? -1) : sort === 'refusal' ? b.denied - a.denied
      : sort === 'count' ? b.count - a.count : b.score - a.score) || b.count - a.count || b.denied - a.denied)
  return <>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {cards.map(({ label, icon: Icon, note, match, color }, i) => <button key={label} onClick={() => select(filter === i ? 0 : i)}
        aria-pressed={filter === i} className="rounded-xl border border-ink-100 bg-white p-3 text-left shadow-sm transition hover:border-teal-500 aria-pressed:border-teal-700 aria-pressed:ring-1 aria-pressed:ring-teal-700 sm:p-4">
        <span className="flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-ink-700">{label}
          <span className={'rounded-lg p-2 ' + color}><Icon size={16} /></span></span>
        <strong className="mt-1 block text-2xl text-ink-900">{fmtNum(people.length ? people.filter(match).length : null)}</strong>
        <span className="text-xs text-ink-500">{note}</span>
      </button>)}
    </div>
    <div className="rounded-xl border border-teal-100 bg-teal-50 p-4 text-xs leading-5 text-teal-950">
      Chỉ tính từ chối nhận khi lý do nêu rõ và đơn chưa phát lại thành công. Loại trừ sự cố vận chuyển và trường hợp không liên lạc được.
      Tỷ lệ hoàn tính trên đơn đã giao trong kỳ, kể cả yêu cầu bị từ chối. Một khách có thể thuộc nhiều nhóm.
      {!!unknown.length && <button onClick={() => open({ title: 'Chưa xác định người mua', rows: unknown })}
        className="mt-1 block text-left font-semibold text-orange-800 underline">{fmtNum(orderCount(unknown))} đơn thiếu mã người mua, chưa đưa vào cảnh báo ↗</button>}
    </div>
    <Card title={cards[filter].label + ' · ' + fmtNum(visible.length)} description="Chọn tên để xem lịch sử. Tên người nhận có thể khác người mua. Không gộp khách theo tên." padded={false}>
      <div className="flex flex-wrap gap-2 p-4">
        <input type="search" placeholder="Tìm tên, shop hoặc mã đơn…" aria-label="Tìm khách hàng" value={query} onChange={e => setQuery(e.target.value)} className="sm:flex-1" />
        <select aria-label="Xếp hạng khách hàng" value={sort} onChange={e => setSort(e.target.value)} className="sm:!w-52">
          <option value="risk">Ưu tiên cảnh báo</option><option value="count">Số đơn hoàn</option><option value="ratio">Tỷ lệ hoàn</option><option value="refusal">Số đơn từ chối</option>
        </select>
      </div>
      {!visible.length ? <Empty>{people.length ? 'Không có khách phù hợp với bộ lọc.' : 'Chưa đủ mã người mua cho các yêu cầu hoàn hoặc đơn từ chối nhận trong kỳ.'}</Empty> :
        <Table className="prd" stack paginate unit="khách" pageParam="customerPage" resetKey={[filter, sort, query].join('|')}
          head={[{ label: 'Khách hàng / Shop' }, { label: 'Đã giao', right: true }, { label: 'Đơn hoàn', right: true }, { label: 'Tỷ lệ hoàn', right: true },
            { label: 'Từ chối nhận', right: true }, { label: 'Tiền đã hoàn', right: true }, { label: 'Cảnh báo' }]}>
          {visible.map(p => <tr key={p.ref} className="hover:bg-teal-50/40">
            <Td label="Khách hàng / Shop" className="cell-full">
              <button className="max-w-56 text-left font-semibold whitespace-normal text-teal-800 hover:underline [overflow-wrap:anywhere]"
                onClick={() => open({ title: p.name, rows: p.rows, history: p.history })}>{p.name} ↗</button>
              <span className="mt-1 block max-w-56 text-xs whitespace-normal text-ink-500">{p.shop} · #{p.ref}</span>
            </Td>
            <Td label="Đã giao" right>{fmtNum(p.delivered)}</Td>
            <Td label="Đơn hoàn" right><button className="font-semibold text-teal-800 enabled:underline" disabled={!p.count}
              onClick={() => open({ title: 'Yêu cầu hoàn · ' + p.name, rows: p.returns })}>{fmtNum(p.count)}</button></Td>
            <Td label="Tỷ lệ hoàn" right><b className={p.high ? 'text-orange-800' : 'text-ink-800'}>{fmtPct(p.ratio, 2)}</b></Td>
            <Td label="Từ chối nhận" right><button className="font-semibold enabled:text-rose-800 enabled:underline" disabled={!p.denied}
              onClick={() => open({ title: 'Từ chối nhận · ' + p.name, rows: p.refusals })}>{fmtNum(p.denied)}</button></Td>
            <Td label="Tiền đã hoàn" right>{fmtVnd(p.paid)}</Td>
            <Td label="Cảnh báo"><div className="flex flex-wrap gap-1 text-xs font-medium">
              {p.repeat && <span className="rounded-md bg-rose-50 px-2 py-1 text-rose-800">Từ chối nhiều lần</span>}
              {p.high ? <span className="rounded-md bg-orange-50 px-2 py-1 text-orange-800">Rủi ro cao</span>
                : p.count >= 2 && <span className="rounded-md bg-amber-50 px-2 py-1 text-amber-800">Theo dõi</span>}
              {!p.score && <span className="text-ink-500">—</span>}
            </div></Td>
          </tr>)}
        </Table>}
    </Card>
  </>
}
