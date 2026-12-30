import { useQuery } from '@tanstack/react-query'
import { ChartNoAxesCombined, CircleX, PackageOpen, RefreshCw, ScanSearch, Truck } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, shiftIso, todayIso } from '../../lib/format'
import { Button, Empty, ErrorBox, Notice, PageHeader, Spinner } from '../ui'
import ReturnOverview from './ReturnOverview'
import ReturnRefunds from './ReturnRefunds'
import ReturnFailures from './ReturnFailures'
import ReturnCancellations from './ReturnCancellations'
import ReturnInsights from './ReturnInsights'
import ReturnDetailDrawer, { ReturnList } from './ReturnDetailDrawer'
import { isRefund, refundSourceMissing, type Basis, type Detail, type Report } from './ReturnTypes'
import { SyncButton, SyncProgress } from './TikTokSyncJob'
import ThroughNotice from './ThroughNotice'

const tabs = [
  ['overview', 'Tổng quan', ChartNoAxesCombined], ['refunds', 'Trả hàng / Hoàn tiền', PackageOpen],
  ['failures', 'Giao thất bại', Truck], ['cancellations', 'Đơn hủy', CircleX], ['insights', 'Phân tích & cảnh báo', ScanSearch],
] as const

function Results({ report, tab, shop }: { report: Report; tab: string; shop: string }) {
  const [detail, open] = useState<Detail | null>(null)
  const shops = report.shops.filter(s => !shop || s.id === shop)
  const all = report.rows.filter(r => !shop || r.shop === shop)
  const data = { ...report, shops, rows: all }
  const rows = all.filter(r => tab === 'refunds' ? isRefund(r) : tab === 'failures' ? ['failed', 'redelivered'].includes(r.kind)
    : tab === 'cancellations' ? r.kind === 'cancel' : true)
  const props = { rows, open, data }
  const issues = shops.filter(s => !s.ok)
  const unmatched = all.filter(r => !r.matched)
  const noCases = !all.some(r => r.request)
  const missing = all.filter(r => r.kind === 'verify' || r.missingCost || r.conflict || r.rateIssue
    || r.lines.some(l => l.matchIssue) || (r.paid && r.refund == null) || !r.order)
  const fallback = all.filter(r => r.fallback)
  return <>
    <ThroughNotice through={data.through} />
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-500">
      <span className="font-medium text-ink-700">{fmtDate(data.from)} – {fmtDate(data.to)} · {data.at} giờ Việt Nam</span>
      <span>TikToday · {shops.filter(s => s.ok).length}/{shops.length} shop</span>
      <span>Hàng hoàn · {fmtNum(all.filter(r => r.request).length)} hồ sơ</span>
      {data.basis === 'placed' && unmatched.length > 0 && <button onClick={() => open({ title: 'Chưa ghép được đơn', rows: unmatched })}
        className="font-semibold text-orange-800 underline">{fmtNum(unmatched.length)} hồ sơ chưa khớp đơn ↗</button>}
      {fallback.length > 0 && <button onClick={() => open({ title: 'Tạm dùng ngày tạo', rows: fallback })} className="underline">{fmtNum(fallback.length)} hồ sơ thiếu ngày hủy</button>}
    </div>
    {data.basis === 'placed' && <p className="text-xs leading-5 text-ink-600">
      {refundSourceMissing(data) ? 'Có shop đã giao hàng nhưng chưa có yêu cầu hoàn sau giao được xác minh. Tạm ẩn tỷ lệ hoàn.'
        : 'Tỷ lệ hoàn tạm tính theo hồ sơ Hàng hoàn đã ghép với đơn TikToday. Dấu — nghĩa là chưa đủ căn cứ tính tỷ lệ.'}
    </p>}
    {(!shops.length || issues.length > 0 || noCases || missing.length > 0 || data.missingDates > 0) && <Notice tone="warning">
      <div className="space-y-1">
        {!shops.length && <p>Chưa có shop TikToday đang kết nối cho lựa chọn này. Chỉ hiển thị hồ sơ Hàng hoàn nếu có.</p>}
        {issues.map(s => <p key={s.id}>{s.name} · {s.issue}</p>)}
        {noCases && <p>Chưa có hồ sơ Hàng hoàn trong kỳ. Dữ liệu TikToday chỉ cho biết đơn hủy và lý do nếu có.</p>}
        {!!missing.length && <button className="block text-left underline" onClick={() => open({ title: 'Thiếu dữ liệu hoặc cần đối chiếu', rows: missing })}>
          {fmtNum(missing.length)} lượt cần đối chiếu thời điểm, tình trạng, sản phẩm hoặc số tiền ↗</button>}
        {!!data.missingDates && <p>Thiếu ngày trên {fmtNum(data.missingDates)} bản ghi trong nguồn. Chưa thể xếp vào kỳ.</p>}
      </div>
    </Notice>}
    {tab === 'overview' && <ReturnOverview {...props} />}
    {tab === 'refunds' ? <ReturnRefunds {...props} /> : !rows.length ? <Empty>Chưa ghi nhận dữ liệu phù hợp. Thử đổi kỳ hoặc xem theo ngày phát sinh.</Empty> : <>
      {tab === 'failures' && <ReturnFailures {...props} />}
      {tab === 'cancellations' && <ReturnCancellations {...props} />}
      {tab === 'insights' && <ReturnInsights {...props} />}
      <ReturnList rows={rows} open={open} />
    </>}
    {detail && <ReturnDetailDrawer detail={detail} close={() => open(null)} />}
  </>
}

export default function ReturnDashboard() {
  const { workspace, me } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = tabs.find(([key]) => key === params.get('view'))?.[0] ?? 'overview'
  const today = todayIso()
  const [period, setPeriod] = useState(() => ({ from: shiftIso(today, -6), to: today }))
  const [draft, setDraft] = useState(period)
  const [custom, setCustom] = useState(false)
  const [basis, setBasis] = useState<Basis>('placed')
  const [shop, setShop] = useState('')
  const { from, to } = period
  const valid = draft.from && draft.to && draft.from <= draft.to && draft.to <= today && draft.from >= shiftIso(draft.to, -30)
  const presets = [['Hôm nay', today, today], ['Hôm qua', shiftIso(today, -1), shiftIso(today, -1)],
    ['7 ngày', shiftIso(today, -6), today], ['30 ngày', shiftIso(today, -29), today]]
  const query = useQuery({
    queryKey: ['tiktok', 'returns', workspace?.id, me?.id, basis, from, to],
    queryFn: () => get<Report>('/pnl/tiktok/returns', { date_from: from, date_to: to, basis }),
    retry: false, staleTime: 60_000, refetchOnWindowFocus: false,
  })
  const choices = new Map(query.data?.shops.map(s => [s.id, s.name]))
  for (const row of query.data?.rows ?? []) choices.set(row.shop, row.shopName || 'Chưa xác định shop')
  const selected = choices.has(shop) ? shop : ''
  function apply(a: string, b: string) {
    setPeriod({ from: a, to: b })
    setCustom(false)
  }
  return <>
    <PageHeader title="Hoàn / Hủy · TikTok Shop"
      actions={<div className="flex flex-wrap items-center gap-0.5 rounded-xl border border-ink-100 bg-white p-1">
        {presets.map(([name, a, b]) => <button key={name} aria-pressed={!custom && from === a && to === b}
          onClick={() => apply(a, b)} className="rounded-lg px-1.5 py-2 text-xs font-semibold text-ink-600 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 sm:px-3">{name}</button>)}
        <button aria-pressed={custom || !presets.some(([, a, b]) => a === from && b === to)}
          onClick={() => { setCustom(!custom); setDraft(period) }} className="rounded-lg px-1.5 py-2 text-xs font-semibold text-ink-600 aria-pressed:bg-brand-50 aria-pressed:text-brand-700 sm:px-3">Tùy chọn</button>
      </div>} />
    <div className="min-w-0 space-y-4">
      {custom && <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
        <input type="date" className="!w-[135px] !px-1" max={today} aria-label="Từ ngày" value={draft.from} onChange={e => setDraft({ ...draft, from: e.target.value })} />
        <span>–</span>
        <input type="date" className="!w-[135px] !px-1" max={today} aria-label="Đến ngày" value={draft.to} onChange={e => setDraft({ ...draft, to: e.target.value })} />
        {!valid && <span className="text-danger">Chọn tối đa 31 ngày tính đến hôm nay.</span>}
        <Button size="sm" disabled={!valid} onClick={() => apply(draft.from, draft.to)}>Áp dụng</Button>
      </div>}
      <nav aria-label="Báo cáo Hoàn Hủy" className="grid grid-cols-2 gap-1 rounded-xl bg-ink-100/80 p-1.5 lg:grid-cols-5">
        {tabs.map(([key, name, Icon]) => <button key={key} aria-pressed={key === tab} onClick={() => {
          const next = new URLSearchParams(params)
          next.set('view', key)
          next.delete('returnRows')
          next.delete('returnRank')
          setParams(next, { replace: true })
        }} className="flex items-center justify-center gap-1.5 rounded-lg px-1.5 py-2.5 text-xs font-semibold text-ink-600 transition last:col-span-2 hover:bg-white/70 aria-pressed:bg-white aria-pressed:text-brand-700 aria-pressed:shadow-sm lg:last:col-auto">
          <Icon size={16} className="shrink-0" />{name}
        </button>)}
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Cách tính ngày" className="sm:!w-52" value={basis} onChange={e => setBasis(e.target.value as Basis)}>
          <option value="placed">Theo ngày đặt đơn</option><option value="event">Theo ngày phát sinh</option>
        </select>
        <select aria-label="Chọn shop TikTok" className="min-w-0 flex-1 sm:!max-w-60" value={selected} onChange={e => setShop(e.target.value)}>
          <option value="">Tất cả shop</option>
          {[...choices].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {basis === 'placed' && <SyncButton from={from} to={to} label="Đồng bộ đơn hàng" />}
          <Button variant="secondary" size="sm" loading={query.isFetching} onClick={() => query.refetch()}><RefreshCw size={14} />Tải lại</Button>
        </div>
      </div>
      <SyncProgress />
      <details className="text-xs leading-5 text-ink-500">
        <summary className="cursor-pointer font-medium text-teal-800">{basis === 'placed'
          ? 'Cách tính tỷ lệ trên đơn đặt trong kỳ' : 'Cách tính theo ngày phát sinh'}</summary>
        <p>{basis === 'placed'
          ? 'Cùng kỳ đặt đơn. Trả / hoàn tính trên đơn giao thành công, kể cả phát lại thành công. Giao thất bại tính trên tổng đơn đã giao thành công và giao thất bại. Hủy ngang trước bàn giao tính trên tất cả đơn đặt, kể cả chưa thanh toán. Chưa đủ dữ liệu hoặc mẫu số bằng 0 sẽ hiện dấu —.'
          : 'Theo ngày yêu cầu hoàn hoặc ngày hủy, kể cả đơn đặt trước kỳ. Chế độ này chỉ đếm phát sinh. Chọn ngày đặt đơn để xem tỷ lệ và kiểm tra thời điểm giao thành công.'}</p>
      </details>
      {query.isLoading && <Spinner variant="cards" label="Đang đối chiếu đơn TikToday và hồ sơ Hàng hoàn…" />}
      <ErrorBox error={query.error} onRetry={() => query.refetch()} />
      {query.data && !query.isError && <Results key={[basis, from, to, selected, tab, query.dataUpdatedAt].join('|')} report={query.data} tab={tab} shop={selected} />}
    </div>
  </>
}
