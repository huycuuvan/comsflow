import { useQuery } from '@tanstack/react-query'
import { History } from 'lucide-react'
import { useState } from 'react'
import { get } from '../../lib/api'
import { fmtStamp } from '../../lib/format'
import { Badge, Button, Card, Empty, ErrorBox, Spinner } from '../ui'
import { displayValue, formulas, groups, metrics, type Metric, type Rule } from './FinanceSettings'

type Entry = {
  id: number; at: string; user: string; group: keyof typeof groups
  changes: Record<string, { before?: string | number | Rule; after: string | number | Rule }>
}

export default function SettingsHistory() {
  const [offset, setOffset] = useState(0)
  const q = useQuery({ queryKey: ['settings', 'history', offset], queryFn: () =>
    get<{ items: Entry[]; more: boolean }>('/settings/finance/history', { offset }) })
  return <Card title="Lịch sử thiết lập" description="Công thức và ngưỡng cảnh báo · Giờ Việt Nam · Bản ghi cũ có thể chỉ có giá trị sau khi lưu.">
    {q.isLoading && <Spinner />}<ErrorBox error={q.error} onRetry={() => q.refetch()} />
    {q.data && !q.data.items.length && <Empty>Chưa có lần lưu thiết lập nào trong danh sách này.</Empty>}
    {q.data?.items.map(item => <article key={item.id} className="relative ml-3 border-l border-teal-100 pb-6 pl-6 text-sm">
      <span className="absolute top-0 -left-3.5 rounded-full bg-teal-50 p-1.5 text-teal-700"><History size={15} /></span>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <b className="break-all">{item.user}</b><Badge tone="blue">{groups[item.group]}</Badge>
        <time className="ml-auto text-xs text-ink-500">{fmtStamp(item.at)}</time>
      </div>
      {Object.entries(item.changes).map(([key, change]) => <div key={key} className="mb-2 grid items-center gap-2 rounded-xl bg-ink-50 p-3 lg:grid-cols-[1fr_1fr_auto_1fr]">
        <span className="font-medium">{item.group === 'finance_alerts' ? metrics[key as Metric] : formulas[item.group].find(f => f.key === key)?.label ?? key}</span>
        <span className="text-ink-500">{displayValue(item.group, key, change.before)}</span>
        <span className="text-ink-400">→</span><strong className="text-teal-800">{displayValue(item.group, key, change.after)}</strong>
      </div>)}
    </article>)}
    {(offset > 0 || q.data?.more) && <div className="flex flex-wrap items-center justify-end gap-2">
      <Button variant="secondary" disabled={!offset} onClick={() => setOffset(offset - 20)}>Trước</Button>
      <span className="text-sm">Trang {1 + offset / 20}</span>
      <Button variant="secondary" disabled={!q.data?.more} onClick={() => setOffset(offset + 20)}>Sau</Button>
    </div>}
  </Card>
}
