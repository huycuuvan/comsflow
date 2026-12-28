import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { usePeriodState } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { CHANNEL_LABEL } from '../../lib/format'
import type { Alert, Channel } from '../../lib/types'
import { Badge, ErrorBox } from '../ui'
import { severityLabels } from './FinanceSettings'

export default function ThresholdNotices({ channel, alerts }: { channel: Channel | 'all'; alerts?: Alert[] }) {
  const { from, to } = usePeriodState()
  const q = useQuery({ enabled: alerts === undefined, queryKey: ['alerts', from, to], queryFn: () => get<Alert[]>('/alerts', { date_from: from, date_to: to }) })
  const items = (alerts ?? q.data)?.filter(a => a.code.startsWith('threshold-') && (channel === 'all' || channel === a.channel)) ?? []
  if (!alerts && q.isError) return <ErrorBox error={q.error} onRetry={() => q.refetch()} />
  if (!items.length) return null
  return <details open={items.length <= 3} className="my-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-ink-800">
    <summary className="cursor-pointer font-semibold">Cảnh báo theo ngưỡng đã cài · {items.length}</summary>
    <ul className="my-2 divide-y divide-amber-100">
      {items.map(a => <li key={a.channel + a.code} className="flex flex-wrap items-center gap-2 py-2">
        <Badge tone={a.severity === 'danger' ? 'red' : a.severity === 'info' ? 'blue' : 'amber'}>{severityLabels[a.severity]}</Badge>
        <b>{CHANNEL_LABEL[a.channel]}</b><span>{a.message}</span>
      </li>)}
    </ul>
    <div className="flex flex-wrap gap-4 text-xs font-semibold text-brand-700">
      <Link to="/finance/alerts">Tất cả cảnh báo →</Link>
      <Link to="/finance/settings?panel=alerts">Điều chỉnh ngưỡng →</Link>
    </div>
  </details>
}
