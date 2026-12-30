import ThroughNotice from './ThroughNotice'
import { useQuery } from '@tanstack/react-query'
import { Boxes, Clock3, Package, RefreshCw, Shirt, ShoppingBag } from 'lucide-react'
import { Link } from 'react-router-dom'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, shiftIso } from '../../lib/format'
import { SyncButton, SyncProgress } from './TikTokSyncJob'
import { Button, Card, Empty, ErrorBox, Notice, Spinner } from '../ui'
import OrderGeography from './OrderGeography'
import { shirtQty, soldQty, type OrderStats } from './OrderTypes'
import OrderVariantMatrix from './OrderVariantMatrix'

const exclusions = [
  ['unpaid', 'Chưa thanh toán'], ['hold', 'Chờ xác nhận'], ['cancelled', 'Đã hủy'],
  ['returned', 'Đã hoàn'], ['unknown', 'Thiếu thông tin'], ['partial', 'Hủy / hoàn một phần'],
]

function Totals({ data }: { data: OrderStats }) {
  const connected = data.shops.length > 0
  const items = connected ? data.orders.flatMap(o => o.lines) : []
  const shirts = shirtQty(items)
  const combos = soldQty(items.filter(l => l.combo))
  const kpis = [
    ['Đơn hợp lệ', connected ? data.orders.length : null, ShoppingBag, 'Đếm mỗi đơn một lần'],
    ['Số bán', soldQty(items), Package, fmtNum(combos) + ' combo / bộ'],
    ['Số áo quy đổi', shirts, Shirt, shirts == null ? 'Thiếu thông tin phân loại' : 'Đã tách số áo trong combo'],
    ['Sản phẩm có đơn', connected ? data.products.length : null, Boxes, 'Theo mã hoặc sản phẩm sàn'],
  ] as const
  return <section className="overflow-hidden rounded-2xl bg-linear-to-br from-[#122f36] via-[#114c4b] to-[#0c796a] px-4 py-5 text-white shadow-sm sm:px-6">
    <div className="grid grid-cols-2 gap-x-3 gap-y-5 lg:grid-cols-4">
      {kpis.map(([label, value, Icon, note]) => <div key={label} className="min-w-0 space-y-1 lg:border-l lg:border-white/15 lg:pl-5 lg:first:border-0 lg:first:pl-0">
        <div className="flex items-center gap-2 text-xs font-medium text-teal-50 sm:text-sm"><Icon size={16} aria-hidden />{label}</div>
        <div className="text-2xl font-bold tabular-nums sm:text-3xl">{fmtNum(connected ? value : null)}</div>
        {connected && <div className="text-[11px] text-teal-100 sm:text-xs">{note}</div>}
      </div>)}
    </div>
    {connected && <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/20 pt-3 text-xs text-teal-50">
      {exclusions.map(([key, label]) => <span key={key}>{label} <b className="ml-1 text-white">{fmtNum(data.excluded[key] ?? (key === 'returned' ? null : 0))}</b></span>)}
    </div>}
  </section>
}

export default function OrderQuickStats({ from, to, area }: { from: string; to: string; area: boolean }) {
  const query = useQuery({
    queryKey: ['tiktok', 'orders', 'placed', from, to],
    queryFn: () => get<OrderStats>('/pnl/tiktok/orders/stats', { date_from: from, date_to: to }),
    retry: false, staleTime: 60_000, refetchOnWindowFocus: false,
  })
  // A single day is compared with the day before it, so that day is synced too.
  const sync = <SyncButton from={from === to ? shiftIso(from, -1) : from} to={to} label="Đồng bộ đơn hàng" />
  if (query.isLoading) return <Spinner variant="cards" label="Đang đọc đơn hàng TikTok…" />
  if (query.isError) return <div className="space-y-3">
    <SyncProgress />
    <ErrorBox error={query.error} onRetry={() => query.refetch()} />
    {sync}
  </div>
  const data = query.data
  if (!data) return null
  const period = from === to ? fmtDate(from) : fmtDate(from) + ' – ' + fmtDate(to)
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-semibold text-ink-900">{area ? 'Đơn theo khu vực' : 'Sức bán sản phẩm'} · {period}</h2>
        {!!data.shops.length && <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
          <Clock3 size={13} />TikToday · {data.shops.length} shop · {data.saved ? 'Đồng bộ lúc' : 'Đọc lúc'} {data.at}
        </p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!!data.shops.length && sync}
        <Button size="sm" variant="secondary" loading={query.isFetching} onClick={() => query.refetch()}>
          <RefreshCw size={14} />Làm mới
        </Button>
      </div>
    </div>
    <SyncProgress />
    <ThroughNotice through={data.through} />
    {!!data.disconnected && <Notice tone="warning">Có {data.disconnected} shop mất liên kết, chưa được tính vào thống kê.</Notice>}
    <Totals data={data} />
    {!data.shops.length ? <Card title={area ? 'Phân bổ đơn theo miền và tỉnh thành' : 'Sản phẩm bán chạy'}>
      <Empty title="Chưa có shop TikTok được liên kết và bật">
      <span className="block">{area ? 'Liên kết shop để xem số đơn và sản phẩm theo tỉnh nhận hàng.' : 'Liên kết shop để xem số bán theo mẫu, kiểu, màu và size.'}</span>
      <Link className="mt-3 inline-block font-semibold text-brand-700 underline" to="/finance/imports">Kiểm tra kết nối TikToday</Link>
    </Empty></Card> : <>
      <p className="text-xs leading-5 text-ink-500">
        Chỉ tính đơn đã qua thời gian chờ xác nhận. Đơn hủy hoặc hoàn một phần chỉ tính số lượng còn lại.
        Chỉ trừ lượt hoàn do TikToday cung cấp. Dấu — ở mục đã hoàn nghĩa là chưa có thông tin xác nhận.
      </p>
      {!data.orders.length ? <Empty title="Chưa có đơn hợp lệ trong kỳ">Chọn ngày khác hoặc làm mới sau khi shop có đơn.</Empty>
        : area ? <OrderGeography key={query.dataUpdatedAt} data={data} />
        : <Card title="Sản phẩm bán chạy" padded={false}
          description={data.compare ? (data.today ? 'So với cùng giờ hôm qua' : 'So với ngày liền trước') + ' · Chọn sản phẩm để xem phân loại'
            : 'Chọn sản phẩm để xem phân loại · Chọn một ngày để so sánh với hôm trước'}>
          <OrderVariantMatrix key={query.dataUpdatedAt} data={data} />
        </Card>}
    </>}
  </>
}
