import { useSearchParams } from 'react-router-dom'
import { Boxes, ChartColumn, Users } from 'lucide-react'
import { fmtNum, fmtVnd } from '../../lib/format'
import { Card, Empty } from '../ui'
import { Breakdown, Metrics, RateHeader, Trend } from './ReturnOverview'
import ReturnProductAnalysis from './ReturnProductAnalysis'
import ReturnCustomerAnalysis from './ReturnCustomerAnalysis'
import { ReturnList } from './ReturnDetailDrawer'
import { affected, caption, group, kinds, state, total, type Entry, type View } from './ReturnTypes'

export function Ranking({ title, rows, by, open }: { title: string; rows: Entry[]; by: (r: Entry) => string; open: View['open'] }) {
  const groups = group(rows, by)
  return <Card title={title} description="Xếp theo số lượt · Bấm để xem từng đơn">
    {!rows.length ? <Empty>Chưa có dữ liệu để xếp hạng.</Empty> : <div className="max-h-64 space-y-1 overflow-y-auto">
      {groups.map(g => <button key={g.name} onClick={() => open({ title: g.name, rows: g.rows })}
        className="block w-full rounded-lg p-2 text-left text-xs hover:bg-ink-50">
        <span className="mb-2 flex items-start justify-between gap-3">
          <span className="min-w-0 break-words font-medium">{g.name}</span>
          <span className="shrink-0 tabular-nums text-ink-500">{caption(g.rows)}</span>
        </span>
        <span className="block h-1.5 rounded-full bg-ink-100"><span className="block h-full rounded-full bg-gradient-to-r from-teal-800 to-teal-500"
          style={{ width: 100 * g.rows.length / groups[0].rows.length + '%' }} /></span>
      </button>)}
    </div>}
  </Card>
}

const views = [['summary', 'Tình hình hoàn', ChartColumn], ['products', 'Sản phẩm', Boxes], ['customers', 'Khách hàng', Users]] as const

export default function ReturnRefunds(props: View) {
  const [params, setParams] = useSearchParams()
  const view = views.find(([key]) => key === params.get('analysis'))?.[0] ?? 'summary'
  function select(key: string) {
    const next = new URLSearchParams(params)
    next.set('analysis', key)
    next.delete('customerPage')
    next.delete('productPage')
    setParams(next, { replace: true })
  }
  return <>
    <nav aria-label="Phân tích hoàn hàng" className="flex flex-wrap gap-x-4 border-b border-ink-200 sm:gap-x-6">
      {views.map(([key, title, Icon]) => <button key={key} aria-pressed={view === key} onClick={() => select(key)}
        className="flex items-center gap-1.5 border-b-2 border-transparent py-3 text-xs font-semibold text-ink-600 hover:text-teal-800 aria-pressed:border-brand-600 aria-pressed:text-brand-700 sm:text-sm">
        <Icon size={16} className="hidden sm:block" />{title}
      </button>)}
    </nav>
    {view === 'summary' ? props.rows.length ? <><RefundSummary {...props} /><ReturnList {...props} /></> : <Empty>Chưa ghi nhận yêu cầu trả hàng hoặc hoàn tiền trong kỳ.</Empty>
      : props.data.basis !== 'placed' ? <Empty>Chọn “Theo ngày đặt đơn” để đối chiếu với tất cả đơn giao thành công cùng kỳ.</Empty>
      : view === 'products' ? <ReturnProductAnalysis {...props} /> : <ReturnCustomerAnalysis {...props} />}
  </>
}

function RefundSummary({ data, rows, open }: View) {
  const paid = rows.filter(r => r.paid && r.refund != null)
  const partial = paid.filter(r => r.partial)
  const review = rows.filter(r => !r.paid && !r.rejected)
  return <>
    <RateHeader data={data} metric="delivered" open={open}>
      Tính mỗi đơn giao thành công có yêu cầu trả hàng hoặc chỉ hoàn tiền sau giao một lần, kể cả hoàn một phần và yêu cầu bị từ chối.
      Các thẻ bên dưới theo dõi toàn bộ yêu cầu. Tiền đã hoàn chỉ tính khi có xác nhận chi.
    </RateHeader>
    <Metrics open={open} items={[
      ['Yêu cầu trả / hoàn', rows, fmtNum(rows.length), caption(rows)],
      ['Chờ xác nhận chi', review, fmtNum(review.length), 'Chưa có xác nhận đã hoàn tiền'],
      ['Đã hoàn một phần', partial, fmtNum(partial.length), 'Lượt chi thấp hơn giá trị đơn'],
      ['Đã hoàn tiền', paid, fmtVnd(total(paid, 'refund')), fmtNum(paid.length) + ' lượt có số tiền'],
    ]} />
    <div className="grid gap-4 xl:grid-cols-2">
      <Trend rows={rows.filter(affected)} data={data} open={open} metric="delivered" />
      <Breakdown rows={rows} title="Loại yêu cầu" by={r => kinds[r.kind]} open={open} />
      <Ranking rows={rows} title="Lý do khách yêu cầu" by={r => r.reason} open={open} />
      <Ranking rows={rows} title="Tiến độ xử lý" by={state} open={open} />
    </div>
  </>
}
