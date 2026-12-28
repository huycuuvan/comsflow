import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Drawer, Empty, Table, Td } from '../ui'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import type { Product, ProductLine } from './TikTokTrendChart'

function summarize(lines: ProductLine[], field: 'date' | 'sku' | 'order') {
  const rows = new Map<string, { id: string; revenue: number; qty: number; date: string; settle: number; cogs: number }>()
  for (const line of lines) {
    const id = line[field] || 'Chưa xác định'
    const row = rows.get(id) ?? { id, revenue: 0, qty: 0, date: line.date, settle: 0, cogs: 0 }
    row.revenue += line.revenue
    row.qty += line.qty ?? 0
    row.settle += line.settle
    row.cogs += line.cogs
    rows.set(id, row)
  }
  return [...rows.values()]
}

export default function ProductDetailDrawer({ product: p, onClose }: { product: Product; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const daily = summarize(p.lines, 'date')
  const skus = summarize(p.lines, 'sku').sort((a, b) => b.revenue - a.revenue)
  const orders = summarize(p.lines, 'order').reverse().filter((o) => o.id.toLowerCase().includes(search.toLowerCase().trim()))
  return (
    <Drawer wide open title={p.code} onClose={onClose} subtitle="Báo cáo theo kỳ · Số tiền sau hoàn dự kiến">
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#15383b] p-4 text-white sm:grid-cols-3">
          {[
            ['Doanh thu thuần', fmtVnd(p.revenue)], ['Đơn có mã này', fmtNum(p.orders)], ['Số lượng bán', fmtNum(p.qty)],
            ['Lợi nhuận', fmtVnd(p.profit)], ['Biên lợi nhuận', fmtPct(p.profit != null && p.revenue > 0 ? p.profit / p.revenue : null)],
            ['Đơn quy đổi', p.orderShare.toLocaleString('vi-VN', { maximumFractionDigits: 2 })],
          ].map(([label, value]) => <div key={label} className="min-w-0"><div className="text-xs text-teal-100">{label}</div><b className="break-words text-sm tabular-nums">{value}</b></div>)}
        </div>
        <div className="divide-y divide-ink-100 text-sm">
          {Object.entries({ 'Phí sàn sau hoàn': p.fees, 'Giá vốn': p.cogs, 'Quảng cáo gồm thuế': p.ads, 'Vận hành nội bộ': p.ops, 'Dự phòng thuế': p.tax }).map(([label, amount]) => (
            <div key={label} className="flex flex-wrap justify-between gap-2 py-2"><span>{label}</span><b className="tabular-nums">{fmtVnd(amount)}</b></div>
          ))}
        </div>
        <h3 className="font-semibold">Doanh thu các ngày phát sinh</h3>
        <div className="h-44">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={daily}>
              <CartesianGrid vertical={false} strokeDasharray="4 4" />
              <XAxis dataKey="date" fontSize={10} tickFormatter={(date) => fmtDate(date).slice(0, 5)} />
              <YAxis fontSize={10} width={52} tickFormatter={(n) => fmtNum(Number(n) / 1000) + 'k'} />
              <Tooltip labelFormatter={(d) => fmtDate(String(d))} formatter={(n) => fmtVnd(Number(n))} />
              <Area type="monotone" dataKey="revenue" name="Doanh thu" dot={{ r: 2 }} fill="#bce6de" stroke="#226766" strokeWidth={2.5} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
        {p.manual ? <Empty>Nhập tay theo ngày nên chưa có mã đơn và SKU.</Empty> : (
          <>
            <h3 className="font-semibold">Phân loại SKU</h3>
            <Table paginate unit="SKU" pageParam="skuDetail" resetKey={p.code} head={[{ label: 'SKU' }, { label: 'SL', right: true }, { label: 'Doanh thu', right: true }, { label: 'Giá vốn', right: true }]}>
              {skus.map((s) => <tr key={s.id}><Td>{s.id}</Td><Td right>{fmtNum(s.qty)}</Td><Td right>{fmtVnd(s.revenue)}</Td><Td right>{fmtVnd(p.cogs == null ? null : s.cogs)}</Td></tr>)}
            </Table>
            <h3 className="font-semibold">Đơn hàng liên quan</h3>
            <input type="search" placeholder="Tìm mã đơn…" aria-label="Tìm mã đơn" value={search} onChange={(e) => setSearch(e.target.value)} />
            {orders.length === 0 ? <Empty>Không có đơn phù hợp.</Empty> : (
              <Table paginate unit="đơn" pageParam="orderDetail" resetKey={p.code + ':' + search} head={[{ label: 'Mã đơn' }, { label: 'Ngày' }, { label: 'SL', right: true }, { label: 'Doanh thu', right: true }, { label: 'Sau phí sàn', right: true }]}>
                {orders.map((o) => <tr key={o.id}><Td>{o.id}</Td><Td>{fmtDate(o.date)}</Td><Td right>{fmtNum(o.qty)}</Td><Td right>{fmtVnd(o.revenue)}</Td><Td right>{fmtVnd(o.settle)}</Td></tr>)}
              </Table>
            )}
            <p className="text-xs text-ink-500">Mỗi đơn chỉ hiển thị tiền của mã đang xem. Đơn quy đổi chia đều cho số mã khác nhau trong đơn.</p>
          </>
        )}
      </div>
    </Drawer>
  )
}
