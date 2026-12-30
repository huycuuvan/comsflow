import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Drawer, Empty, ErrorBox, Pagination, Spinner, Table, Td } from '../ui'
import { usePeriod } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import type { Product } from './TikTokTrendChart'

type Row = { id: string; date: string; qty: number; revenue: number; settle: number; cogs: number }
type Lines = { daily: { date: string; revenue: number }[]; skus: Row[]; orders: { total: number; page: number; size: number; rows: Row[] } }

export default function ProductDetailDrawer({ product: p, onClose }: { product: Product; onClose: () => void }) {
  const { from, to } = usePeriod()
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(50)
  const query = useQuery({
    queryKey: ['tiktok', 'product-lines', from, to, p.code, search.trim(), page, size],
    queryFn: () => get<Lines>('/pnl/tiktok/product-lines', { date_from: from, date_to: to, code: p.code, q: search.trim(), page, size }),
    enabled: !p.manual,
    placeholderData: keepPreviousData,
  })
  const daily = query.data?.daily ?? []
  const skus = query.data?.skus ?? []
  const orders = query.data?.orders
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
        <ErrorBox error={query.error} onRetry={() => query.refetch()} />
        {p.manual ? <Empty>Nhập tay theo ngày nên chưa có mã đơn và SKU.</Empty> : !query.data ? <Spinner /> : (
          <>
            <h3 className="font-semibold">Phân loại SKU</h3>
            <Table paginate unit="SKU" pageParam="skuDetail" resetKey={p.code} head={[{ label: 'SKU' }, { label: 'SL', right: true }, { label: 'Doanh thu', right: true }, { label: 'Giá vốn', right: true }]}>
              {skus.map((s) => <tr key={s.id}><Td>{s.id}</Td><Td right>{fmtNum(s.qty)}</Td><Td right>{fmtVnd(s.revenue)}</Td><Td right>{fmtVnd(p.cogs == null ? null : s.cogs)}</Td></tr>)}
            </Table>
            <h3 className="font-semibold">Đơn hàng liên quan</h3>
            <input type="search" placeholder="Tìm mã đơn…" aria-label="Tìm mã đơn" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1) }} />
            {!orders?.rows.length ? <Empty>Không có đơn phù hợp.</Empty> : (
              <Table head={[{ label: 'Mã đơn' }, { label: 'Ngày' }, { label: 'SL', right: true }, { label: 'Doanh thu', right: true }, { label: 'Sau phí sàn', right: true }]}>
                {orders.rows.map((o) => <tr key={o.id}><Td>{o.id}</Td><Td>{fmtDate(o.date)}</Td><Td right>{fmtNum(o.qty)}</Td><Td right>{fmtVnd(o.revenue)}</Td><Td right>{fmtVnd(o.settle)}</Td></tr>)}
              </Table>
            )}
            {!!orders && orders.total > 50 && <Pagination page={page} pageSize={size} total={orders.total} onPage={setPage} unit="đơn"
              onPageSize={(n) => { setSize(n); setPage(1) }} busy={query.isFetching} />}
            <p className="text-xs text-ink-500">Mỗi đơn chỉ hiển thị tiền của mã đang xem. Đơn quy đổi chia đều cho số mã khác nhau trong đơn.</p>
          </>
        )}
      </div>
    </Drawer>
  )
}
