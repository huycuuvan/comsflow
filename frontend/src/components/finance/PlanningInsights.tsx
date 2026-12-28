import { ArrowRight, CircleAlert, Database } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Card, Empty, Table, Td } from '../ui'
import { CHANNEL_LABEL, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import { costs, forecast, labels, signals, type Context, type Metric } from './PlanningTypes'

export default function PlanningInsights(ctx: Context) {
  const { plan, report, data, open, scope } = ctx
  const alerts = signals(ctx)
  const keys: Metric[] = ['gmv', 'profit', ...costs]
  return <>
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Cần can thiệp" description="So sánh với tốc độ hiện tại và hạn mức đã đặt">
        {!alerts.length && <Empty>{plan && report.actual.gmv ? 'Chưa có chỉ tiêu cần điều chỉnh.' : 'Chưa đủ căn cứ đánh giá kết quả kinh doanh.'}</Empty>}
        {alerts.map(({ text, reason, tab }, i) =>
          <button key={i} className="mb-2 flex w-full items-center gap-3 rounded-xl bg-orange-50 p-3 text-left hover:bg-orange-100" onClick={() => open(tab)}>
            <CircleAlert size={17} className="shrink-0 text-orange-700" />
            <span className="min-w-0 wrap-anywhere"><b className="text-sm">{text}</b><span className="mt-1 block text-xs text-ink-700">{reason}</span></span>
            <ArrowRight className="ml-auto shrink-0" size={16} />
          </button>)}
      </Card>
      <Card title="Nguồn và độ đầy đủ" description="Số ngày có dữ liệu bán hàng trong thời gian đã qua">
        {!data.elapsed && <Empty>Tháng này chưa bắt đầu.</Empty>}
        {Object.entries(report.coverage).map(([key, n]) => <div key={key} className="mb-4">
          <div className="mb-1 flex items-center justify-between gap-2 text-sm"><span className="flex items-center gap-2"><Database size={14} />{CHANNEL_LABEL[key]}</span><b>{n} / {data.elapsed} ngày</b></div>
          <div className="h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full bg-teal-600" style={{ width: 100 * n / data.elapsed + '%' }} /></div>
        </div>)}
        <p className="text-xs text-ink-500">Nguồn là báo cáo lãi lỗ theo kỳ. Ngày không có đơn hoặc chưa đồng bộ không được tính vào số ngày có dữ liệu.</p>
        <ul className="mt-3 space-y-2 text-sm text-amber-900">{report.warnings.map((w) => <li className="rounded-lg bg-amber-50 p-2" key={w}>{w}</li>)}</ul>
        <Link to={scope === 'all' ? '/finance' : '/finance/' + scope} className="mt-3 inline-block text-sm font-semibold text-brand-700">Kiểm tra báo cáo nguồn →</Link>
      </Card>
    </div>
    {plan ? <Card title="Dự báo cuối tháng" description="Lấy số thực tế chia cho số ngày đã qua rồi nhân số ngày của tháng. Dự báo có thể thấp khi dữ liệu chưa đủ.">
      <Table head={['Chỉ tiêu', 'Mục tiêu', 'Thực tế', 'Dự báo', 'Dự báo / Mục tiêu', 'Đánh giá'].map((label,i) => ({ label, right: i > 0 }))}>
        {keys.map((k) => {
          const actual = report.actual[k], projected = forecast(actual, data)
          const target = plan.targets[k], cost = costs.includes(k)
          const score = projected == null ? 0 : (cost ? target - projected : projected - target)
          return <tr key={k}><Td>{labels[k]}</Td><Td right>{fmtVnd(target)}</Td><Td right>{fmtVnd(actual)}</Td>
            <Td right>{fmtVnd(projected)}</Td><Td right>{fmtPct(target > 0 && projected != null ? projected / target : null)}</Td>
            <Td right><span className={profitClass(score)}>{projected == null ? 'Thiếu nguồn' : cost ? score < 0 ? 'Vượt mức' : 'Trong hạn mức' : score < 0 ? 'Dưới mục tiêu' : 'Đạt mục tiêu'}</span></Td></tr>
        })}
      </Table>
    </Card> : <button className="font-semibold text-brand-700" onClick={() => open('business')}>Lập kế hoạch để xem dự báo →</button>}
  </>
}
