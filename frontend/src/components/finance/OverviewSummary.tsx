import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ArrowUpRight, Banknote, Boxes, CircleDollarSign, Megaphone, ShoppingBag, Target, TrendingDown, TrendingUp, Wallet } from 'lucide-react'
import { get } from '../../lib/api'
import { CHANNEL_LABEL, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import type { Totals } from './OverviewValues'
import { ErrorBox, InfoTip, Spinner } from '../ui'

type Goal = { id: number; month: string; channel: string; metric: 'profit' | 'revenue'; actual: number | null; target: number; source: string }

function Goals({ scope, month }: { scope: string; month: string }) {
  const q = useQuery({ queryKey: ['cashbook', 'goals'], queryFn: () => get<Goal[]>('/goals') })
  const goals = q.data?.filter((g) => g.channel === scope && g.month === month && g.source === 'live')
  return (
    <section className="min-w-0 rounded-2xl border border-ink-100 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><Target size={18} className="text-brand-600" />Mục tiêu tháng {month.slice(5)}/{month.slice(0, 4)}</h2>
        <Link to="/finance/cashbook" aria-label="Mở kế hoạch và mục tiêu" className="rounded-full bg-brand-50 p-2 text-brand-700"><ArrowUpRight size={16} /></Link>
      </div>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      {goals?.length === 0 && <div className="mt-4 rounded-xl bg-linear-to-br from-brand-50 to-brand-50/40 p-4 text-sm">
        <p className="mb-2 text-ink-600">Chưa có mục tiêu tính từ báo cáo lãi lỗ cho {CHANNEL_LABEL[scope].toLowerCase()}.</p>
        <Link to="/finance/cashbook" className="font-semibold text-brand-700">Mở kế hoạch → Chọn Mục tiêu</Link>
      </div>}
      {goals?.map((g) => {
        const ratio = g.actual != null && g.target > 0 ? g.actual / g.target : null
        return <div key={g.id} className="mt-3 text-xs">
          <div className="flex justify-between gap-2 font-semibold"><span>{g.metric === 'profit' ? 'Lợi nhuận' : 'Doanh thu'}</span><span>{fmtPct(ratio)}</span></div>
          <div className="my-1.5 h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full bg-linear-to-r from-teal-800 to-emerald-400" style={{ width: Math.max(0, Math.min(100, (ratio ?? 0) * 100)) + '%' }} /></div>
          <p className="text-ink-600">{fmtVnd(g.actual)} / {fmtVnd(g.target)}</p>
        </div>
      })}
    </section>
  )
}

// One colour per figure, the same on its card and in the bar that splits the revenue.
const TONE = {
  gmv: { chip: 'bg-brand-50 text-brand-700', bar: 'bg-brand-500', edge: 'bg-brand-500' },
  orders: { chip: 'bg-sky-50 text-sky-700', bar: 'bg-sky-500', edge: 'bg-sky-500' },
  cogs: { chip: 'bg-indigo-50 text-indigo-700', bar: 'bg-indigo-400', edge: 'bg-indigo-500' },
  fees: { chip: 'bg-amber-50 text-amber-800', bar: 'bg-amber-400', edge: 'bg-amber-500' },
  ads: { chip: 'bg-violet-50 text-violet-700', bar: 'bg-violet-400', edge: 'bg-violet-500' },
  additional_expense: { chip: 'bg-rose-50 text-rose-700', bar: 'bg-rose-300', edge: 'bg-rose-400' },
} as const

/** Where each dong of net revenue goes. Shown only when profit is known, so the parts add up to the revenue. */
function RevenueSplit({ total }: { total: Totals }) {
  const { net, profit, cogs, fees, ads, additional_expense: extra, other_direct: other } = total
  if (profit == null || profit < 0 || ads == null || !(net > 0)) return null
  const cost = 'text-amber-300'
  const parts = [
    ['Giá vốn', cogs, TONE.cogs.bar, cost], ['Phí sàn', fees, TONE.fees.bar, cost], ['Quảng cáo', ads, TONE.ads.bar, cost],
    ['Chi phí khác', (other ?? 0) + (extra ?? 0), TONE.additional_expense.bar, cost], ['Lợi nhuận', profit, 'bg-emerald-300', 'text-emerald-300'],
  ] as const
  const shown = parts.filter(([, value]) => value > 0)
  return <div className="mt-4">
    <div className="flex h-2.5 overflow-hidden rounded-full bg-white/15" role="img"
      aria-label={'Doanh thu thuần chia thành ' + shown.map(([name, value]) => name + ' ' + fmtPct(value / net)).join(', ')}>
      {shown.map(([name, value, color]) => <span key={name} className={color + ' transition-[width]'} style={{ width: (value / net) * 100 + '%' }} />)}
    </div>
    <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-teal-50">
      {shown.map(([name, value, color, text]) => <li key={name} className="flex items-center gap-1.5"><span className={'h-2 w-2 rounded-full ' + color} aria-hidden />{name} <b className={'tabular-nums ' + text}>{fmtPct(value / net)}</b></li>)}
    </ul>
  </div>
}

export default function OverviewSummary({ total, before, available, scope, to, ready }: {
  total: Totals; before?: Totals; available: boolean; scope: string; to: string; ready: boolean
}) {
  const metrics = [
    ['gmv', 'GMV / Doanh thu', Banknote, 'GMV của các sàn và doanh thu đơn bán lẻ hoàn thành trong kỳ.'],
    ['orders', 'Đơn hàng', ShoppingBag, 'Tổng số đơn được ghi nhận trong báo cáo của các kênh đang chọn.'],
    ['cogs', 'Giá vốn', Boxes, 'Giá vốn ghi nhận theo từng kênh. Số này có thể thấp hơn thực tế nếu còn mã hàng chưa có giá vốn.'],
    ['fees', 'Phí sàn', Wallet, 'Phí của sàn, chưa bao gồm quảng cáo. TikTok tính theo chênh lệch doanh thu thuần và số sẽ quyết toán sau hoàn dự kiến.'],
    ['ads', 'Quảng cáo', Megaphone, 'ADS gồm thuế. Dấu — cho biết còn thiếu dữ liệu.'],
    ['additional_expense', 'Chi phí bổ sung', CircleDollarSign, 'Định phí và biến phí đã duyệt, được phân bổ cho kênh trong kỳ.'],
  ] as const
  const change = available && total.profit != null && before?.profit != null ? total.profit - before.profit : null
  const growth = change != null && before?.profit && before.profit > 0 ? change / before.profit : null
  const showProfit = available || total.profit !== 0
  const margin = available && total.profit != null && total.net > 0 ? total.profit / total.net : null
  return <>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.8fr)_minmax(300px,1fr)]">
      <section className="relative isolate flex min-h-48 min-w-0 flex-col justify-center overflow-hidden rounded-2xl bg-linear-to-br from-[#102f34] via-[#114849] to-[#10816e] p-5 text-white shadow-sm sm:p-6">
        <svg aria-hidden viewBox="0 0 600 220" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 -z-10 size-full">
          {Array.from({ length: 21 }, (_, i) => <path key={i} d={`M 110 ${256 + i * 3} C 350 ${240 - i * 7}, 402 ${290 + i * 6}, 630 ${-40 + i * 8}`} fill="none" stroke="#b0fff3" strokeOpacity=".16" />)}
        </svg>
        <p className="text-xs font-semibold tracking-wider text-teal-100 uppercase">{total.profit != null && total.profit < 0 ? 'Lỗ sau điều chỉnh' : 'Lợi nhuận điều chỉnh'} · {CHANNEL_LABEL[scope]}</p>
        <h2 className="my-3 wrap-anywhere text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">{total.profit == null ? 'Chờ đủ dữ liệu ADS' : showProfit ? fmtVnd(total.profit) : 'Chưa có dữ liệu bán hàng'}</h2>
        {available && total.profit != null ? <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <span className="rounded-lg bg-white/12 px-2.5 py-1">Biên lợi nhuận <b className="text-amber-300">{fmtPct(margin, 2)}</b></span>
          {change == null ? <span>Chưa đủ dữ liệu kỳ trước</span>
            : <span><b className={change < 0 ? 'text-amber-300' : 'text-emerald-300'}>{(change > 0 ? '+' : '') + fmtVnd(change) + (growth == null ? '' : ' (' + fmtPct(growth) + ')')}</b> so với kỳ trước</span>}
        </div> : <Link className="w-fit rounded-lg bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-800" to={scope === 'retail' ? '/finance/retail' : '/finance/imports'}>{scope === 'retail' ? 'Xem đơn bán lẻ' : 'Kiểm tra kết nối'} →</Link>}
        {available && <RevenueSplit total={total} />}
        <p className="mt-3 text-xs text-teal-100">{!available ? 'Chọn kỳ khác hoặc kiểm tra nguồn dữ liệu của kênh.' : (!ready ? 'Tạm tính · Còn thiếu dữ liệu' : 'Sau chi phí bổ sung') + ' · Chưa xác nhận tiền về'}</p>
      </section>
      <Goals scope={scope} month={to.slice(0, 7)} />
    </div>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
      {metrics.map(([key, label, Icon, hint]) => {
        const n = total[key]
        const delta = available && n != null && before?.[key] ? (n - before[key]) / Math.abs(before[key]) : null
        const good = delta != null && ((delta > 0) === (key === 'gmv' || key === 'orders'))
        const tone = TONE[key]
        const known = available && n != null
        // Costs as a share of net revenue; the revenue card says how much of GMV is left, the order card its average.
        const share = known && total.net > 0 && key !== 'gmv' && key !== 'orders' ? n / total.net : null
        const kept = known && key === 'gmv' && total.gmv > 0 && total.net > 0 && total.net < total.gmv ? total.net / total.gmv : null
        const average = known && key === 'orders' && total.orders > 0 ? total.net / total.orders : null
        const meter = share ?? kept
        const Arrow = delta != null && delta < 0 ? TrendingDown : TrendingUp
        return <div key={key} className="relative min-w-0 overflow-hidden rounded-xl border border-ink-100 bg-white p-3.5 shadow-sm transition hover:shadow-md">
          <span className={'absolute inset-x-0 top-0 h-1 ' + tone.edge} aria-hidden />
          <p className="flex min-h-9 items-center gap-2 text-xs font-medium text-ink-600">
            <span className={'grid h-8 w-8 shrink-0 place-items-center rounded-lg ' + tone.chip}><Icon size={16} aria-hidden /></span>
            <span className="min-w-0 flex-1 leading-tight">{label}</span><InfoTip label={label}>{hint}</InfoTip>
          </p>
          <p className="my-2 wrap-anywhere text-base font-bold tabular-nums 2xl:text-lg">{!available && !n ? '—' : key === 'orders' ? fmtNum(n) : fmtVnd(n)}</p>
          {meter != null && <div className="mb-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-ink-100"><div className={'h-full rounded-full transition-[width] ' + tone.bar} style={{ width: Math.max(0, Math.min(100, meter * 100)) + '%' }} /></div>
            <p className="mt-1 text-xs text-ink-600"><b className={'text-sm tabular-nums ' + (share != null ? 'text-amber-700' : 'text-emerald-600')}>{fmtPct(meter)}</b> {share != null ? 'doanh thu' : 'GMV còn lại sau hoàn'}</p>
          </div>}
          {average != null && <p className="mb-2 text-xs text-ink-600">TB <b className="text-sm tabular-nums text-emerald-600">{fmtVnd(Math.round(average))}</b>/đơn</p>}
          {known && before?.[key] != null && (delta == null
            ? <p className="text-xs text-ink-500">Kỳ trước bằng 0</p>
            : <p className="flex flex-wrap items-center gap-1 text-xs text-ink-500">
              <span className={'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ' + (!delta ? 'bg-ink-100 text-ink-600' : good ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700')}>
                {!!delta && <Arrow size={12} aria-hidden />}{fmtPct(Math.abs(delta))}
              </span>so kỳ trước
            </p>)}
        </div>
      })}
    </div>
  </>
}
