import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Link } from 'react-router-dom'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Card, Drawer, Empty, ErrorBox, Notice, Pagination, SearchInput, Segmented, Spinner, Stat, Table, Td } from '../ui'
import { SyncButton } from './TikTokSyncJob'

type Totals = {
  orders: number; cancelled: number; excluded: number; unmatched: number; settledOrders: number
  pendingOrders: number; estimate: number; estRevenue: number; orderRevenue: number; orderSettlement: number
  statementCount: number; source: number; net: number; revenue: number; replaced: number; review: number
}
type Snapshot = {
  shops: { id: string; name: string }[]; linked: boolean; from: string; to: string
  oldest: string | null; latest: string | null; missing: { shop: string; day: string }[]
  daily: (Totals & { day: string })[]; total: Totals | null
  statements: { id: string; shop: string; date: string; net: number; revenue: number; source: number; count: number; payment: string }[]
}

const endpoint = '/pnl/tiktok/sync'
const payment: Record<string, string> = { PAID: 'Đã thanh toán', FAILED: 'Thanh toán lỗi', PROCESSING: 'Đang xử lý' }
const stamp = (v: string) => new Date(v).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
const compact = new Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 })
const numberHead = (label: string) => ({ label, right: true })

export default function TikTokSync({ from, to }: { from: string; to: string }) {
  const params = { date_from: from, date_to: to }
  const query = useQuery({ queryKey: ['tiktok', 'sync', from, to], queryFn: () => get<Snapshot>(endpoint, params) })
  const d = query.data
  if (!d) return query.isLoading ? <Spinner /> : <ErrorBox error={query.error} onRetry={() => query.refetch()} />
  const ready = d.shops.length > 0 && d.linked
  return (
    <div className="space-y-4">
      <Card title="Đồng bộ TikToday" description={fmtDate(d.from) + ' → ' + fmtDate(d.to) + ' · Giờ Việt Nam · ' + d.shops.length + ' shop'}
        actions={ready && <div className="flex flex-wrap items-center gap-2">
          <SyncButton from={from} to={to} size="md" label="Đồng bộ kỳ này" />
          <SyncButton from={from} to={to} size="md" refresh />
        </div>}>
        <div className="space-y-2 text-sm text-ink-700" aria-live="polite">
          {!ready && <Notice tone="warning">Cần liên kết đủ các shop đang bật. <Link className="underline" to="/finance/imports">Kiểm tra kết nối</Link></Notice>}
          <ErrorBox error={query.error} onRetry={() => query.refetch()} />
          {d.oldest && d.latest && <p>Bản lưu từ {stamp(d.oldest)}{d.latest !== d.oldest && ' đến ' + stamp(d.latest)} · {d.shops.map(s => s.name).join(', ')}</p>}
          {!!d.missing.length && <Notice tone="warning">Thiếu {fmtNum(d.missing.length)} lượt đồng bộ theo shop và ngày. Chưa cộng tổng cả kỳ.
            <div className="mt-1">{d.missing.slice(0, 3).map(m => (d.shops.find(s => s.id === m.shop)?.name || m.shop) + ' · ' + fmtDate(m.day)).join(' / ')}{d.missing.length > 3 && '…'}</div>
          </Notice>}
          <p className="text-xs">Đồng bộ kỳ này chỉ lấy ngày còn thiếu hoặc còn đơn chờ quyết toán, kèm sao kê phát hành sau kỳ. Chỉ dùng nguồn TikToday, tách khỏi bản tạm tính cũ. Chưa trừ đầy đủ ADS, giá vốn và chi phí nội bộ để tính lãi.</p>
        </div>
      </Card>
      {d.total && <Breakdown data={d} total={d.total} />}
    </div>
  )
}

function Breakdown({ data, total: t }: { data: Snapshot; total: Totals }) {
  const [basis, setBasis] = useState<'orders' | 'bills'>('orders')
  const [day, setDay] = useState('')
  const byOrder = basis === 'orders'
  const revenue = byOrder ? 'orderRevenue' : 'revenue'
  const net = byOrder ? 'orderSettlement' : 'net'
  const heading = byOrder ? 'Đơn đặt trong kỳ' : 'Sao kê phát hành trong kỳ'
  return (
    <>
      <Segmented label="Mốc thời gian" value={basis} onChange={setBasis} options={[['orders', 'Ngày đặt đơn'], ['bills', 'Ngày sao kê']]} />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={heading} value={fmtNum(byOrder ? t.orders : t.statementCount)}
          sub={byOrder ? fmtNum(t.cancelled) + ' đơn hủy trong tổng đơn' : 'Gồm cả đơn đặt từ kỳ trước'} />
        <Stat label="Doanh thu đã quyết toán" value={fmtVnd(t[revenue])} sub="Doanh thu giao dịch đơn hàng" />
        <Stat label={byOrder ? 'Đã quyết toán theo đơn' : 'Quyết toán sau loại trừ'} value={fmtVnd(t[net])}
          sub={byOrder ? fmtNum(t.settledOrders) + ' đơn có sao kê' : 'Đã loại nhận tiền trước'} />
        {byOrder ? <Stat label="Chờ quyết toán · ước tính" value={fmtVnd(t.estimate)}
          sub={fmtNum(t.pendingOrders) + ' đơn · Doanh thu ước tính ' + fmtVnd(t.estRevenue)} />
          : <Stat label="Tổng gốc trên sao kê" value={fmtVnd(t.source)} sub={'Khoản loại trừ ' + fmtVnd(t.source - t.net)} />}
      </div>
      {byOrder ? <Notice>Chỉ tính các giao dịch đơn hàng đã ghép được với sao kê đã lưu. Khi đồng bộ, hệ thống tìm thêm sao kê sau kỳ cho đơn chưa có giao dịch. Số chờ quyết toán được hiển thị riêng.
        {t.replaced > 0 && ' Đã bỏ ước tính cũ của ' + fmtNum(t.replaced) + ' đơn.'}
        {t.excluded > 0 && ' Có ' + fmtNum(t.excluded) + ' đơn hủy, tạm giữ hoặc chưa thanh toán chưa có quyết toán.'}
      </Notice> : <Notice>Quyết toán theo sao kê gồm các điều chỉnh độc lập và khoản sàn đã trừ. Tổng gốc dùng đối chiếu với sàn, có thể khác tiền chuyển về ngân hàng.</Notice>}
      {(!!t.review || !!t.unmatched) && <Notice tone="warning">
        {t.unmatched > 0 && fmtNum(t.unmatched) + ' đơn chưa có số tiền đối ứng. '}
        {t.review > 0 && fmtNum(t.review) + ' mục cần kiểm tra. '}
        Số đã ghi nhận có thể chưa đủ. Xem chi tiết từng sao kê trước khi sử dụng.
      </Notice>}
      <Card title={heading} description="Cột xanh là doanh thu đã quyết toán, đường cam là số quyết toán cùng mốc thời gian. Đơn vị VND.">
        {byOrder && <p className="mb-2 text-sm text-ink-600">Bấm ngày trong bảng để tra mã đơn và sao kê.</p>}
        {data.daily.length > 1 && <div className="mb-4 h-56">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data.daily} margin={{ top: 12, right: 10, left: 4 }}>
              <CartesianGrid vertical={false} strokeDasharray="4 4" stroke="#e6efee" />
              <XAxis dataKey="day" tickFormatter={s => fmtDate(s).slice(0, 5)} fontSize={11} tickLine={false} axisLine={false} />
              <YAxis width={60} tickFormatter={n => compact.format(n)} fontSize={11} tickLine={false} axisLine={false} />
              <Tooltip labelFormatter={s => fmtDate(String(s))} formatter={n => fmtVnd(Number(n))} />
              <Bar name="Doanh thu đã quyết toán" dataKey={revenue} fill="#19665f" maxBarSize={42} radius={[4, 4, 0, 0]} />
              <Line name="Quyết toán" dataKey={net} stroke="#ed792e" strokeWidth={3} dot={{ r: 3 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>}
        <div className="prd"><Table stack paginate pageParam="syncDay" unit="ngày" head={[
          { label: 'Ngày' }, numberHead(byOrder ? 'Đơn đặt' : 'Sao kê'), numberHead('Doanh thu đã QT'),
          numberHead('Đã quyết toán'), numberHead(byOrder ? 'Chờ QT · ước tính' : 'Gốc trên sàn'), numberHead(byOrder ? 'Chưa ghép' : 'Loại trừ'),
        ]}>
          {[...data.daily].reverse().map(r => <tr key={r.day}>
            <Td label="Ngày">{byOrder && r.orders > 0
              ? <button type="button" className="min-h-9 font-medium text-brand-700 underline underline-offset-4" onClick={() => setDay(r.day)}>{fmtDate(r.day)}</button>
              : fmtDate(r.day)}</Td>
            <Td right label={byOrder ? 'Đơn đặt' : 'Sao kê'}>{fmtNum(byOrder ? r.orders : r.statementCount)}</Td>
            <Td right label="Doanh thu đã QT">{fmtVnd(r[revenue])}</Td>
            <Td right label="Đã quyết toán">{fmtVnd(r[net])}</Td>
            <Td right label={byOrder ? 'Chờ QT · ước tính' : 'Gốc trên sàn'}>{fmtVnd(byOrder ? r.estimate : r.source)}</Td>
            <Td right label={byOrder ? 'Chưa ghép' : 'Loại trừ'}>{byOrder ? fmtNum(r.unmatched) : fmtVnd(r.source - r.net)}</Td>
          </tr>)}
        </Table></div>
      </Card>
      {day && <OrderList day={day} onClose={() => setDay('')} />}
      {!byOrder && <Card title="Đối chiếu từng sao kê">
        {!data.statements.length ? <Empty>Chưa có sao kê trong kỳ.</Empty> :
          <div className="prd"><Table stack paginate pageParam="syncBill" unit="sao kê" head={[
            { label: 'Ngày' }, { label: 'Shop · Mã sao kê' }, numberHead('Giao dịch'), numberHead('Gốc trên sàn'), numberHead('Loại trừ'), numberHead('Còn lại'),
          ]}>
            {data.statements.map(b => <tr key={b.shop + ':' + b.id}>
              <Td label="Ngày">{fmtDate(b.date)}</Td>
              <Td label="Shop · Mã sao kê">{data.shops.find(s => s.id === b.shop)?.name} · {b.id}<div className="text-xs text-ink-600">{payment[b.payment] || b.payment || 'Chưa rõ thanh toán'}</div></Td>
              <Td right label="Giao dịch">{fmtNum(b.count)}</Td>
              <Td right label="Gốc trên sàn">{fmtVnd(b.source)}</Td>
              <Td right label="Loại trừ">{fmtVnd(b.source - b.net)}</Td>
              <Td right label="Còn lại">{fmtVnd(b.net)}</Td>
            </tr>)}
          </Table></div>}
      </Card>}
    </>
  )
}

type Detail = {
  shop: string; id: string; status: string; state: 'settled' | 'pending' | 'excluded' | 'missing'
  net: number | null; revenue: number | null; bills: string[]
}
const labels = { settled: 'Đã quyết toán', pending: 'Ước tính', excluded: 'Chưa tính', missing: 'Chưa ghép' }
const statuses: Record<string, string> = {
  CANCELLED: 'Đã hủy', UNPAID: 'Chưa thanh toán', ON_HOLD: 'Tạm giữ', COMPLETED: 'Hoàn tất', DELIVERED: 'Đã giao',
  IN_TRANSIT: 'Đang giao', AWAITING_SHIPMENT: 'Chờ gửi', PARTIALLY_SHIPPING: 'Gửi một phần', AWAITING_COLLECTION: 'Chờ lấy hàng',
}

type OrderPage = { total: number; page: number; size: number; rows: Detail[]; shops: { id: string; name: string }[] }

function OrderList({ day, onClose }: { day: string; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const [state, setState] = useState<'' | Detail['state']>('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(50)
  const query = useQuery({
    queryKey: ['tiktok', 'sync', day, 'orders', page, size, search.trim(), state],
    queryFn: () => get<OrderPage>(endpoint + '/orders', { date_from: day, date_to: day, page, size, q: search.trim(), state }),
    placeholderData: keepPreviousData,
  })
  const data = query.data
  return (
    <Drawer wide open title={'Đơn đặt ngày ' + fmtDate(day)} onClose={onClose} subtitle="Các khoản ước tính còn có thể thay đổi. Dấu — là chưa có số liệu.">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput className="min-w-0 flex-1" value={search} onChange={(v) => { setSearch(v); setPage(1) }}
          label="Tra mã đơn hoặc sao kê" placeholder="Nhập mã đơn hoặc mã sao kê" />
        <select className="!w-auto" aria-label="Lọc theo đối chiếu" value={state}
          onChange={(e) => { setState(e.target.value as '' | Detail['state']); setPage(1) }}>
          <option value="">Tất cả</option>
          {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      <ErrorBox error={query.error} onRetry={() => query.refetch()} />
      {query.isLoading ? <Spinner /> : data && (data.total === 0 ? <Empty>Không có đơn phù hợp.</Empty> :
        <div className="prd mt-4"><Table stack head={[
          { label: 'Shop · Đơn hàng' }, { label: 'Đối chiếu' }, numberHead('Doanh thu'), numberHead('Quyết toán'),
        ]}>
          {data.rows.map(r => <tr key={r.shop + ':' + r.id}>
            <Td label="Đơn hàng"><b>{r.id}</b><div className="text-xs">{data.shops.find(s => s.id === r.shop)?.name} · {statuses[r.status] ?? r.status}</div></Td>
            <Td label="Đối chiếu"><span className={r.state === 'settled' ? 'text-teal-700' : 'text-amber-800'}>{labels[r.state]}</span>
              {r.bills.map(s => <div key={s} className="text-xs">{s}</div>)}
            </Td>
            <Td right label="Doanh thu">{fmtVnd(r.revenue)}</Td>
            <Td right label="Quyết toán">{fmtVnd(r.net)}</Td>
          </tr>)}
        </Table>
          <Pagination page={data.page} pageSize={data.size} total={data.total} onPage={setPage} unit="đơn"
            onPageSize={(n) => { setSize(n); setPage(1) }} busy={query.isFetching} />
        </div>)}
    </Drawer>
  )
}
