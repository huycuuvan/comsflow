import { useState } from 'react'
import { ArrowUpRight, ChartNoAxesCombined, CircleDollarSign, PackageOpen, Wallet } from 'lucide-react'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { useListState } from '../../lib/listState'
import { Button, Notice, Segmented, Tabs } from '../ui'
import {
  CHANNEL_KEYS, expenseAlerts, expenseChannels, scopeLabel, scopeRows, totalRows,
  type ExpenseActions, type ExpensePanel, type ExpenseReport, type ExpenseScope, type ExpenseSelection, type ExpenseTab,
} from '../expenses-model'
import ExpenseCharts from './ExpenseCharts'
import ExpenseAllocation from './ExpenseAllocation'
import ExpenseInsights from './ExpenseInsights'
import ExpenseList from './ExpenseList'
import ExpenseDetailDrawer from './ExpenseDetailDrawer'

export default function ExpenseDashboard({ data, actions }: { data: ExpenseReport; actions: ExpenseActions }) {
  const [filters, keep] = useListState({ kind: '', status: '', scope: '', search: '', category: '', range: '' })
  const [selection, inspect] = useState<ExpenseSelection | null>(null)
  const tab = (['fixed', 'variable', 'allocation', 'control'].includes(filters.kind) ? filters.kind : 'summary') as ExpenseTab
  const scope = CHANNEL_KEYS.find(c => c === filters.scope) ?? 'all'
  const channels = expenseChannels(scope)
  const rows = scopeRows(data.items, scope)
  const active = rows.filter(e => e.inPeriod)
  const posted = active.filter(e => e.status === 'approved')
  const total = totalRows(posted)
  const fixed = totalRows(posted.filter(e => e.kind === 'fixed'))
  const prior = channels.reduce((n, c) => n + data.previous[c], 0)
  const partial = posted.some(e => e.pending)
  const priorMissing = !data.previousFrom || data.previousMissing.some(c => c === 'all' || channels.includes(c))
  const change = !prior || partial || priorMissing ? null : (total - prior) / prior
  const current = data.series.flatMap(d => channels.map(ch => d[ch]))
  const revenue = current.reduce((n, r) => n + (r.gmv ?? 0), 0)
  const orders = current.reduce((n, r) => n + (r.orders ?? 0), 0)
  const days = data.series.filter(d => channels.some(ch => d[ch].gmv != null)).length
  const plans = data.budget?.groups.filter(g => g.scope === scope && g.type !== 'category') ?? []
  const remaining = plans.length && plans.every(g => g.spent != null) ? plans.reduce((v, g) => v + g.budget - (g.spent ?? 0), 0) : null
  const alerts = expenseAlerts(active)
  const over = data.budget?.groups.filter(g => g.scope === scope && g.spent != null && g.spent > g.budget) ?? []
  const attention = new Set(alerts.flatMap(a => a.rows.map(e => e.id))).size
  function open(t: ExpenseTab) {
    keep({ kind: t === 'summary' ? '' : t, status: '', category: '', range: '', search: '' })
  }
  const panel: ExpensePanel = { data, rows: posted, scope, inspect }
  const cards = [
    { label: 'Định phí', value: fmtVnd(fixed), note: total ? fmtPct(fixed / total) + ' tổng chi' : 'Trong kỳ', Icon: Wallet, action: () => open('fixed') },
    { label: 'Biến phí', value: fmtVnd(total - fixed), note: total ? fmtPct((total - fixed) / total) + ' tổng chi' : 'Trong kỳ', Icon: ChartNoAxesCombined, action: () => open('variable') },
    { label: 'Chi phí / doanh thu', value: fmtPct(revenue > 0 ? total / revenue : null),
      note: revenue > 0 ? 'GMV ' + fmtVnd(revenue) : 'Chưa có doanh thu dương', Icon: CircleDollarSign, action: () => open('allocation') },
    { label: 'Chi phí / đơn', value: fmtVnd(orders > 0 ? total / orders : null), note: orders > 0 ? fmtNum(orders) + ' đơn có dữ liệu' : 'Chưa có đơn', Icon: PackageOpen, action: () => open('allocation') },
  ]
  return <div className="prd min-w-0 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Segmented<ExpenseScope> label="Phạm vi kênh" value={scope} onChange={s => keep({ scope: s === 'all' ? '' : s, category: '' })}
        options={[['all', 'Tất cả kênh'], ['tiktok', 'TikTok'], ['shopee', 'Shopee'], ['retail', 'Bán lẻ']]} />
      <button className="flex items-center gap-1.5 rounded-lg bg-orange-50 px-3 py-2 text-xs font-semibold text-orange-900" onClick={() => open('control')}>
        {attention} khoản cần xem · {over.length} hạn mức vượt <ArrowUpRight size={14} />
      </button>
    </div>
    <div className="max-sm:[&_[role=tablist]]:flex-wrap max-sm:[&_[role=tab]]:flex-1 max-sm:[&_[role=tab]]:px-2 max-sm:[&_[role=tab]]:text-[13px]">
      <Tabs<ExpenseTab> value={tab} onChange={open} label="Chi phí vận hành" tabs={[
      ['summary', 'Tổng quan'], ['fixed', 'Định phí'], ['variable', 'Biến phí'], ['allocation', 'Phân bổ'], ['control', 'Kiểm soát'],
      ]} />
    </div>
    {tab === 'summary' && <>
      <div className="grid gap-4 xl:grid-cols-[1.04fr_1.5fr]">
        <section className="relative isolate flex min-w-0 flex-col justify-between gap-5 overflow-hidden rounded-2xl bg-linear-to-br from-[#122f33] via-[#154d4d] to-[#087368] p-5 text-white shadow-sm sm:p-6">
          <div aria-hidden className="absolute -top-24 -right-16 -z-10 size-64 rounded-full border-28 border-white/5 ring-28 ring-white/4" />
          <div>
            <div className="mb-2 flex items-center gap-2 text-xs font-bold tracking-wider text-teal-50"><span className="size-2 rounded-full bg-orange-400" />CHI PHÍ ĐÃ PHÂN BỔ</div>
            <button onClick={() => inspect({ title: 'Các khoản đã duyệt', rows: posted })} className="flex max-w-full items-center gap-2 text-left text-2xl font-bold tracking-tight sm:text-3xl">
              <span className="break-words">{fmtVnd(total)}</span><ArrowUpRight size={19} className="shrink-0 text-teal-100" />
            </button>
            <p className="mt-2 text-xs text-teal-50">{change != null ? <b className="mr-2 rounded bg-white/15 px-2 py-1">{change > 0 ? '+' : ''}{fmtPct(change)}</b> : null}
              {partial || priorMissing ? 'Chưa đủ căn cứ để so sánh' : `Kỳ trước ${fmtVnd(prior)}`}</p>
            {data.previousFrom && <p className="mt-1.5 text-xs text-teal-100">So với {fmtDate(data.previousFrom)} – {fmtDate(data.previousTo)}</p>}
          </div>
          <button onClick={() => open('control')} className="border-t border-white/20 pt-3 text-left">
            <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-teal-50">
              <span>{remaining != null && remaining < 0 ? 'Vượt ngân sách' : 'Ngân sách còn lại'} · {data.budget?.month ?? 'theo tháng'}</span>
              <span>Chi tiết ↗</span>
            </div>
            <strong className="mt-1 block text-lg text-orange-200">{remaining != null ? fmtVnd(Math.abs(remaining)) : '—'}</strong>
            <p className="text-xs text-teal-50">{remaining == null ? 'Cần kế hoạch cho tháng và kênh đã chọn' : `Tính đến ${fmtDate(data.budget?.through)} · ${plans.some(p => p.partial) ? 'Tạm tính' : 'Gồm chi trực tiếp của kênh'}`}</p>
          </button>
        </section>
        <div className="grid grid-cols-2 gap-3">
          {cards.map(({ label, value, note, Icon, action }, i) => <button key={label} className="min-w-0 rounded-xl border border-ink-100 bg-white p-3 text-left shadow-sm transition hover:border-teal-400 sm:p-4" onClick={action}>
            <span className="flex items-center justify-between gap-1 text-xs font-semibold text-ink-600">{label}
              <Icon size={17} className={i % 2 ? 'shrink-0 text-orange-600' : 'shrink-0 text-teal-700'} /></span>
            <b className="mt-2 block break-words text-lg tracking-tight text-ink-900 sm:text-xl">{value}</b>
            <span className="mt-1 block text-xs text-ink-500">{note}</span>
          </button>)}
        </div>
      </div>
      {!active.length ? <Notice>Chưa có khoản chi trong kỳ này cho {scopeLabel(scope)}. Thêm định phí hoặc biến phí để bắt đầu.</Notice> :
        (partial || days < data.series.length) && <Notice tone="warning">
          {days < data.series.length ? `Có số liệu bán hàng trong ${days}/${data.series.length} ngày. ` : ''}
          {partial && 'Một số khoản chưa đủ dữ liệu phân bổ. '}Các chỉ số đang tạm tính.
          {partial && <button onClick={() => open('control')} className="ml-1 font-semibold underline">Xem khoản chưa đủ căn cứ</button>}
        </Notice>}
      <ExpenseCharts {...panel} />
      <ExpenseInsights {...panel} compact openControl={() => open('control')} />
    </>}
    {(tab === 'fixed' || tab === 'variable') && <ExpenseList {...panel} rows={rows.filter(e => e.kind === tab)}
      kind={tab} actions={actions} filters={filters} keep={keep} />}
    {tab === 'allocation' && <ExpenseAllocation {...panel} />}
    {tab === 'control' && <ExpenseInsights {...panel} rows={active} actions={actions} />}
    {selection && <ExpenseDetailDrawer key={selection.title} selection={selection} scope={scope} close={() => inspect(null)}
      edit={item => { inspect(null); actions.edit(item) }} />}
    {tab !== 'summary' && <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-600">
      Chỉ khoản được duyệt mới trừ vào lợi nhuận. Không nhập lại phí sàn, ADS, TSP hay giá vốn.
      <Button variant="ghost" size="sm" onClick={() => open('summary')}>Về tổng quan</Button>
    </div>}
  </div>
}
