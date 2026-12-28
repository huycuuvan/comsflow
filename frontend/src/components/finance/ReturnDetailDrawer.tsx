import { useState } from 'react'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Button, Card, Drawer, Empty, Table, Td } from '../ui'
import OrderProductImage from './OrderProductImage'
import { actors, buyerLabel, caption, isRefund, kinds, lookup, state, type Detail, type Entry, type View } from './ReturnTypes'

const rowKey = (r: Entry) => JSON.stringify([r.shop, r.order, r.request])
const matches = (r: Entry, query: string) => !query || lookup([r.order, r.request, r.shopName, r.reason, r.carrier, r.customerName, r.recipient,
  r.province, actors[r.actor], r.status, ...r.lines.flatMap(l => [l.code, l.name, l.sku, l.seller])].join(' ')).includes(query)
const amount = (r: Entry) => isRefund(r) ? fmtVnd(r.refund) : '—'

export function ReturnList({ rows, open }: Pick<View, 'rows' | 'open'>) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('')
  const q = lookup(query.trim())
  const results = rows.filter(r => (!filter || filter === state(r)) && matches(r, q))
  return <Card title="Tra cứu đơn và yêu cầu" description={caption(results) + ' · Bấm mã để xem các lượt của cùng đơn'} padded={false}>
    <div className="flex flex-wrap gap-2 p-4">
      <input type="search" placeholder="Mã đơn, tên khách, mã hàng, lý do…" aria-label="Tìm đơn hoặc yêu cầu" className="min-w-0 sm:flex-1"
        value={query} onChange={e => setQuery(e.target.value)} />
      <select className="sm:!w-60" aria-label="Lọc trạng thái xử lý" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">Tất cả trạng thái</option>
        {[...new Set(rows.map(state))].map(s => <option key={s}>{s}</option>)}
      </select>
    </div>
    {!results.length ? <Empty>Không có đơn phù hợp.</Empty> : <Table className="prd" stack paginate unit="lượt" pageParam="returnRows" resetKey={query + '|' + filter}
      head={[{ label: 'Đơn / Ngày', className: 'min-w-48' }, { label: 'Phân loại' }, { label: 'Lý do' }, { label: 'Xử lý' }, { label: 'Tiền theo hồ sơ', right: true }]}>
      {results.map(r => <tr key={rowKey(r)} className="hover:bg-teal-50/50">
        <Td className="cell-full" label="Đơn / Ngày">
          <button className="max-w-full text-left font-semibold break-all whitespace-normal text-teal-800 hover:underline"
            onClick={() => open({ title: r.order ? 'Đơn ' + r.order : 'Yêu cầu ' + r.request,
              rows: r.order ? rows.filter(other => other.shop === r.shop && other.order === r.order) : [r] })}>
            {r.order || r.request} ↗
          </button>
          <span className="block text-xs text-ink-500">{fmtDate(r.day)} · {r.request ? 'Hàng hoàn' : 'TikToday'}</span>
          {buyerLabel(r) && <span className="block max-w-64 text-xs whitespace-normal text-ink-700 [overflow-wrap:anywhere]">{buyerLabel(r)}</span>}
        </Td>
        <Td label="Phân loại"><span className="whitespace-normal">{kinds[r.kind]}</span></Td>
        <Td label="Lý do"><span className="line-clamp-2 max-w-64 whitespace-normal [overflow-wrap:anywhere]">{r.reason || 'Chưa có lý do'}</span></Td>
        <Td label="Xử lý"><span className={'rounded-md px-2 py-1 text-xs whitespace-normal ' +
          (r.overdue || r.conflict ? 'bg-rose-50 text-rose-700' : r.received || r.paid || r.kind === 'redelivered' ? 'bg-teal-50 text-teal-800' : 'bg-ink-50 text-ink-600')}>{state(r)}</span></Td>
        <Td label="Tiền theo hồ sơ" right>{amount(r)}</Td>
      </tr>)}
    </Table>}
  </Card>
}

export default function ReturnDetailDrawer({ detail, close }: { detail: Detail; close: () => void }) {
  const [limit, setLimit] = useState(20)
  const [search, setSearch] = useState('')
  const rows = detail.rows.filter(r => matches(r, lookup(search.trim())))
  return <Drawer open wide title={detail.title} onClose={close} subtitle={caption(rows)}>
    {detail.history && <details className="mb-3 rounded-xl bg-teal-50 p-3 text-xs text-teal-950">
      <summary className="cursor-pointer font-semibold">Lịch sử trong kỳ · {fmtNum(detail.history.length)} đơn đặt · {fmtNum(detail.history.filter(h => h.delivered).length)} đã giao</summary>
      <div className="mt-2 max-h-56 divide-y divide-teal-100 overflow-y-auto">
        {detail.history.map(item => <div key={item.order} className="flex flex-wrap justify-between gap-1 py-2 [overflow-wrap:anywhere]">
          <span>{fmtDate(item.day)} · #{item.order} · {item.codes.join(', ')}</span>
          <b>{item.delivered ? 'Đã giao' : 'Chưa ghi nhận giao thành công'}</b>
        </div>)}
      </div>
    </details>}
    {detail.rows.length > 1 && <input type="search" aria-label="Tìm trong danh sách chi tiết" placeholder="Tìm đơn, yêu cầu hoặc mã sản phẩm…"
      value={search} onChange={e => { setSearch(e.target.value); setLimit(20) }} />}
    {!rows.length && <Empty>Chưa có đơn phù hợp.</Empty>}
    <div className="divide-y divide-ink-100 text-sm">
      {rows.slice(0, limit).map(r => <article key={rowKey(r)} className="space-y-3 py-4 first:pt-2 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap justify-between gap-2">
          <div><b className="text-base text-ink-900">{r.order ? '#' + r.order : 'Thiếu mã đơn'}</b>
            <p className="text-xs text-ink-500">{r.shopName || 'Chưa rõ shop'} · {r.request ? 'Hồ sơ ' + r.request : 'TikToday'}</p>
            {buyerLabel(r) && <p className="mt-1 font-medium text-ink-700">{buyerLabel(r)}</p>}
          </div>
          <strong className="text-teal-800">{kinds[r.kind]}</strong>
        </div>
        <div className="rounded-xl bg-ink-50 p-3">
          <div className="grid gap-2 text-xs sm:grid-cols-2">
            <span>Đặt đơn · {fmtDate(r.placed)}</span>
            <span>{r.fallback ? 'Tạm dùng ngày tạo đơn' : isRefund(r) ? 'Yêu cầu' : 'Hủy'} · {fmtDate(r.event)}</span>
            <span>{r.carrier || 'Chưa rõ hãng'} · {r.province || 'Chưa rõ tỉnh'}</span>
            <span className="font-semibold">{state(r)}</span>
            {isRefund(r) && <span>{r.paid ? 'Đã chi' : 'Số tiền trên hồ sơ'} · {amount(r)}</span>}
            {r.request && <span>{r.received ? 'Đã nhận đủ kiện' : r.awaiting ? 'Chờ về kho' : r.checked ? 'Đã kiểm'
              : r.noReturn ? 'Không cần hoàn kho' : 'Chưa xác nhận nhập kho'}
              {r.expected && ' · Hẹn ' + fmtDate(r.expected)}</span>}
            {r.loss != null && <span>Hỏng / thiếu ước tính · {fmtVnd(r.loss)}</span>}
          </div>
          <p className="mt-3 text-sm">{actors[r.actor] && <b>{actors[r.actor]} · </b>}{r.reason || 'Chưa có lý do'}</p>
          {r.status && r.status !== state(r) && <p className="mt-1 text-xs text-ink-500">Nguồn · {r.status}</p>}
          {r.rateIssue && <p className="mt-1 text-xs text-orange-800">{r.rateIssue} · Chưa tính vào tỷ lệ hoàn</p>}
        </div>
        {r.lines.map((line, i) => <div key={i} className="flex items-center gap-3">
          <OrderProductImage code={line.code} image={line.image} name={line.name} compact />
          <div className="min-w-0 flex-1">
            <b>{line.code || line.seller || 'Chưa rõ mã'}</b> {line.name}
            <p className="text-xs text-ink-500">{line.sku || 'Chưa rõ phân loại'}</p>
            {line.matchIssue && <p className="text-xs text-orange-800">{line.matchIssue}{line.soldSku && ' · Đơn bán ghi ' + line.soldSku}</p>}
          </div>
          <b className="shrink-0 text-teal-800">× {fmtNum(line.qty)}</b>
        </div>)}
      </article>)}
    </div>
    {rows.length > limit && <Button variant="secondary" onClick={() => setLimit(limit + 20)}>Xem thêm</Button>}
  </Drawer>
}
