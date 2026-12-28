import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, FileSpreadsheet, Radio, Store } from 'lucide-react'
import { Link } from 'react-router-dom'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtStamp } from '../../lib/format'
import type { ShopDto } from '../master-model'
import { Badge, Card, Empty, ErrorBox, Spinner } from '../ui'
import type { FileLog, Listing } from './FinanceSettings'
import ShopeeImport from './ShopeeImport'

const linkStyle = 'inline-flex min-h-10 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline'

export default function ConnectionSettings() {
  const links = useQuery({ queryKey: ['tiktok-shops'], queryFn: () => get<Listing>('/tiktok-shop/shops') })
  const shops = useQuery({ queryKey: ['master', 'shops'], queryFn: () => get<ShopDto[]>('/master/shops') })
  const files = useQuery({ queryKey: ['imports', 'shopee'], queryFn: () => get<FileLog>('/imports') })
  const tt = links.data
  const active = tt?.shops.filter(s => s.linked && s.enabled) ?? []
  const log = files.data?.imports ?? []
  const branches = shops.data?.filter(s => s.channel === 'retail') ?? []
  const sp = shops.data?.filter(s => s.channel === 'shopee') ?? []
  return <div className="min-w-0 space-y-4">
    <Card title={<span className="flex items-center gap-2"><Radio size={18} className="text-teal-700" /> TikTok Shop</span>}
      description="Trạng thái liên kết đã ghi nhận trên hệ thống. Cấu hình TikToday chưa xác nhận việc nhận dữ liệu mới."
      actions={<Link to="/master/shops" className={linkStyle}>Quản lý shop <ArrowUpRight size={16} /></Link>}>
      {links.isLoading && <Spinner />}<ErrorBox error={links.error} onRetry={() => links.refetch()} />
      {tt && <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={tt.ready ? 'green' : 'amber'}>{tt.ready ? 'Đã cấu hình TikToday' : 'Chưa cấu hình TikToday'}</Badge>
          <Badge tone="blue">{tt.shops.filter(s => s.linked).length} shop đã liên kết</Badge>
          <Badge tone="gray">{active.length} shop bật đọc dữ liệu</Badge>
        </div>
        {tt.link_expires_at && <p className="text-xs text-ink-600">Liên kết ủy quyền đang chờ đến {fmtStamp(tt.link_expires_at)}</p>}
        {!tt.shops.length && <Empty>Chưa có shop TikTok. Mở Quản lý shop để xem các bước liên kết.</Empty>}
        <div className="grid gap-3 lg:grid-cols-2">
          {tt.shops.map(s => <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink-100 p-3" key={s.shop_id}>
            <div className="min-w-0 break-words text-sm"><b>{s.name}</b><p className="text-xs text-ink-500">{s.region} · {s.shop_id}</p></div>
            <div className="flex flex-wrap gap-1">
              <Badge tone={s.linked ? 'green' : 'amber'}>{s.linked ? 'Đã liên kết' : 'Cần liên kết lại'}</Badge>
              <Badge tone="gray">{s.enabled ? 'Bật đọc' : 'Đã tắt'}</Badge>
            </div>
          </div>)}
        </div>
        <Link to="/finance/tiktok" className={linkStyle}>Mở báo cáo TikTok Shop <ArrowUpRight size={15} /></Link>
      </div>}
    </Card>
    <ErrorBox error={shops.error} onRetry={() => shops.refetch()} />
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><FileSpreadsheet size={18} className="text-orange-600" /> Shopee</span>}
        description="Dữ liệu từ file · Chưa kết nối API" actions={<ShopeeImport />}>
        {files.isLoading && <Spinner />}<ErrorBox error={files.error} onRetry={() => files.refetch()} />
        {files.data && ['shopee_orders', 'shopee_ads'].map((kind, i) => {
          const file = log.find(f => f.kind === kind)
          return <div key={kind} className="border-b border-ink-100 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b>{i ? 'Dịch vụ hiển thị' : 'Đơn hàng Order.all'}</b>
              <Badge tone={file ? 'green' : 'amber'}>{file ? fmtNum(file.rows_total) + ' dòng' : 'Chưa nhập'}</Badge>
            </div>
            {file && <p className="mt-1 text-xs text-ink-500">Nhập gần nhất {fmtStamp(file.created_at)}
              {file.period_start && <> · {fmtDate(file.period_start)} – {fmtDate(file.period_end)}</>}</p>}
          </div>
        })}
        {shops.data && <p className="mt-3 text-xs text-ink-500">Danh mục Shopee · {sp.map(s => s.name).join(', ') || 'Chưa khai báo shop'}</p>}
        <Link to="/finance/shopee" className={linkStyle}>Mở báo cáo Shopee <ArrowUpRight size={15} /></Link>
      </Card>
      <Card title={<span className="flex items-center gap-2"><Store size={18} className="text-indigo-600" /> Bán lẻ</span>}
        description="Dữ liệu nội bộ · Chỉ đơn hoàn thành được tính vào báo cáo">
        {shops.isLoading && <Spinner />}
        {shops.data && !branches.length && <p className="rounded-xl bg-ink-50 p-4 text-sm text-ink-600">Chưa khai báo cửa hàng bán lẻ. Đơn hoàn thành vẫn được ghi nhận theo giá vốn đã lưu.</p>}
        {branches.map(s => <div key={s.id} className="flex flex-wrap justify-between gap-2 border-b border-ink-100 py-3 text-sm">
          <b>{s.name} · {s.code}</b><Badge tone={s.status === 'active' ? 'green' : 'gray'}>{s.status === 'active' ? 'Hoạt động' : 'Tạm ngưng'}</Badge>
        </div>)}
        <Link to="/finance/retail" className={linkStyle}>Xem đơn bán lẻ <ArrowUpRight size={15} /></Link>
      </Card>
    </div>
  </div>
}
