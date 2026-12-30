import TikTokSync from '../../components/finance/TikTokSync'
import { SyncButton, SyncProgress } from '../../components/finance/TikTokSyncJob'
import ThresholdNotices from '../../components/finance/ThresholdNotices'
import CostDashboard from '../../components/finance/CostDashboard'
import OrderDashboard from '../../components/finance/OrderDashboard'
import ReturnDashboard from '../../components/finance/ReturnDashboard'
import FinanceDashboard, { type QuickReport } from '../../components/finance/FinanceDashboard'
import ThroughNotice from '../../components/finance/ThroughNotice'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Badge, Card, ErrorBox, Notice, PageHeader, Spinner, Table, Td, Button } from '../../components/ui'
import TiktokSettingsCard from '../../components/tiktok-settings'
import { type TiktokTotal } from '../../components/tiktok-types'
import { usePeriod } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, profitClass } from '../../lib/format'

type NumKey = Exclude<keyof TiktokTotal, never>
const METRICS: { key: NumKey; dayKey?: string; label: string; strong?: boolean; profit?: boolean; hint?: string }[] = [
  { key: 'gmv', label: 'GMV' },
  { key: 'gmvAfter', label: 'GMV sau hoàn' },
  { key: 'settle', label: 'Sẽ quyết toán' },
  { key: 'settleAfter', label: 'Sau hoàn (quyết toán)' },
  { key: 'adsRaw', label: 'ADS' },
  { key: 'adsTax', label: 'Thuế ADS' },
  { key: 'adsActual', label: 'ADS thực tế', strong: true },
  { key: 'taxFeeBase', label: 'Cơ sở phí TNDN' },
  { key: 'taxExtra', label: 'TNDN tăng thêm' },
  { key: 'cogs', label: 'Giá vốn' },
  { key: 'shirts', dayKey: 'shirts', label: 'TSP (số áo)' },
  { key: 'orders', dayKey: 'orderCount', label: 'Số đơn' },
  { key: 'profitPre', label: 'Lợi nhuận trước hoàn', profit: true },
  { key: 'profitAfter', label: 'Lợi nhuận (sau hoàn)', strong: true, profit: true },
  { key: 'profitAfterReserve', label: 'LN dự phòng thuế', profit: true },
]


export default function Tiktok() {
  const requested = useSearchParams()[0].get('report')
  if (requested === 'orders') return <OrderDashboard />
  if (requested === 'returns') return <ReturnDashboard />
  if (requested === 'costs') return <CostDashboard />
  return <TiktokReportView />
}

function TiktokReportView() {
  const title = 'Báo cáo nhanh'
  const { from, to } = usePeriod()
  const [source, setSource] = useState('period')
  const period = source === 'period'
  const q = useQuery({ enabled: source !== 'sync', queryKey: ['tiktok', 'report', from, to, 'automatic'], placeholderData: keepPreviousData, queryFn: () => get<QuickReport>('/pnl/tiktok', { date_from: from, date_to: to, automatic_only: true, compact: true }) })
  const r = q.isError ? undefined : q.data
  const [allWarn, setAllWarn] = useState(false)

  const missingAds = r?.quality.missing_ads_days ?? []
  const warnings = r?.warnings ?? []
  const shownWarn = allWarn ? warnings : warnings.slice(0, 5)
  const adsWarnings = warnings.filter(w => w.includes('ADS'))

  return (
    <>
      <PageHeader title={title + ' · TikTok Shop'} subtitle="Theo kỳ đã chọn · Đơn vị VND" />
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">Nguồn báo cáo
          <select className="max-w-full sm:!w-auto" value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="period">Tạm tính theo kỳ</option>
            <option value="sync">Đối soát sao kê</option>
            <option value="statement">Phân tích từng sao kê TikToday</option>
          </select>
        </label>
        <div className="flex flex-wrap items-center gap-3">
          {period && <SyncButton from={from} to={to} />}
          <Link className="text-sm font-medium text-brand-700" to="/finance/imports">Kết nối API →</Link>
        </div>
      </div>
      <div className="mb-4 empty:hidden"><SyncProgress /></div>
      {source === 'sync' ? <TikTokSync key={from + to} from={from} to={to} /> : <>
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      </>}
      {r && period && r.daily.length > 0 && adsWarnings.length > 0 && (
        <Notice tone="warning">
          <b>{adsWarnings.join(' ')}</b>{' '}
          {missingAds.length > 0 ? <>
            {missingAds.slice(0, 3).map(day => fmtDate(day)).join(', ')}
            {missingAds.length > 3 && '…'}{' '}
          </> : null}
          <Link to="/finance/settings" className="font-medium underline">Kiểm tra nguồn ADS</Link>
        </Notice>
      )}
      {r && period && r.through && <div className="mb-4"><ThroughNotice through={r.through} /></div>}
      {r && period && r.api && r.api.issues.length > 0 && (
        <div className="mb-4"><Notice tone="warning">{r.api.issues.join(' ')}</Notice></div>
      )}
      {r && period && r.api && r.daily.length > 0 && (
        <p className="mb-3 text-xs text-ink-600">
          “Đơn hàng” và giá trị đơn TB tính theo <b>đơn thuần</b>: không gồm {fmtNum(r.api.cancelled ?? 0)} đơn huỷ và {fmtNum(r.api.returned ?? 0)} đơn hoàn hết.
          Phí sàn của các đơn này vẫn được trừ.
        </p>
      )}
      {r && source !== 'sync' && (
        <FinanceDashboard data={r} source={source} onSource={setSource} />
      )}
      {r && period && <ThresholdNotices channel="tiktok" alerts={r.api?.alerts} />}
      {r && period && (
        <div className="mt-5 space-y-6">
          {!r.api && !r.daily.length && r.quality.missing_days > 0 && <Notice tone="warning">Chưa đồng bộ đủ dữ liệu TikTok. Các ngày thiếu chưa được tính vào báo cáo.</Notice>}
          {r.daily.length > 0 && <Notice tone={r.quality.ready ? 'info' : 'warning'}>
            <b>Bản tạm tính</b> cho {fmtDate(r.from)} → {fmtDate(r.to)}. {r.quality.ready ? 'Đủ điều kiện dữ liệu theo kiểm tra tự động, nhưng vẫn là ước tính (tỷ lệ hoàn, thuế, ADS phân bổ).' : 'Chưa đủ dữ liệu để chốt. Xem chất lượng dữ liệu trong Báo cáo nhanh.'}
          </Notice>}

          {r.daily.length > 0 && (
            <div className="space-y-5">
              {(warnings.length > 0 || r.quality.ads_missing || r.quality.missing_days > 0 || r.quality.cost_warnings > 0) && (
                <Card title="Chất lượng dữ liệu">
                  <div className="mb-2 flex flex-wrap gap-2">
                    {r.quality.missing_days > 0 && <Badge tone="amber">Thiếu {r.quality.missing_days} ngày</Badge>}
                    {r.quality.ads_missing && <Badge tone="red">Thiếu ADS</Badge>}
                    {r.quality.cost_warnings > 0 && <Badge tone="amber">{r.quality.cost_warnings} dòng cần rà soát giá vốn</Badge>}
                  </div>
                  {r.quality.cost_warnings > 0 && (
                    <div className="mb-2"><Notice tone="warning">Có sản phẩm/SKU chưa có giá vốn hoặc cần xác nhận combo; phần này đang không được trừ giá vốn. <Link to="/finance/costs" className="font-medium underline">Mở Giá vốn &amp; SKU</Link>.</Notice></div>
                  )}
                  {warnings.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-sm text-ink-700">{shownWarn.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  )}
                  {warnings.length > 5 && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAllWarn((v) => !v)}>{allWarn ? 'Thu gọn' : `Xem thêm ${warnings.length - 5} cảnh báo`}</Button>}
                </Card>
              )}
            </div>
          )}

          {r.daily.length > 0 && (
            <div className="space-y-5">
              <Card title="Lãi lỗ theo ngày · trước phân bổ nội bộ" padded={false}>
                <Table paginate unit="ngày" pageParam="pnlDay" head={[
                  { label: 'Ngày' }, { label: 'Doanh thu thuần', right: true }, { label: 'Phí sàn & ADS', right: true },
                  { label: 'Còn lại sau sàn', right: true }, { label: 'Giá vốn', right: true },
                  { label: 'Vận hành theo tỷ lệ', right: true }, { label: 'Dự phòng thuế', right: true }, { label: 'Lãi lỗ', right: true },
                ]}>
                  {r.daily.map((d) => {
                    const afterAds = r.quality.ads_missing ? null : d.settleAfter - d.adsActual
                    const profit = afterAds == null || r.quality.cost_warnings ? null : d.profitAfter
                    return (
                      <tr key={d.date}>
                        <Td className="whitespace-nowrap">{fmtDate(d.date)}</Td>
                        <Td right>{fmtNum(d.gmvAfter)}</Td><Td right>{fmtNum(afterAds == null ? null : d.gmvAfter - afterAds)}</Td>
                        <Td right>{fmtNum(afterAds)}</Td><Td right>{fmtNum(r.api && r.quality.cost_warnings ? null : d.cogsAfter)}</Td>
                        <Td right>{fmtNum(d.ops)}</Td><Td right>{fmtNum(d.taxDeduction)}</Td><Td right className={profit == null ? '' : profitClass(profit)}>{fmtNum(profit)}</Td>
                      </tr>
                    )
                  })}
                </Table>
                <p className="px-4 py-3 text-xs text-ink-500">Định phí và biến phí được phân bổ theo kỳ, chỉ trừ ở bảng tổng hợp. Dấu — cho biết còn thiếu dữ liệu.</p>
              </Card>
              <details>
                <summary className="cursor-pointer text-sm font-medium text-teal-800">Xem bảng chi tiết và dự phòng thuế</summary>
                <Card title="Bảng P&L theo ngày" padded={false}>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-ink-100 text-xs text-ink-500">
                          <th className="sticky left-0 z-10 min-w-[11rem] bg-white px-3 py-2 text-left font-medium">Chỉ tiêu</th>
                          {r.daily.map((d) => (
                            <th key={d.date} className="whitespace-nowrap px-3 py-2 text-right font-medium">
                              {fmtDate(d.date)}
                            </th>
                          ))}
                          <th className="whitespace-nowrap bg-ink-50 px-3 py-2 text-right font-semibold text-ink-900">Tổng</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-ink-100">
                        {METRICS.map((m) => {
                          const unavailable = (r.quality.ads_missing && (m.profit || m.key.startsWith('ads'))) ||
                            (m.profit && (r.quality.cost_warnings > 0 || r.total.profitAfter == null)) ||
                            (r.api && (m.key === 'gmv' || m.key === 'settle' || m.key === 'profitPre' || (m.key.startsWith('cogs') && r.quality.cost_warnings > 0)))
                          return (
                            <tr key={m.key} className={m.strong ? 'bg-ink-50/60 font-semibold' : ''}>
                              <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2 text-left">{r.api && m.key === 'gmvAfter' ? 'Doanh thu thuần' : r.api && m.key === 'settleAfter' ? 'Sau phí sàn, trước ADS' : m.label}</td>
                              {r.daily.map((d) => {
                                const v = Number((d as unknown as Record<string, number>)[m.dayKey ?? m.key] ?? 0)
                                return <td key={d.date} className={`num px-3 py-2 text-right ${m.profit ? profitClass(v) : ''}`}>{fmtNum(unavailable ? null : v)}</td>
                              })}
                              <td className={`num bg-ink-50 px-3 py-2 text-right font-semibold ${m.profit ? profitClass(r.total[m.key] ?? 0) : ''}`}>{fmtNum(unavailable ? null : r.total[m.key])}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="px-4 py-2 text-xs text-ink-500">“Lợi nhuận (sau hoàn)” đã trừ giá vốn, ADS thực tế, chi phí vận hành và hoàn dự kiến. “LN dự phòng thuế” luôn trừ thuế tăng thêm một lần.</p>
                </Card>
              </details>
            </div>
          )}
        </div>
      )}
      {period && <details className="mt-5"><summary className="cursor-pointer text-sm font-medium">Giả định tính toán TikTok</summary><TiktokSettingsCard /></details>}
    </>
  )
}
