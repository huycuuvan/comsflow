import { useState } from 'react'
import { ArrowDownRight, Boxes, CircleDollarSign, ShoppingBag, TrendingUp, WalletCards } from 'lucide-react'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Card, Notice } from '../ui'
import { pct, type Report } from './ShopeeTypes'
import ShopeeOverview from './ShopeeOverview'
import ShopeeOrders from './ShopeeOrders'
import ShopeeCosts from './ShopeeCosts'
import ShopeeDetailDrawer from './ShopeeDetailDrawer'

export default function ShopeeDashboard({ view, data }: { view: 'summary' | 'orders' | 'costs'; data: Report }) {
  const [selected, select] = useState('')
  const t = data.total
  const props = { data, select }
  if (!data.orders.length && !data.campaigns.length) return (
    <Card className="overflow-hidden" padded={false}>
      <div className="bg-linear-to-br from-[#103338] to-teal-700 p-6 text-white sm:p-9">
        <ShoppingBag className="mb-4 text-orange-300" size={32} />
        <h2 className="text-xl font-semibold">Chưa có dữ liệu Shopee trong kỳ</h2>
        <p className="mt-2 text-sm text-teal-50">Chọn kỳ đã nhập hoặc bấm “Nhập dữ liệu Shopee” để bắt đầu.</p>
      </div>
      <div className="grid gap-4 p-5 text-sm sm:grid-cols-2">
        <div><b>01 · Đơn hàng</b><p className="mt-1 text-ink-500">Xuất Order.all với tất cả trạng thái, kể cả đơn hủy và trả hàng.</p></div>
        <div><b>02 · Quảng cáo</b><p className="mt-1 text-ink-500">Chọn Dịch vụ Hiển thị cùng kỳ để tính chi phí quảng cáo.</p></div>
      </div>
    </Card>
  )
  const spend = t.fees + (t.adsActual ?? 0) + (t.cogs ?? 0) + t.agency + t.ops
  const partial = t.cogs == null || t.adsActual == null || t.profit == null
  const kpis = [
    { label: 'Đơn không hủy', value: fmtNum(t.orders), sub: `${t.canceledOrders} hủy · ${t.returnedOrders} có hoàn`, Icon: Boxes },
    { label: partial ? 'Chi phí đã biết' : 'Tổng chi phí', value: fmtVnd(spend), sub: partial ? 'Số liệu tạm tính' : `${pct(spend, t.net)} doanh thu`, Icon: WalletCards },
    { label: 'Lợi nhuận', value: fmtVnd(t.profit), sub: t.profit == null ? 'Cần đối chiếu' : 'Sau vận hành', Icon: CircleDollarSign },
    { label: 'Biên lợi nhuận', value: pct(t.profit, t.net), sub: 'Trên doanh thu thuần', Icon: t.profit != null && t.profit < 0 ? ArrowDownRight : TrendingUp },
  ]
  return (
    <div className="prd min-w-0 space-y-5">
      {!!data.orders.length && <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-sm xl:flex">
        <div className="relative isolate flex min-w-0 flex-col justify-center overflow-hidden bg-linear-to-br from-[#12353a] via-[#125d58] to-teal-600 p-5 text-white xl:w-[26%]">
          <div className="absolute -top-10 -right-9 -z-10 size-40 rounded-full border-[20px] border-white/5 ring-20 ring-white/5" />
          <span className="flex items-center gap-2 text-xs font-semibold tracking-wide text-teal-50"><ShoppingBag className="text-orange-300" size={16} /> DOANH THU THUẦN</span>
          <strong className="my-2 text-2xl tracking-tight">{fmtVnd(t.net)}</strong>
          <span className="text-xs text-teal-50">Sau hoàn và dự phòng</span>
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-px bg-ink-100 md:grid-cols-4">
          {kpis.map(({ label, value, sub, Icon }, i) => <div className="bg-white p-3 sm:p-4" key={label}>
            <Icon size={19} className={i === 1 ? 'mb-2 text-orange-600' : 'mb-2 text-teal-700'} />
            <div className="text-xs text-ink-600">{label}</div>
            <strong className="my-1 block break-words text-base tracking-tight text-ink-900 sm:text-lg">{value}</strong>
            <span className="text-xs text-ink-500">{sub}</span>
          </div>)}
        </div>
      </div>}
      {!data.orders.length && <Notice tone="warning">Mới có quảng cáo. Nhập Order.all cùng kỳ để xem doanh thu và lợi nhuận.</Notice>}
      {data.warnings.length > 0 && <Notice tone="warning"><details>
        <summary className="cursor-pointer font-semibold">Số liệu tạm tính · {data.warnings.length} lưu ý {t.missingCostLines ? `· ${t.missingCostLines} dòng thiếu giá vốn` : ''} {t.review ? `· ${t.review} đơn cần kiểm tra hoàn tiền` : ''}</summary>
        <ul className="mt-2 list-disc space-y-1 pl-4">{data.warnings.map(w => <li key={w}>{w}</li>)}</ul>
      </details></Notice>}
      {view === 'orders' ? <ShopeeOrders {...props} /> : view === 'costs' ? <ShopeeCosts {...props} /> : <ShopeeOverview {...props} />}
      <details className="rounded-xl border border-ink-100 bg-white p-4 text-sm">
        <summary className="cursor-pointer font-medium">Nguồn dữ liệu · {fmtNum(data.orders.length)} đơn · {data.periods.length} kỳ quảng cáo · {data.combos} dòng nghi combo</summary>
        <p className="my-2 text-ink-600">Phí sàn chỉ tính một lần cho mỗi đơn. Dự phòng tính trên phần còn lại sau hoàn. Không trừ phí vận chuyển dự kiến.</p>
        {data.periods.map(p => <p key={p.from + p.to}>{fmtDate(p.from)} – {fmtDate(p.to)} · {fmtVnd(p.spend)} trước thuế</p>)}
      </details>
      {selected && <ShopeeDetailDrawer data={data} code={selected} close={() => select('')} />}
    </div>
  )
}
