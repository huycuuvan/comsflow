import ThroughNotice from '../../components/finance/ThroughNotice'
import ThresholdNotices from '../../components/finance/ThresholdNotices'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, ChartNoAxesCombined, Layers3 } from 'lucide-react'
import { ErrorBox, PageHeader, Spinner } from '../../components/ui'
import { usePeriod } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { CHANNEL_LABEL, fmtDate, monthEnd, monthStart, shiftIso } from '../../lib/format'
import type { Channel } from '../../lib/types'
import type { Overview } from '../../components/finance/OverviewValues'
import OverviewSummary from '../../components/finance/OverviewSummary'
import OverviewTrend from '../../components/finance/OverviewTrend'
import ChannelPerformance, { ChannelShare } from '../../components/finance/ChannelPerformance'
import OverviewCostChart from '../../components/finance/OverviewCostChart'
import OverviewComparison from '../../components/finance/OverviewComparison'
import OverviewInsights from '../../components/finance/OverviewInsights'

function useOverview(from: string, to: string) {
  return useQuery({ queryKey: ['overview', from, to], queryFn: () => get<Overview>('/pnl/overview', { date_from: from, date_to: to }) })
}

export default function OverviewPage() {
  const { from, to } = usePeriod()
  const compare = useSearchParams()[0].get('report') === 'compare'
  const [filter, setFilter] = useState<Channel | 'all'>('all')
  const scope = compare ? 'all' : filter
  const q = useOverview(from, to)
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
  const priorTo = shiftIso(from, -1)
  const isFullMonth = from === monthStart(to) && to === monthEnd(to)
  const priorFrom = isFullMonth ? monthStart(priorTo) : shiftIso(from, -length)
  const previous = useOverview(priorFrom, priorTo)
  const data = q.data
  const unmatched = data?.expense_allocation.unmatched ?? []
  const affects = (expenseChannel: string | undefined, channel: string) =>
    channel === 'all' || !expenseChannel || expenseChannel === 'all' || expenseChannel === channel
  const unresolved = unmatched.filter((u) => affects(u.channel, scope))
  const channels = (data?.channels ?? []).filter((c) => scope === 'all' || c.channel === scope).map((c) => ({
    ...c, ready: c.ready && !unmatched.some((u) => affects(u.channel, c.channel)),
  }))
  const old = previous.data
  const total = scope === 'all' ? data?.total : channels[0]
  const before = scope === 'all' ? old?.total : old?.channels.find((c) => c.channel === scope)
  const hasData = (report?: Overview) => channels.some(({ channel }) => report?.reports[channel]?.daily.length)
  const ready = channels.every((c) => c.ready && data?.reports[c.channel].daily.length)
  return (
    <>
      <PageHeader title={compare ? 'So sánh kênh' : 'Tổng quan tài chính'} subtitle={`${fmtDate(from)} – ${fmtDate(to)} · So với ${fmtDate(priorFrom)} – ${fmtDate(priorTo)}`}
        actions={<Link to={compare ? '/finance' : '/finance?report=compare'} className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm font-semibold hover:border-brand-500">
          <ChartNoAxesCombined size={16} />{compare ? 'Tổng quan' : 'So sánh kênh'} <ArrowUpRight size={15} />
        </Link>} />
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      {data && total && <div className="min-w-0 space-y-4">
        {!compare && <div className="flex flex-wrap items-center justify-between gap-2">
          <nav aria-label="Lọc kênh bán" className="grid w-full grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1 sm:flex sm:w-auto">
            {(['all', 'tiktok', 'shopee', 'retail'] as const).map((key) =>
              <button key={key} aria-pressed={scope === key} onClick={() => setFilter(key)}
                className={'flex min-h-9 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold transition ' + (scope === key ? 'bg-white text-brand-700 shadow-sm' : 'text-ink-600 hover:bg-white/60')}>
                {key === 'all' && <Layers3 size={15} />}{CHANNEL_LABEL[key]}
              </button>)}
          </nav>
          <a href="#finance-checks" className={'rounded-full px-3 py-1.5 text-xs font-medium ' + (!hasData(data) || !ready ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800')}>
            {!hasData(data) ? 'Chưa có dữ liệu' : ready ? 'Đủ dữ liệu' : 'Tạm tính · Kiểm tra dữ liệu ↓'}
          </a>
        </div>}
        {previous.isError && <ErrorBox error={previous.error} onRetry={() => previous.refetch()} />}
        <ThroughNotice through={data.reports.tiktok?.through} />
        {!compare && <>
          <OverviewSummary total={total} before={hasData(old) ? before : undefined} available={hasData(data)} scope={scope} to={to} ready={ready} />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(310px,1fr)]">
            <OverviewTrend data={data} channels={channels} key={from + to} />
            <ChannelShare channels={data.channels} scope={scope} onSelect={setFilter} data={data} />
          </div>
        </>}
        {compare && !ready && <a className="block rounded-xl bg-amber-50 p-3 text-sm text-amber-900" href="#finance-checks">Lợi nhuận tạm tính · Xem dữ liệu cần kiểm tra ↓</a>}
        <ChannelPerformance channels={channels} data={data} old={old} onSelect={compare ? undefined : setFilter} />
        {!compare && total.profit == null && <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Chưa đủ ADS để tính lợi nhuận và cơ cấu chi phí. Xem <a className="underline" href="#finance-checks">nguồn cần bổ sung</a>.</p>}
        {!compare && total.profit != null && <OverviewCostChart total={total} available={hasData(data)} channels={channels} />}
        <OverviewComparison channels={channels} data={data} compare={compare} />
        <ThresholdNotices channel={scope} />
        <OverviewInsights channels={channels} unmatched={unresolved} data={data} />
      </div>}
    </>
  )
}
