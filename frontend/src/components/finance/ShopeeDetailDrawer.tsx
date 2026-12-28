import { useState } from 'react'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Drawer, Empty, Table, Td } from '../ui'
import { feeKeys, fees, productName, type Order, type Report } from './ShopeeTypes'

export function OrderList({ orders, select }: { orders: Order[]; select?: (code: string) => void }) {
  const [query, setQuery] = useState('')
  const rows = orders.filter(o => [o.order, o.status, o.returns, o.province, ...o.lines.map(l => l.code)].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  return <div className="prd min-w-0">
    <div className="flex flex-wrap items-center justify-between gap-2 p-4">
      <input className="max-w-full sm:!w-72" placeholder="Tìm đơn, mã, trạng thái, tỉnh…" aria-label="Tìm đơn" value={query} onChange={e => setQuery(e.target.value)} />
      <span className="text-xs text-ink-600">{fmtNum(rows.length)} đơn · Mở mã đơn để xem chi tiết</span>
    </div>
    {!rows.length ? <Empty>Không có đơn phù hợp.</Empty> :
      <Table stack paginate pageParam={select ? 'spOrders' : 'spDetail'} resetKey={query} unit="đơn"
        head={['Mã đơn / Ngày', 'Trạng thái', 'Sản phẩm', 'SL hoàn', 'Tiền hoàn', 'Thuần', 'Phí sàn', 'Lợi nhuận'].map((label, i) => ({ label, right: i > 2 }))}>
        {rows.map(o => <tr key={o.order}>
          <Td label="Mã đơn">
            <details>
              <summary className="cursor-pointer font-semibold text-teal-800">{o.order}</summary>
              <div className="my-2 min-w-40 space-y-1 whitespace-normal text-xs">
                <p>{o.province} · {o.hour == null ? 'Chưa rõ giờ' : `${o.hour}h`}</p>
                {o.lines.map((l, i) => <p key={i}>{productName(l.code)} · {l.variant || 'Chưa phân loại'} × {l.qty} · Hoàn {o.review ? 'chưa rõ' : l.back}</p>)}
                <p>Giá trị gốc {fmtVnd(o.gross)}</p>
                {o.canceled ? <b>Đã loại khỏi doanh thu và phí.</b> : <>
                  {feeKeys.map(k => <p key={k}>{fees[k]} · {fmtVnd(o[k])}</p>)}
                  <p>ADS · {fmtVnd(o.ads)}</p><p>Giá vốn · {fmtVnd(o.cogs)}</p>
                  <p>Agency · {fmtVnd(o.agency)}</p><p>Nội bộ · {fmtVnd(o.ops)}</p>
                </>}
              </div>
            </details>
            <span className="text-xs text-ink-500">{fmtDate(o.date)}</span>
          </Td>
          <Td label="Trạng thái"><span className={o.canceled ? 'text-rose-700' : ''}>{o.status || 'Chưa rõ'}</span>
            {o.returns && o.returns !== o.status && <span className="block text-xs text-orange-800">{o.returns}</span>}
            {o.review && <b className="block text-xs text-orange-700">Chưa rõ số lượng hoàn</b>}
            {o.missing && <span className="block text-xs text-ink-500">Thiếu giá vốn</span>}
          </Td>
          <Td label="Sản phẩm">{[...new Set(o.lines.map(l => l.code))].map(code => select ?
            <button key={code} className="block py-1 font-semibold text-teal-700 underline" onClick={() => select(code)}>{productName(code)}</button> :
            <span className="block" key={code}>{productName(code)}</span>)}</Td>
          <Td label="SL hoàn" right>{o.review ? '?' : o.back}/{o.qty}</Td><Td label="Tiền hoàn" right>{o.canceled || o.review ? '—' : fmtNum(o.refund)}</Td>
          <Td label="Thuần" right>{fmtNum(o.net)}</Td><Td label="Phí sàn" right>{o.canceled ? '—' : fmtNum(o.fees)}</Td>
          <Td label="Lợi nhuận" right>{fmtNum(o.profit)}</Td>
        </tr>)}
      </Table>}
  </div>
}

export default function ShopeeDetailDrawer({ data, code, close }: { data: Report; code: string; close: () => void }) {
  const p = data.products.find(row => row.code === code)
  const orders = data.orders.filter(o => o.lines.some(l => l.code === code))
  const days = new Map<string, number>()
  const variants = new Map<string, number>()
  for (const o of orders) {
    if (o.canceled) continue
    for (const l of o.lines.filter(l => l.code === code)) {
      const variant = l.variant || 'Chưa phân loại'
      days.set(o.date, (days.get(o.date) ?? 0) + l.qty - l.back)
      variants.set(variant, (variants.get(variant) ?? 0) + l.qty - l.back)
    }
  }
  return <Drawer wide open title={productName(code)} onClose={close} subtitle="Từng mã tính riêng · Bảng dưới hiển thị giá trị cả đơn">
    {p && <div className="grid grid-cols-2 gap-3 rounded-xl bg-teal-900 p-4 text-sm text-white sm:grid-cols-4">
      <div>Đã bán<b className="block">{fmtNum(p.qty)}</b></div><div>Thuần<b className="block">{fmtVnd(p.net)}</b></div>
      <div>Phí sàn<b className="block">{fmtVnd(p.fees)}</b></div><div>Lợi nhuận<b className="block">{fmtVnd(p.profit)}</b></div>
    </div>}
    <div className="my-4 grid gap-3 sm:grid-cols-2">{[days, variants].map((map, i) => <div key={i} className="max-h-48 space-y-2 overflow-auto rounded-xl border border-ink-100 p-3 text-xs">
      <b>{i ? 'Phân loại · SL sau hoàn' : 'Lịch sử bán · SL sau hoàn'}</b>
      {[...map].map(([k, v]) => <div className="flex justify-between gap-2" key={k}><span>{i ? k : fmtDate(k)}</span><b>{v}</b></div>)}
      {!map.size && <p>Không có đơn bán trong kỳ.</p>}
    </div>)}</div>
    <OrderList orders={orders} />
  </Drawer>
}
