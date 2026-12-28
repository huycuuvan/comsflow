import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CalendarDays, ChartNoAxesCombined, CircleAlert, ClipboardCheck, Flag, Layers, Wallet } from 'lucide-react'
import { CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Card, Empty, ErrorBox, PageHeader, Spinner } from '../ui'
import { get } from '../../lib/api'
import { CHANNEL_LABEL, fmtPct, fmtVnd, todayIso } from '../../lib/format'
import { costs, forecast, labels, scopes, signals, type Context, type Panel, type Planning, type Scope } from './PlanningTypes'
import BusinessGoals from './BusinessGoals'
import ActionGoals from './ActionGoals'
import PlanningInsights from './PlanningInsights'

const tabs = [
  ['summary', 'Tổng quan', Layers], ['business', 'Mục tiêu kinh doanh', ChartNoAxesCombined],
  ['actions', 'Kế hoạch hành động', ClipboardCheck], ['insights', 'Phân tích & cảnh báo', CircleAlert],
] as const

export default function PlanningDashboard({ legacy }: { legacy: () => void }) {
  const [month, setMonth] = useState(todayIso().slice(0, 7))
  const [scope, setScope] = useState<Scope>('all')
  const [tab, open] = useState<Panel>('summary')
  const url = '/planning/' + month + '/' + scope
  const q = useQuery({ queryKey: ['planning', month, scope], queryFn: () => get<Planning>(url) })
  const data = q.data
  const ctx = data && { month, scope, data, url, open, report: data.reports[scope], plan: data.plans[scope] }
  const count = ctx ? signals(ctx).length + ctx.report.warnings.length : 0
  return <>
    <PageHeader title="Kế hoạch & mục tiêu" subtitle="Theo dõi kết quả kinh doanh và công việc theo tháng."
      actions={<button className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm font-semibold hover:border-brand-500" onClick={legacy}>
        <Wallet size={16} /> Sổ thu chi & ngân sách
      </button>} />
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="grid w-full grid-cols-2 gap-1 rounded-xl bg-ink-100 p-1 sm:flex sm:w-auto">
        {scopes.map((s) => <button key={s} aria-pressed={scope === s} onClick={() => setScope(s)}
          className={'rounded-lg px-3 py-2 text-sm font-semibold ' + (scope === s ? 'bg-white text-brand-700 shadow-sm' : 'text-ink-600 hover:bg-white/70')}>{CHANNEL_LABEL[s]}</button>)}
      </div>
      <div className="flex max-w-full items-center gap-2 text-sm"><CalendarDays className="shrink-0 text-ink-500" size={18} />
        <select aria-label="Tháng kế hoạch" value={month.slice(5)} className="w-auto!" onChange={(e) => setMonth(month.slice(0, 5) + e.target.value)}>
          {Array.from({ length: 12 }, (_, i) => <option key={i} value={String(i + 1).padStart(2, '0')}>Tháng {i + 1}</option>)}
        </select>
        <select aria-label="Năm kế hoạch" value={month.slice(0,4)} className="w-auto!" onChange={(e) => setMonth(e.target.value + month.slice(4))}>
          {Array.from({ length: 21 }, (_, i) => Math.min(9979, Math.max(1000, Number(month.slice(0,4)) - 10)) + i).map((y) => <option key={y}>{y}</option>)}
        </select>
      </div>
    </div>
    <nav aria-label="Kế hoạch" className="mb-5 grid grid-cols-2 gap-1 border-b border-ink-200 lg:flex">
      {tabs.map(([id, title, Icon]) => <button key={id} aria-pressed={tab === id} onClick={() => open(id)}
        className={'flex items-center justify-center gap-2 border-b-2 px-2 py-3 text-xs font-semibold sm:px-4 sm:text-sm ' + (tab === id ? 'border-brand-500 text-brand-700' : 'border-transparent text-ink-600 hover:text-brand-700')}>
        <Icon size={16} className="shrink-0" />{title}
        {id === 'insights' && count > 0 && <span className="rounded-full bg-orange-100 px-2 text-xs text-brand-800">{count}</span>}
      </button>)}
    </nav>
    {q.isLoading && <Spinner />}
    <ErrorBox error={q.error} onRetry={() => q.refetch()} />
    {ctx && <div key={url} className="min-w-0 space-y-4">
      {tab === 'summary' && <Summary {...ctx} />}
      {tab === 'business' && <BusinessGoals {...ctx} />}
      {tab === 'actions' && <ActionGoals {...ctx} />}
      {tab === 'insights' && <PlanningInsights {...ctx} />}
    </div>}
  </>
}

function Summary(ctx: Context) {
  const { month, report, data, plan, scope, open } = ctx
  const { actual, daily } = report
  const targets = plan?.targets
  const left = data.days - data.elapsed
  const progress = targets && actual.gmv != null ? actual.gmv / targets.gmv : null
  const pace = data.elapsed / data.days
  const actions = data.actions.filter((a) => !a.archived)
  const alerts = signals(ctx)
  const required = left && targets && (actual.gmv != null || data.elapsed === 0)
    ? Math.ceil(Math.max(0, targets.gmv - (actual.gmv ?? 0)) / left) : null
  const points = Array.from({ length: data.days }, (_, i) => {
    const day = i + 1
    const date = month + '-' + String(day).padStart(2, '0')
    const actual = daily[date] == null ? null : Object.entries(daily).reduce((sum, [d, n]) => d <= date ? sum + n : sum, 0)
    return { day, plan: targets ? Math.round(targets.gmv * day / data.days) : null, actual }
  })
  return <>
    <section className="relative isolate grid overflow-hidden rounded-2xl bg-linear-to-br from-[#102f34] via-[#114849] to-[#10816e] text-white shadow-sm lg:grid-cols-[1.45fr_1fr]">
      <div className="pointer-events-none absolute -top-52 right-[20%] -z-10 size-96 rounded-full border-40 border-white/4 ring-40 ring-white/3" />
      <div className="min-w-0 p-5 sm:p-6">
        <p className="text-xs font-semibold tracking-wider text-teal-100 uppercase">{CHANNEL_LABEL[scope]} · Tháng {month.slice(5)}/{month.slice(0, 4)}</p>
        <h2 className="my-3 wrap-anywhere text-2xl font-bold tracking-tight sm:text-3xl">{!plan ? 'Lập kế hoạch tháng' : progress == null ? 'Chờ dữ liệu doanh thu' : fmtPct(progress) + ' mục tiêu doanh thu'}</h2>
        {targets && <p className="mb-3 text-sm text-teal-50">{fmtVnd(actual.gmv)} / {fmtVnd(targets.gmv)}</p>}
        <button className="inline-flex items-center gap-2 rounded-lg bg-orange-100 px-3 py-2 text-sm font-semibold text-orange-950 hover:bg-orange-200" onClick={() => open('business')}>
          {plan ? 'Xem kế hoạch kinh doanh' : 'Đặt mục tiêu kinh doanh'} <ArrowRight size={15} />
        </button>
      </div>
      <div className="m-4 flex min-w-0 flex-col justify-center space-y-3 rounded-xl border border-white/15 bg-white/8 p-4 text-sm">
        <p className="flex justify-between"><b>Thời gian đã qua</b><span>{data.elapsed} / {data.days} ngày</span></p>
        <div className="h-2 overflow-hidden rounded-full bg-white/20"><div className="h-full rounded-full bg-linear-to-r from-orange-300 to-orange-500" style={{ width: pace * 100 + '%' }} /></div>
        <p className="text-xs text-teal-100">{!data.elapsed ? 'Tháng chưa bắt đầu' : !left ? 'Đã đến cuối kỳ' : 'Còn ' + left + ' ngày sau hôm nay'}</p>
        <div className="flex flex-wrap justify-between gap-1 border-t border-white/15 pt-3"><span>Doanh thu cần đạt mỗi ngày</span><b>{fmtVnd(required)}</b></div>
      </div>
    </section>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {(['gmv', 'profit', 'margin', 'adTotal'] as const).map((k) => {
        const margin = k === 'margin'
        const pct = margin ? (actual.net && actual.net > 0 && actual.profit != null ? actual.profit / actual.net : null) : null
        const targetPct = targets && targets.net > 0 ? targets.profit / targets.net : null
        const value = margin ? pct : actual[k]
        const limit = margin ? targetPct : targets?.[k]
        const ratio = limit && value != null ? value / limit : null
        const spend = k === 'adTotal'
        const over = spend && limit != null && value != null && value > limit
        return <section key={k} className="min-w-0 rounded-xl border border-ink-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-ink-600">{margin ? 'Biên lợi nhuận thuần' : k === 'profit' ? 'Lợi nhuận điều chỉnh' : labels[k]}</p>
          <p className="my-2 wrap-anywhere text-lg font-bold tabular-nums">{margin ? fmtPct(pct) : fmtVnd(actual[k])}</p>
          <p className="text-xs text-ink-500">{spend ? 'Hạn mức ' : 'Mục tiêu '}{margin ? fmtPct(targetPct) : fmtVnd(targets?.[k])}</p>
          {ratio != null && <div className="mt-3">
            <div className="relative h-1.5 rounded-full bg-ink-100">
              <div className={'h-full rounded-full ' + (over || ratio < 0 ? 'bg-rose-500' : spend ? 'bg-orange-400' : 'bg-teal-600')} style={{ width: Math.min(100, Math.max(0, ratio * 100)) + '%' }} />
              {!margin && <span title="Tỷ lệ thời gian đã qua" className="absolute -top-1 h-3.5 w-0.5 bg-ink-600" style={{ left: pace * 100 + '%' }} />}
            </div>
            <p className="mt-2 text-xs font-medium">{spend ? 'Đã dùng ' : 'Đạt '}{fmtPct(ratio)}</p>
          </div>}
          {over && !limit && <p className="mt-2 text-xs font-semibold text-rose-700">Vượt hạn mức</p>}
        </section>
      })}
    </div>
    <button className="block w-full rounded-xl border border-amber-100 bg-amber-50 px-4 py-2 text-left text-xs text-amber-900" onClick={() => open('insights')}>
      {data.elapsed ? 'Số liệu tạm tính · ' + Object.keys(daily).length + '/' + data.elapsed + ' ngày có dữ liệu bán hàng' : 'Chưa bắt đầu theo dõi thực tế'} · Xem nguồn & cảnh báo →
    </button>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(275px,1fr)]">
      <Card title="Doanh thu lũy kế" description="Đường cam là mục tiêu chia đều theo ngày, xanh là số thực tế đã ghi nhận.">
        {targets || Object.keys(daily).length ? <div className="h-64">
          <ResponsiveContainer>
            <ComposedChart data={points} margin={{ top: 10, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="day" tickLine={false} minTickGap={12} />
              <YAxis axisLine={false} tickLine={false} tickFormatter={(n) => (n / 1e6).toLocaleString('vi-VN') + ' tr'} />
              <Tooltip labelFormatter={(v) => 'Ngày ' + v} formatter={(v) => fmtVnd(Number(v))} />
              <Line name="Mục tiêu" dataKey="plan" stroke="#ea7328" strokeWidth={2} strokeDasharray="5 4" dot={false} />
              <Line name="Thực tế" dataKey="actual" stroke="#146962" strokeWidth={3} dot={{ r: 2 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div> : <Empty>Đặt mục tiêu doanh thu để xem đường kế hoạch từng ngày.</Empty>}
      </Card>
      <Card title="Sử dụng ngân sách" description="Chi phí thực tế / hạn mức tháng">
        {!targets ? <Empty>Chưa có hạn mức chi phí.</Empty> : costs.map((k) => {
          const n = actual[k], limit = targets[k]
          const ratio = n == null ? null : limit ? n / limit : null
          const over = n != null && n > limit
          return <button key={k} onClick={() => open('business')} className="mb-3 block w-full text-left text-xs">
            <span className="mb-1 flex justify-between gap-2"><span>{labels[k]}</span><b className={over ? 'text-rose-700' : ''}>{over && !limit ? 'Vượt ' + fmtVnd(n) : fmtPct(ratio)}</b></span>
            <span className="block h-1.5 overflow-hidden rounded-full bg-ink-100"><span className={'block h-full rounded-full ' + (over ? 'bg-rose-500' : 'bg-teal-600')} style={{ width: Math.min(100, Math.max(0, (ratio ?? (over ? 1 : 0)) * 100)) + '%' }} /></span>
          </button>
        })}
      </Card>
    </div>
    {scope === 'all' && <div className="grid gap-3 lg:grid-cols-3">
      {scopes.slice(1).map((s) => {
        const r = data.reports[s].actual, target = data.plans[s]?.gmv
        return <Card key={s} title={CHANNEL_LABEL[s]} description={target ? 'Đạt ' + fmtPct(r.gmv == null ? null : r.gmv / target) + ' mục tiêu doanh thu' : 'Chưa đặt mục tiêu kênh'}>
          <p className="text-lg font-bold">{fmtVnd(r.gmv)}</p>
          <p className="mt-1 text-xs text-ink-600">Lợi nhuận {fmtVnd(r.profit)} · Dự báo GMV {fmtVnd(forecast(r.gmv, data))}</p>
        </Card>
      })}
    </div>}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Tiến độ hành động" actions={<button className="text-sm font-semibold text-brand-700" onClick={() => open('actions')}>Mở công việc →</button>}>
        <div className="flex items-center gap-3"><Flag className="text-teal-700" /><b>{actions.filter((a) => a.done >= a.target).length} / {actions.length} hoàn thành</b></div>
        {actions.filter((a) => a.done < a.target).sort((a,b) => a.due.localeCompare(b.due)).slice(0,3).map((a) =>
          <p key={a.item} className="mt-3 flex flex-wrap justify-between gap-2 text-sm"><span className="wrap-anywhere">{a.title}</span><b>{a.done}/{a.target} {a.unit}</b></p>)}
      </Card>
      <Card title="Ưu tiên xử lý" actions={<button className="text-sm font-semibold text-brand-700" onClick={() => open('insights')}>Xem phân tích →</button>}>
        {alerts.slice(0,3).map((a,i) => <button key={i} className="mb-2 block text-left text-sm hover:text-brand-700" onClick={() => open(a.tab)}><b>{a.text}</b> · {a.reason}</button>)}
        {!alerts.length && <p className="text-sm text-ink-600">{!plan || !actual.gmv ? 'Chưa đủ căn cứ so sánh kế hoạch với thực tế.' : 'Chưa phát hiện chênh lệch cần can thiệp.'}</p>}
      </Card>
    </div>
  </>
}
