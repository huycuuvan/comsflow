import ThresholdNotices from './ThresholdNotices'
import { useQuery } from '@tanstack/react-query'
import { BadgeDollarSign, Boxes, ChartNoAxesCombined, Megaphone, ScanSearch, ShieldAlert } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { usePeriodState } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { fmtDate, fmtPct, fmtVnd, monthEnd, monthStart, shiftIso, todayIso } from '../../lib/format'
import { ErrorBox, Notice, PageHeader, Spinner } from '../ui'
import CostOverview from './CostOverview'
import CostFeeAudit from './CostFeeAudit'
import CostAdsAnalysis from './CostAdsAnalysis'
import CostProductAnalysis from './CostProductAnalysis'
import CostInsights from './CostInsights'
import CostDetailDrawer from './CostDetailDrawer'
import { findings, ratio, type CostReport, type Detail } from './CostTypes'

const tabs = [
  ['Tổng quan', ChartNoAxesCombined], ['Kiểm toán phí sàn', ScanSearch], ['Quảng cáo', Megaphone],
  ['Sản phẩm', Boxes], ['Cảnh báo', ShieldAlert],
] as const

function CostPeriod() {
  const { from, to, set } = usePeriodState()
  const today = todayIso()
  const last = shiftIso(monthStart(today), -1)
  const presets = [
    ['7 ngày', shiftIso(today, -7), shiftIso(today, -1)], ['30 ngày', shiftIso(today, -30), shiftIso(today, -1)],
    ['Tháng này', monthStart(today), monthEnd(today)], ['Tháng trước', monthStart(last), last],
  ]
  return <>
    <div className="flex flex-wrap gap-1 rounded-lg bg-ink-50 p-1">
      {presets.map(([label, a, b]) => <button key={label} aria-pressed={a === from && b === to} onClick={() => set({ from: a, to: b })}
        className="rounded-md px-1.5 py-2 text-xs font-medium text-ink-600 hover:bg-white aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm sm:px-3 sm:text-sm">{label}</button>)}
    </div>
    <div className="flex flex-wrap items-center gap-1 text-xs text-ink-500">
      <input type="date" className="!w-[132px] !px-1.5 !text-[13px]" aria-label="Từ ngày" value={from} max={to}
        onChange={e => e.target.value && set({ from: e.target.value, to })} />
      <span>–</span>
      <input type="date" className="!w-[132px] !px-1.5 !text-[13px]" aria-label="Đến ngày" value={to} min={from}
        onChange={e => e.target.value && set({ from, to: e.target.value })} />
    </div>
  </>
}

function Report({ data, tab, go }: { data: CostReport; tab: number; go: (i: number) => void }) {
  const [detail, open] = useState<Detail | null>(null)
  const alerts = findings(data)
  const t = data.totals
  const props = { data, open }
  return (
    <div className="space-y-4">
      <nav aria-label="Phân tích chi phí" className="grid grid-cols-2 gap-1 rounded-xl bg-ink-100/80 p-1.5 md:grid-cols-5">
        {tabs.map(([label, Icon], i) => (
          <button key={label} aria-pressed={tab === i} onClick={() => go(i)}
            className="flex items-center justify-center gap-1.5 rounded-lg px-1 py-2.5 text-xs font-medium text-ink-600 transition last:col-span-2 hover:bg-white/60 aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm md:last:col-auto xl:text-sm">
            <Icon className="size-4 shrink-0" aria-hidden />{label}
            {i === 4 && !!alerts.length && <span className="rounded-full bg-orange-100 px-1.5 text-xs text-orange-900">{alerts.length}</span>}
          </button>
        ))}
      </nav>
      {tab === 0 && <section className="rounded-2xl bg-linear-to-br from-[#102b33] via-[#123f42] to-[#0a7869] p-5 text-white shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-teal-50">
          <span className="flex items-center gap-2 font-semibold tracking-wide"><BadgeDollarSign className="size-4 text-orange-300" />CHI PHÍ TẠM TÍNH</span>
          <span>{fmtDate(data.start)} – {fmtDate(data.end)} · {data.covered}/{data.daily.length} ngày có dữ liệu</span>
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_2fr]">
          <div className="min-w-0">
            <div className="text-sm text-teal-100">Tổng chi phí sau hoàn dự kiến</div>
            <div className="my-1 break-words text-3xl font-bold tracking-tight tabular-nums">{fmtVnd(t.total)}</div>
            <span className="text-xs text-teal-100">{t.total == null ? 'Chưa đủ nguồn tính tổng' : fmtPct(ratio(t.total, t.net)) + ' doanh thu thuần'}</span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {([['Phí sàn', t.platform, 1], ['ADS gồm thuế', t.ads, 2], ['Chi phí / đơn', t.perOrder, 3]] as const).map(([label, amount, i]) =>
              <button key={label} onClick={() => go(i)} className="min-w-0 rounded-xl bg-white/10 p-3 text-left transition last:col-span-2 hover:bg-white/20 sm:last:col-auto">
                <span className="block text-xs text-teal-100">{label} ↗</span>
                <b className="my-1 block break-words tabular-nums">{fmtVnd(amount)}</b>
                <span className="text-xs text-teal-100">{i === 3 ? (!data.covered ? 'Chưa có dữ liệu' : t.orders == null ? 'Thiếu mã đơn' : t.orders + ' đơn') : fmtPct(ratio(amount, t.net))}</span>
              </button>)}
          </div>
        </div>
        <button onClick={() => go(4)} className="mt-5 flex w-full items-center justify-between gap-2 border-t border-white/15 pt-3 text-left text-xs">
          <span className="flex items-center gap-2"><span className="size-2 rounded-full bg-orange-300" />{alerts.length} mục rà soát chi phí</span>
          <span className="font-medium text-orange-200">Xem cảnh báo →</span>
        </button>
      </section>}
      {tab !== 1 && !!data.adsWarnings?.length && <Notice tone="warning">{data.adsWarnings.join(' ')}</Notice>}
      {tab !== 1 && tab !== 4 && (!data.covered || t.total == null || data.covered < data.daily.length) &&
        <Notice tone="warning">{!data.covered ? 'Chưa có giao dịch trong kỳ.' : 'Chưa đủ dữ liệu cho toàn kỳ.'} Dấu — là số chưa xác định. <Link className="underline" to="/finance/imports">Kiểm tra kết nối</Link>.</Notice>}
      {tab === 0 && <CostOverview data={data} go={go} />}
      {tab === 1 && <CostFeeAudit {...props} />}
      {tab === 2 && <CostAdsAnalysis {...props} />}
      {tab === 3 && <CostProductAnalysis {...props} />}
      {tab === 4 && <CostInsights alerts={alerts} open={open} go={go} />}
      {detail && <CostDetailDrawer data={data} detail={detail} onClose={() => open(null)} />}
    </div>
  )
}

export default function CostDashboard() {
  const { from, to } = usePeriodState()
  const [tab, setTab] = useState(0)
  const q = useQuery({ queryKey: ['tiktok', 'costs', from, to], queryFn: () => get<CostReport>('/pnl/tiktok/costs', { date_from: from, date_to: to }) })
  return <>
    <PageHeader title="Chi phí · TikTok Shop" subtitle="Theo dõi chi phí sau hoàn dự kiến và đối chiếu riêng từng sao kê TikToday." filters={<CostPeriod />} />
    {q.isLoading && <Spinner />}
    <ErrorBox error={q.error} onRetry={() => q.refetch()} />
    <ThresholdNotices channel="tiktok" />
    {q.data && <Report key={from + to} data={q.data} tab={tab} go={setTab} />}
  </>
}
