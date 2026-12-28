import { fmtPct } from '../../lib/format'
import { Breakdown, Metrics, RateHeader, Trend } from './ReturnOverview'
import { Ranking } from './ReturnRefunds'
import { orderCount, refused, resolvedDeliveries, type View } from './ReturnTypes'

export default function ReturnFailures({ data, rows, open }: View) {
  const failed = rows.filter(r => r.kind === 'failed')
  const recovered = resolvedDeliveries(rows)
  const denied = failed.filter(refused)
  const count = orderCount(rows)
  return <>
    <RateHeader data={data} metric="resolved" open={open}>
      Tính trên đơn giao thành công và đơn giao thất bại. Đơn đang giao chưa có kết quả. Đơn phát lại thành công được tính vào nhóm giao thành công.
    </RateHeader>
    <Metrics open={open} items={[
      ['Đơn từng giao lỗi', rows, undefined, 'Gồm cả đơn phát lại thành công'],
      ['Khách từ chối nhận', denied, undefined, 'Có lý do từ chối cụ thể'],
      ['Chờ hàng về', failed.filter(r => r.awaiting), failed.some(r => r.request) ? undefined : '—', 'Theo hồ sơ kho'],
      ['Phát lại thành công', recovered, undefined, fmtPct(count ? orderCount(recovered) / count : null) + ' số đơn từng giao lỗi'],
    ]} />
    <div className="grid gap-4 xl:grid-cols-2">
      <Trend data={data} rows={failed} open={open} metric="resolved" />
      <Breakdown title="Hành trình kiện hàng" rows={rows} open={open} by={r => r.kind === 'redelivered' ? 'Đã phát lại'
        : r.received ? 'Kho đã nhận' : r.overdue ? 'Quá hạn' : r.awaiting ? 'Chờ về kho' : 'Cần đối chiếu'} />
      <Ranking rows={failed} by={r => r.carrier} title="Đơn vị vận chuyển" open={open} />
      <Ranking rows={failed} by={r => r.reason} title="Lý do giao thất bại" open={open} />
    </div>
    <p className="text-xs text-ink-500">Chỉ xếp vào nhóm khách từ chối khi lý do nêu rõ. Đơn trễ, sai địa chỉ hoặc chưa liên hệ được không tự tính là khách bom hàng.</p>
  </>
}
