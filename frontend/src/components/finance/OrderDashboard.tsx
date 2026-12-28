import ThresholdNotices from './ThresholdNotices'
import { useQuery } from '@tanstack/react-query'
import { BarChart3, Boxes, ChevronLeft, ChevronRight, Lightbulb, MapPinned, Package, ReceiptText, ShoppingBag, Timer } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { usePeriodState } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtVnd, monthStart, shiftIso, todayIso } from '../../lib/format'
import { Button, Card, Empty, ErrorBox, Notice, PageHeader, Spinner, Table, Td } from '../ui'
import OrderQuickStats from './OrderQuickStats'
import OrderHeatmap from './OrderHeatmap'
import OrderInsights from './OrderInsights'
import OrderProductAnalysis from './OrderProductAnalysis'
import OrderProductDrawer from './OrderProductDrawer'
import OrderTrend from './OrderTrend'
import { average, type OrderProps, type OrderReport } from './OrderTypes'

const tabs = [
  ['Tổng quan', BarChart3], ['Sản phẩm', Boxes], ['Khu vực', MapPinned], ['Cảnh báo & cơ hội', Lightbulb],
] as const

function QuickPeriod({ from, to, set }: ReturnType<typeof usePeriodState>) {
  const [range, setRange] = useState<{ from: string; to: string } | null>(null)
  const today = todayIso()
  const single = from === to
  const pick = (day: string) => {
    if (day && day <= today) set({ from: day, to: day })
  }
  return <>
    <div className="flex w-full flex-wrap justify-between gap-0.5 rounded-lg bg-ink-50 p-1 sm:w-auto">
      {['Hôm nay', 'Hôm qua', '7 ngày', '30 ngày', 'Tùy chọn'].map((label, i) => {
        const end = i === 0 ? today : shiftIso(today, -1)
        const start = shiftIso(end, i === 2 ? -6 : i === 3 ? -29 : 0)
        return <button type="button" key={label} onClick={() => {
          if (i === 4) setRange(range ? null : { from, to })
          else { setRange(null); set({ from: start, to: end }) }
        }} aria-pressed={i === 4 ? !!range : !range && from === start && to === end}
          className="rounded-md px-1 py-2 text-[11px] font-medium text-ink-600 hover:bg-white aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm sm:px-2.5 sm:text-[13px]">{label}</button>
      })}
    </div>
    {range ? <form className="flex max-w-full flex-wrap items-center gap-2" onSubmit={e => { e.preventDefault(); set(range); setRange(null) }}>
      <input required type="date" className="!w-[132px] !px-1.5 !text-[13px]" aria-label="Từ ngày" value={range.from} max={today}
        onChange={e => setRange({ ...range, from: e.target.value })} />
      <input required type="date" className="!w-[132px] !px-1.5 !text-[13px]" aria-label="Đến ngày" value={range.to} min={range.from} max={today}
        onChange={e => setRange({ ...range, to: e.target.value })} />
      <Button size="sm" type="submit">Áp dụng</Button>
    </form> : single ? <div className="flex items-center gap-1">
      <Button variant="ghost" size="sm" aria-label="Ngày trước" disabled={from <= '0001-01-01'} onClick={() => pick(shiftIso(from, -1))}><ChevronLeft size={16} /></Button>
      <input type="date" className="!w-[144px] !text-[13px]" aria-label="Ngày đặt hàng" value={from} max={today} onChange={e => pick(e.target.value)} />
      <Button variant="ghost" size="sm" aria-label="Ngày tiếp theo" disabled={to >= today} onClick={() => pick(shiftIso(to, 1))}><ChevronRight size={16} /></Button>
    </div> : <span className="text-xs text-ink-600">{fmtDate(from)} – {fmtDate(to)}</span>}
  </>
}

function OrderPeriod() {
  const { from, to, set } = usePeriodState()
  const today = todayIso()
  const yesterday = shiftIso(today, -1)
  const lastMonth = shiftIso(monthStart(), -1)
  const secondMonth = shiftIso(monthStart(lastMonth), -1)
  const presets = [
    ['Hôm nay', today, today], ['Hôm qua', yesterday, yesterday],
    ['7 ngày', shiftIso(today, -7), yesterday], ['30 ngày', shiftIso(today, -30), yesterday],
    ['3 tháng', monthStart(shiftIso(monthStart(secondMonth), -1)), lastMonth],
  ]
  return <>
    <div className="flex w-full flex-wrap justify-between gap-0.5 rounded-lg bg-ink-50 p-1 sm:w-auto">
      {presets.map(([label, a, b]) => <button type="button" key={label} onClick={() => set({ from: a, to: b })} aria-pressed={a === from && b === to}
        className="rounded-md px-1 py-2 text-[11px] font-medium sm:px-2.5 sm:text-[13px] text-ink-600 hover:bg-white aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm">{label}</button>)}
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs text-ink-500">
      <input type="date" className="!w-[132px] !px-1.5 !text-[13px]" aria-label="Từ ngày" value={from} max={to}
        onChange={e => e.target.value && set({ from: e.target.value, to })} />
      <span>–</span>
      <input type="date" className="!w-[132px] !px-1.5 !text-[13px]" aria-label="Đến ngày" value={to} min={from}
        onChange={e => e.target.value && set({ from, to: e.target.value })} />
    </div>
  </>
}

function OrderOverview({ data, open }: OrderProps) {
  const top = data.products.filter(p => p.qty > 0).slice(0, 10)
  return <>
    <OrderTrend data={data} open={open} />
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Top 10 mã bán chạy" description="Bấm vào mã để xem chi tiết">
        {!top.length ? <Empty>Chưa có số lượng bán.</Empty> : top.map((p, i) => (
          <button key={p.code} className="flex w-full items-center gap-3 rounded-md py-2 text-xs hover:bg-ink-50" onClick={() => open(p)}>
            <span className="w-5 text-ink-400">{String(i + 1).padStart(2, '0')}</span>
            <span className="w-20 truncate text-left font-semibold">{p.code}</span>
            <span className="flex-1 rounded-full bg-ink-50"><span className={`block h-2 rounded-full ${i ? 'bg-teal-600' : 'bg-orange-500'}`} style={{ width: `${100 * p.qty / top[0].qty}%` }} /></span>
            <b className="w-12 text-right tabular-nums">{fmtNum(p.qty)}</b>
          </button>
        ))}
      </Card>
      <OrderInsights data={data} open={open} compact />
    </div>
    <OrderHeatmap data={data} open={open} />
    <Card title="Đơn hàng theo ngày" description="Mỗi mã đơn được đếm một lần ở ngày giao dịch đầu tiên trong kỳ. Số bán tính theo đơn vị bán, một combo có thể gồm nhiều áo." padded={false}>
      <div className="prd"><Table stack paginate unit="ngày" pageParam="ordersDay" head={[
        { label: 'Ngày' }, { label: 'Số đơn', right: true }, { label: 'Số bán', right: true }, { label: 'Số áo', right: true }, { label: 'GMV', right: true },
      ]}>
        {[...data.daily].reverse().map(d => <tr key={d.date}>
          <Td label="Ngày">{fmtDate(d.date)}</Td><Td label="Số đơn" right>{fmtNum(d.orders)}</Td><Td label="Số bán" right>{fmtNum(d.qty)}</Td>
          <Td label="Số áo" right>{fmtNum(d.shirts)}</Td><Td label="GMV" className="cell-full" right>{fmtVnd(d.gmv)}</Td>
        </tr>)}
      </Table></div>
    </Card>
  </>
}

function Results({ data, tab }: { data: OrderReport; tab: number }) {
  const [code, setCode] = useState<string | null>(null)
  const selected = data.products.find(p => p.code === code)
  const props: OrderProps = { data, open: p => setCode(p.code) }
  const { daily, covered, previousCovered, missingIds } = data
  if (!daily.length) return (
    <Empty title="Kỳ này chưa bắt đầu">
      Chọn khoảng ngày khác hoặc <Link to="/finance/imports" className="text-brand-700 underline">kiểm tra kết nối</Link>. Chưa đủ dữ liệu để đánh giá sức bán.
    </Empty>
  )
  const orders = daily.reduce((n, d) => n + (d.orders ?? 0), 0)
  const qty = daily.reduce((n, d) => n + (d.qty ?? 0), 0)
  const gmv = daily.reduce((n, d) => n + (d.gmv ?? 0), 0)
  const metrics = [
    ['Tổng đơn', fmtNum(covered ? orders : null), ShoppingBag], ['Sản phẩm bán', fmtNum(covered ? qty : null), Package],
    ['Đơn TB/ngày', average(orders, covered), Timer], ['Giá trị TB/đơn', fmtVnd(orders && !missingIds ? gmv / orders : null), ReceiptText],
  ] as const
  return <>
    {(tab === 0 || !covered) && <section className="rounded-2xl bg-linear-to-br from-[#122e34] via-[#114849] to-[#10816e] px-4 py-5 text-white shadow-sm sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium"><span className="mr-2 inline-block size-2 rounded-full bg-orange-400" />{fmtDate(daily[0].date)} – {fmtDate(daily[daily.length - 1].date)}</h2>
        <span className="rounded-full bg-white/10 px-3 py-1 text-xs">Có dữ liệu {covered}/{daily.length} ngày</span>
      </div>
      <div className="my-5 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metrics.map(([label, value, Icon]) => <div key={label} className="min-w-0 lg:border-l lg:border-white/15 lg:pl-5 lg:first:border-0 lg:first:pl-0">
          <div className="mb-1.5 flex items-center gap-2 text-xs text-teal-100 sm:text-sm"><Icon className="size-4 shrink-0" aria-hidden />{label}</div>
          <b className="break-words text-xl tracking-tight tabular-nums sm:text-2xl">{value}</b>
        </div>)}
      </div>
      <div className="flex flex-wrap justify-between gap-2 border-t border-white/15 pt-3 text-xs text-teal-50">
        <span>Kỳ trước {fmtDate(data.previousFrom)} – {fmtDate(shiftIso(daily[0].date, -1))} · {previousCovered}/{daily.length} ngày</span>
        <span>Trung bình theo ngày có dữ liệu · Giá trị đơn theo GMV</span>
      </div>
    </section>}
    {tab !== 0 && !!covered && <div className="flex flex-wrap justify-between gap-2 text-xs text-ink-600">
      <span>Kỳ này {fmtDate(daily[0].date)} – {fmtDate(daily[daily.length - 1].date)} · {covered}/{daily.length} ngày</span>
      <span>Kỳ trước {fmtDate(data.previousFrom)} – {fmtDate(shiftIso(daily[0].date, -1))} · {previousCovered}/{daily.length} ngày</span>
    </div>}
    {!covered && <Empty title="Chưa có giao dịch TikTok Shop trong kỳ">
      Chọn khoảng ngày khác hoặc <Link to="/finance/imports" className="text-brand-700 underline">kiểm tra kết nối</Link>. Chưa đủ dữ liệu để đánh giá sức bán.
    </Empty>}
    {!!covered && (
      <>
        {!data.comparable && tab !== 3 && <Notice tone="warning">
          {data.inProgress ? 'Kỳ đang diễn ra. ' : 'Chưa đủ dữ liệu hai kỳ. '}Tạm ẩn tăng giảm và cảnh báo. Ngày chưa có dữ liệu hiển thị dấu —.
        </Notice>}
        {!!data.missingQtyCodes && <Notice tone="warning">Có {fmtNum(data.missingQtyCodes)} mã thiếu số lượng trong hai kỳ. Tạm ẩn đánh giá của các mã này.</Notice>}
        {!!missingIds && <Notice tone="warning">Có {fmtNum(missingIds)} dòng thiếu mã đơn. Số đơn chỉ tính các mã đã biết, tạm ẩn giá trị trung bình mỗi đơn.</Notice>}
        {tab === 0 && <OrderOverview {...props} />}
        {tab === 1 && <OrderProductAnalysis {...props} />}
        {tab === 3 && <OrderInsights {...props} />}
      </>
    )}
    {selected && <OrderProductDrawer key={selected.code} product={selected} data={data} onClose={() => setCode(null)} />}
  </>
}

export default function OrderDashboard() {
  const { from, to } = usePeriodState()
  const [params, setParams] = useSearchParams()
  const section = params.get('view')
  const tab = section === 'products' ? 1 : section === 'areas' ? 2 : section === 'insights' ? 3 : 0
  const [analysis, setAnalysis] = useState(false)
  const [placed, setPlaced] = useState(() => ({ from: todayIso(), to: todayIso() }))
  const quick = tab === 2 || (tab === 1 && !analysis)
  const query = useQuery({
    enabled: !quick,
    queryKey: ['tiktok', 'orders', from, to],
    queryFn: () => get<OrderReport>('/pnl/tiktok/orders', { date_from: from, date_to: to }),
  })
  return <>
    <PageHeader title="Đơn hàng · TikTok Shop" subtitle={quick
      ? 'Thống kê nhanh theo ngày đặt hàng · Giờ Việt Nam. Kỳ xem riêng với báo cáo tài chính.'
      : 'Theo ngày giao dịch của Báo cáo nhanh. Chỉ tính các dòng có doanh thu dương, loại trừ ngày nhập tay.'}
      filters={quick ? <QuickPeriod {...placed} set={setPlaced} /> : <OrderPeriod />} />
    <div className="space-y-4">
      <nav aria-label="Phân tích đơn hàng" className="grid grid-cols-2 gap-1 rounded-xl bg-ink-100/70 p-1.5 md:grid-cols-4">
        {tabs.map(([name, Icon], i) => (
          <button key={name} onClick={() => {
            const next = new URLSearchParams(params)
            if (i) next.set('view', ['overview', 'products', 'areas', 'insights'][i])
            else next.delete('view')
            setAnalysis(false)
            setParams(next, { replace: true })
          }} aria-pressed={tab === i} className="flex items-center justify-center gap-1.5 rounded-lg px-1 py-2.5 text-xs font-medium text-ink-600 transition hover:bg-white/50 aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm sm:text-sm">
            <Icon className="size-4 shrink-0" aria-hidden />{name}
          </button>
        ))}
      </nav>
      {tab === 1 && <div className="flex flex-wrap gap-4 border-b border-ink-100">
        {['Theo ngày đặt hàng', 'Phân tích theo kỳ P&L'].map((label, i) => <button key={label} aria-pressed={analysis === !!i}
          onClick={() => setAnalysis(!!i)} className="border-b-2 border-transparent pb-2 text-xs font-semibold text-ink-500 aria-pressed:border-brand-600 aria-pressed:text-brand-700 sm:text-sm">{label}</button>)}
      </div>}
      {quick ? <OrderQuickStats {...placed} area={tab === 2} /> : <>
        {query.isLoading && <Spinner />}
        <ErrorBox error={query.error} onRetry={() => query.refetch()} />
        <ThresholdNotices channel="tiktok" />
        {query.data && <Results key={from + to} data={query.data} tab={tab} />}
      </>}
    </div>
  </>
}
