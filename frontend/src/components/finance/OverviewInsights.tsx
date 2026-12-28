import { Link } from 'react-router-dom'
import { ArrowUpRight, CircleCheck, TriangleAlert } from 'lucide-react'
import { CHANNEL_LABEL, fmtVnd } from '../../lib/format'
import type { ExpenseAllocation } from '../../lib/types'
import type { ChannelSummary, Overview } from './OverviewValues'
import { Card } from '../ui'

export default function OverviewInsights({ channels, unmatched, data }: {
  channels: ChannelSummary[]; unmatched: ExpenseAllocation['unmatched']; data: Overview
}) {
  const items = channels.flatMap((c) => {
    const name = CHANNEL_LABEL[c.channel]
    const report = '/finance/' + c.channel
    const issues = []
    if (!data.reports[c.channel].daily.length) issues.push({ name, text: 'Chưa có dữ liệu bán hàng trong kỳ.', to: c.channel === 'retail' ? report : '/finance/imports' })
    if (c.profit != null && c.profit < 0) issues.push({ name, text: 'Lỗ tạm tính ' + fmtVnd(-c.profit), to: report })
    for (const text of new Set(c.warnings)) {
      const to = /giá vốn|sku/i.test(text) ? '/finance/costs' : report
      issues.push({ name, text, to })
    }
    return issues
  })
  for (const e of unmatched) items.push({ name: e.channel ? CHANNEL_LABEL[e.channel] : 'Chi phí', text: e.name + ' · ' + (e.reason ?? 'Chưa phân bổ'), to: '/finance/expenses' })
  return <div id="finance-checks" className="scroll-mt-20">
    <Card title={`Cần kiểm tra (${items.length})`} actions={<Link to="/finance/alerts" className="text-sm font-semibold text-brand-700">Tất cả cảnh báo →</Link>}>
      {!items.length && <p className="flex items-center gap-2 text-emerald-700"><CircleCheck size={16} />Chưa có vấn đề về nguồn dữ liệu hoặc khoản lỗ cần kiểm tra.</p>}
      {items.map(({ name, text, to }, i) => <Link key={i} to={to} className="flex items-center gap-3 rounded-lg p-2 text-sm hover:bg-orange-50">
        <TriangleAlert size={16} className="shrink-0 text-amber-600" />
        <span className="min-w-0 wrap-anywhere"><b>{name}</b> · {text}</span>
        <ArrowUpRight size={16} className="ml-auto shrink-0 text-brand-700" />
      </Link>)}
    </Card>
  </div>
}
