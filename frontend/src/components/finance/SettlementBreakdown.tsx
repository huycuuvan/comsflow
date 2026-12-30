import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useMemo, useState, type ReactNode } from 'react'
import { ArrowUpRight, ChevronDown } from 'lucide-react'
import { usePeriod } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { Drawer, Empty, ErrorBox, Pagination, Spinner, Table, Td } from '../ui'
import FeeReview from './FeeReview'
import { feeSections, totals, type Charge, type ChargeLine, type Part, type Report } from './ProfitBridge'

type ChargePage = { total: number; amount: number; page: number; size: number; rows: ChargeLine[] }

function ChargeOrders({ charge, flagged, source, onClose }: {
  charge: Charge; flagged: boolean; source: string; onClose: () => void
}) {
  const { from, to } = usePeriod()
  const [query, setQuery] = useState('')
  const [highOnly, setHighOnly] = useState(flagged)
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(50)
  // A single statement holds its own lines; a period's lines stay on the server until asked for.
  const local = charge.lines?.filter(l => (!highOnly || l.high) && l.order.includes(query.trim()))
  const remote = useQuery({
    queryKey: ['tiktok', 'fee-lines', from, to, charge.group, charge.name, query.trim(), highOnly, page, size],
    queryFn: () => get<ChargePage>('/pnl/tiktok/fee-lines', { date_from: from, date_to: to, group: charge.group,
      name: charge.name, q: query.trim(), high: highOnly, page, size }),
    enabled: !local,
    placeholderData: keepPreviousData,
  })
  const rows = local ? local.slice((page - 1) * size, page * size) : remote.data?.rows ?? []
  const total = local ? local.length : remote.data?.total ?? 0
  const shown = local ? local.reduce((n, l) => n + l.amount, 0) : remote.data?.amount
  return <Drawer wide open title={charge.name} subtitle={source} onClose={onClose}>
    <div className="space-y-4">
      <div className="flex flex-wrap justify-between gap-3 rounded-xl bg-linear-to-br from-[#163339] to-[#0d7268] p-4 text-white">
        <div><p className="text-xs text-teal-100">Tổng trong kỳ</p><b>{fmtVnd(charge.amount)}</b></div>
        <div><p className="text-xs text-teal-100">{fmtNum(total)} dòng đang xem</p><b>{fmtVnd(shown)}</b></div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <input type="search" className="min-w-0 flex-1" placeholder="Tìm mã đơn" aria-label="Tìm mã đơn" value={query}
          onChange={e => { setQuery(e.target.value); setPage(1) }} />
        {!!charge.flagged && <label className="flex items-center gap-2 text-sm text-amber-800">
          <input type="checkbox" checked={highOnly} onChange={e => { setHighOnly(e.target.checked); setPage(1) }} />
          Chỉ xem phí cao ({fmtNum(charge.flagged)})
        </label>}
      </div>
      {charge.baseline != null && <p className="text-xs text-ink-600">Đánh dấu khi tỷ lệ phí trên doanh thu đơn từ gấp đôi mức trung vị {fmtPct(charge.baseline, 2)} của các đơn chịu phí này.</p>}
      <ErrorBox error={remote.error} onRetry={() => remote.refetch()} />
      {!local && remote.isLoading ? <Spinner /> : !rows.length ? <Empty>Không có dòng phù hợp.</Empty> :
        <div className="prd"><Table stack head={[
          { label: 'Mã đơn' }, { label: 'Doanh thu đơn', right: true }, { label: 'Số tiền', right: true }, { label: '% trên đơn', right: true },
        ]}>
          {rows.map((l, i) => <tr key={i}>
            <Td label="Mã đơn" className="break-all">{l.order || 'Chưa có mã đơn'}<div className="text-xs text-ink-500">{fmtDate(l.date)}</div></Td>
            <Td right label="Doanh thu đơn">{fmtVnd(l.revenue || null)}</Td>
            <Td right label="Số tiền">{fmtVnd(l.amount)}</Td>
            <Td right label="% trên đơn">{fmtPct(l.revenue > 0 ? l.amount / l.revenue : null, 2)}
              {l.high && <div className="text-xs font-medium text-amber-800">Phí cao</div>}</Td>
          </tr>)}
        </Table></div>}
      {total > 50 && <Pagination page={page} pageSize={size} total={total} onPage={setPage} unit="dòng"
        onPageSize={n => { setSize(n); setPage(1) }} busy={remote.isFetching} />}
      <p className="text-xs text-ink-500">Các dòng chưa xác định và giao dịch thiếu mã được giữ riêng. Các khoản đã rõ được gộp theo đơn.</p>
    </div>
  </Drawer>
}

const negative = (value: number | null) => value == null ? null : -value

export default function SettlementBreakdown({ report: r, source, compact = false, empty = false }: { empty?: boolean; report: Report; source: string; compact?: boolean }) {
  const { fees, remaining, operations, profit, margin } = totals(r)
  const sections = useMemo(() => r.sections
    ? { ...r.sections, difference: Math.round(-r.platform) - r.sections.freight - r.sections.feeTotal }
    : feeSections(r.ledger, r.platform), [r.sections, r.ledger, r.platform])
  const [selected, setSelected] = useState<{ name: string; flagged: boolean } | null>(null)
  const selectedCharge = selected && [...sections.regular, ...sections.affiliate, ...sections.shippingParts, ...sections.adjustmentParts]
    .find(c => c.name === selected.name)
  const amount = (v: number | null) => empty ? '—' : fmtVnd(v === 0 ? 0 : v)
  const ratio = (v: number | null) => fmtPct(empty || v == null || r.revenue <= 0 ? null : v / r.revenue, 2)
  const cards: Part[] = [
    ['Doanh thu thuần', r.revenue], ['Phí sàn & ADS', fees], ['Còn lại sau sàn', remaining],
    ['Giá vốn', r.cogs], ['Vận hành nội bộ', operations], ['Lợi nhuận', profit],
  ]
  const costs: Part[] = [['Phí sàn', r.platform], ['Quảng cáo', r.ads], ['Giá vốn', r.cogs], ['Định phí', r.fixed], ['Biến phí', r.variable]]
  if (r.tax) costs.push(['Dự phòng thuế', r.tax])
  const line = ([name, value]: Part, strong = false) => (
    <div className={'grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 py-2.5 text-[13px] tabular-nums sm:grid-cols-[minmax(0,1fr)_auto_74px] ' + (strong ? 'font-semibold' : 'text-ink-600')}>
      <span className="row-span-2 break-words sm:row-span-1">{name}</span>
      <span className={'text-right ' + (value != null && value < 0 ? 'text-red-700' : '')}>{amount(value)}</span>
      <span className="col-start-2 text-right text-xs font-normal text-ink-500 sm:col-auto">{ratio(value)}</span>
    </div>
  )
  const group = (parent: Part, parts: Part[], children?: ReactNode) => (
    <details open className="group/main border-b border-ink-100">
      <summary className="flex cursor-pointer items-center gap-2 bg-ink-50 px-3 text-ink-900 hover:bg-teal-50">
        <ChevronDown size={14} aria-hidden className="shrink-0 -rotate-90 text-teal-700 group-open/main:rotate-0" />{line(parent, true)}
      </summary>
      <div className="divide-y divide-ink-100 pr-3 pl-7">
        {children}
        {parts.map((part, i) => <div key={i}>{line(part)}</div>)}
        {!children && !parts.length && <p className="py-2 text-xs text-ink-500">{empty ? 'Chưa có dữ liệu.' : 'Chưa có khoản tách riêng.'}</p>}
      </div>
    </details>
  )
  const chargeRow = (c: Charge) => (
    <button type="button" key={c.name} onClick={() => setSelected({ name: c.name, flagged: false })}
      className="flex w-full items-center gap-1.5 text-left hover:bg-teal-50 focus-visible:bg-teal-50">
      <ArrowUpRight size={13} aria-hidden className={'shrink-0 ' + (c.flagged ? 'text-orange-600' : 'text-teal-700')} />
      {line([c.name, c.amount])}
    </button>
  )
  const subgroup = (label: string, value: number | null, content: ReactNode, open = false) => (
    <details open={open} className="group/sub">
      <summary className="flex cursor-pointer items-center gap-1.5 text-teal-900 hover:bg-teal-50">
        <ChevronDown size={13} aria-hidden className="shrink-0 -rotate-90 group-open/sub:rotate-0" />
        {line([label, value], true)}
      </summary>
      <div className="divide-y divide-ink-100 border-l-2 border-teal-100 pl-2 sm:pl-4">{content}</div>
    </details>
  )
  return (
    <section className="space-y-4" aria-label="Phân tích lợi nhuận">
      <FeeReview items={sections.review} onOpen={c => setSelected({ name: c.name, flagged: false })} />
      {!compact && <>
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl bg-[#15383b] p-5 text-white">
        <div>
          <p className="text-xs font-medium tracking-wider text-teal-100">{source}</p>
          <p className="mt-2 text-2xl font-bold tabular-nums">{profit == null ? 'Chưa đủ dữ liệu' : fmtVnd(profit)}</p>
          <p className="mt-1 text-xs text-teal-100">{sections.review.length ? 'Lợi nhuận tạm tính · Cần đối chiếu' : 'Lợi nhuận sau giá vốn và vận hành'}</p>
        </div>
        <div><div className="text-xl font-bold text-orange-200">{fmtPct(margin, 2)}</div><div className="text-xs">Biên lợi nhuận</div></div>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-3 2xl:grid-cols-6">
        {cards.map(([label, v], i) => (
          <div key={label} className="rounded-xl border border-ink-100 border-t-2 bg-white p-3 sm:p-4 shadow-sm" style={{ borderTopColor: i === 5 ? '#159369' : i === 1 ? '#e98449' : '#9ccbc2' }}>
            <div className="text-xs font-medium text-ink-600">{label}</div>
            <div className="my-2 break-words text-sm sm:text-lg font-bold tabular-nums">{amount(v)}</div>
            <div className="text-xs text-ink-500">{empty || v == null ? 'Chờ dữ liệu' : i === 5 ? fmtPct(margin, 2) : ratio(v)}</div>
          </div>
        ))}
      </div>
      </>}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-4">
          <div className="space-y-4 rounded-xl border border-ink-100 bg-white p-5">
            <h2 className="font-semibold">Cơ cấu chi phí</h2>
            <p className="text-xs text-ink-500">Tỷ lệ trên doanh thu thuần</p>
            {costs.map(([label, value], i) => (
              <div key={label}>
                <div className="mb-1.5 flex flex-wrap justify-between gap-1 text-xs"><span>{label}</span><span className="tabular-nums">{amount(value)} · {ratio(value)}</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-ink-100">
                  <div className="h-full rounded-full" style={{ width: r.revenue > 0 && value != null ? Math.min(100, Math.abs(value) * 100 / r.revenue) + '%' : 0, background: ['#215f61', '#ec8641', '#439c8a', '#8297aa', '#b59267', '#6171ae'][i] }} />
                </div>
              </div>
            ))}
          </div>
          {sections.alerts.length > 0 && <div className="rounded-xl border border-orange-200 bg-orange-50 p-4">
            <h3 className="font-semibold text-orange-950">Đơn có tỷ lệ phí cao</h3>
            <p className="my-2 text-xs leading-relaxed text-orange-900">Từ gấp đôi trung vị của từng loại phí, khi có ít nhất 5 đơn chịu phí. Bấm để kiểm tra từng đơn.</p>
            {sections.alerts.map(c => <button key={c.name} type="button" onClick={() => setSelected({ name: c.name, flagged: true })}
              className="flex w-full items-center gap-2 border-t border-orange-200 py-2 text-left text-sm text-orange-950 hover:underline">
              <span className="flex-1">{c.name}</span><strong>{fmtNum(c.flagged)} đơn</strong><ArrowUpRight size={14} />
            </button>)}
          </div>}
        </div>
        <div className="min-w-0 overflow-hidden rounded-xl border border-ink-100 bg-white">
          <div className="flex flex-wrap justify-between gap-2 p-4"><h2 className="font-semibold">Từ doanh thu đến lợi nhuận</h2><span className="text-xs text-ink-500">VND · % doanh thu</span></div>
          {group(['A. Doanh thu thuần', r.revenue], r.revenueParts)}
          {group(['B. Phí sàn & ADS', negative(fees)], [], <>
            {!empty && <div className="py-2 text-xs leading-relaxed text-ink-500">
              {r.ledger.length || r.sections?.rows ? 'Bấm ↗ để tra đơn. Khoản âm là tiền trừ, khoản dương là tiền cộng.' : 'Nguồn chưa có chi tiết từng khoản phí.'}
            </div>}
            {subgroup('Phí sàn', negative(r.platform), <>
              {sections.regular.map(chargeRow)}
              {sections.shippingParts.length > 0 && subgroup('Vận chuyển của người bán', sections.freight, sections.shippingParts.map(chargeRow))}
              {sections.affiliate.length > 0 && subgroup('Hoa hồng Affiliate', sections.commission, sections.affiliate.map(chargeRow), true)}
              {!!sections.difference && line(['Chênh lệch đối chiếu / làm tròn', sections.difference])}
            </>, true)}
            {subgroup('Quảng cáo (ADS)', negative(r.ads), r.adParts.map(p => <div key={p[0]}>{line(p)}</div>), true)}
          </>)}
          {group(['C. Điều chỉnh kinh doanh', r.adjustment], [], sections.adjustmentParts.length ? sections.adjustmentParts.map(chargeRow) : null)}
          <div className="bg-teal-50 px-3 text-teal-900">{line(['D. Còn lại sau sàn & ADS', remaining], true)}</div>
          <div className="px-3">{line(['E. Giá vốn hàng hóa', negative(r.cogs)], true)}</div>
          {group(['F. Vận hành nội bộ', negative(operations)], [['Định phí', negative(r.fixed)], ['Biến phí', negative(r.variable)]])}
          {r.expenseParts.length > 0 && <details className="px-4 py-3 text-xs">
            <summary className="cursor-pointer font-medium text-teal-800">Xem khoản đã phân bổ</summary>
            {r.expenseParts.map((part, i) => <div key={i}>{line(part)}</div>)}
          </details>}
          {!!r.tax && <div className="px-3">{line(['Dự phòng thuế', -r.tax])}</div>}
          <div className="bg-teal-50 px-3 text-teal-900">{line([sections.review.length ? 'G. Lợi nhuận tạm tính' : 'G. Lợi nhuận', profit], true)}</div>
          <div className="flex justify-between px-3 py-3 text-sm font-semibold"><span>H. Biên lợi nhuận</span>{fmtPct(margin, 2)}</div>
        </div>
      </div>
      {selectedCharge && <ChargeOrders charge={selectedCharge} flagged={selected.flagged} source={source} onClose={() => setSelected(null)} />}
    </section>
  )
}
