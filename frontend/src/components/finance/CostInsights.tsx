import { useState } from 'react'
import { fmtVnd } from '../../lib/format'
import { Card, Empty } from '../ui'
import type { CostProps, Finding } from './CostTypes'

const levels = { 'Ưu tiên': 'bg-rose-50 text-rose-800', 'Theo dõi': 'bg-amber-50 text-amber-800', 'Thiếu dữ liệu': 'bg-sky-50 text-sky-800' }

export default function CostInsights({ alerts, open, go }: { alerts: Finding[]; open: CostProps['open']; go: (i: number) => void }) {
  const [filter, setFilter] = useState('')
  const rows = alerts.filter(a => !filter || a.level === filter).sort((a, b) =>
    Object.keys(levels).indexOf(a.level) - Object.keys(levels).indexOf(b.level) || (b.value ?? 0) - (a.value ?? 0))
  return <>
    <div className="grid gap-3 sm:grid-cols-3">
      {Object.entries(levels).map(([level, color]) => <button key={level} aria-pressed={filter === level} onClick={() => setFilter(filter === level ? '' : level)}
        className={`flex items-center justify-between rounded-xl border border-ink-100 px-4 py-3 font-medium aria-pressed:ring-2 aria-pressed:ring-teal-700 ${color}`}>
        {level}<b className="text-2xl">{alerts.filter(a => a.level === level).length}</b>
      </button>)}
    </div>
    <Card title="Cảnh báo & cơ hội tiết kiệm" description="Chênh lệch dùng để rà soát. Các khoản có thể trùng nhau nên không cộng thành số tiền tiết kiệm.">
      {!rows.length ? <Empty title="Chưa có cảnh báo phù hợp">Chỉ đánh giá chỉ số có đủ dữ liệu.</Empty> :
        <div className="divide-y divide-ink-100">
          {rows.map((a, i) => <button key={i} onClick={() => a.detail ? open(a.detail) : go(a.tab)}
            className="flex w-full flex-wrap items-center gap-3 py-4 text-left hover:bg-ink-50">
            <span className={`rounded-md px-2 py-1 text-xs font-medium ${levels[a.level]}`}>{a.level}</span>
            <span className="min-w-0 flex-1 basis-60"><b className="break-words text-sm">{a.title}</b><span className="mt-1 block text-xs leading-5 text-ink-600">{a.text}</span></span>
            <span className="ml-auto text-right text-sm font-semibold">{a.value != null && fmtVnd(a.value)}<span className="block text-xs text-brand-700">Xem chi tiết →</span></span>
          </button>)}
        </div>}
    </Card>
    <p className="text-xs leading-5 text-ink-500">Các kiểm tra riêng của báo cáo chi phí gồm tỷ trọng tăng từ 2 điểm phần trăm, chi vượt ngân sách tháng, vận chuyển từ 2 lần trung vị, chi VIDEO cao hơn doanh thu được ghi nhận hoặc mã bị lỗ. Hệ thống không tự thay đổi ngân sách.</p>
  </>
}
