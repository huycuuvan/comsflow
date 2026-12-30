import type { Alert } from '../../lib/types'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { usePeriod } from '../../context/PeriodContext'
import { get } from '../../lib/api'
import { fmtDate, fmtVnd } from '../../lib/format'
import TikTokTrendChart, { type DetailedReport } from './TikTokTrendChart'
import { Button, Card, Empty, ErrorBox, Notice } from '../ui'
import { classify, fromStatement, type FeeEntry, type Part, type Kind, type Report, type Transaction } from './ProfitBridge'
import SettlementBreakdown from './SettlementBreakdown'

interface Statement { id: string; date: string; settlement: number }
interface Shop { id: string; name: string; error: string; statements: Statement[] }
interface Detail { sourceTotal: number; complete: boolean; transactions: Transaction[] }

function StatementReport({ rows, matched }: { rows: Transaction[]; matched: boolean }) {
  const [mapping, setMapping] = useState<Record<number, Kind>>({})
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const value = (key: string) => {
    const s = inputs[key]?.trim()
    return s && /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : null
  }
  const review = rows.map((row, index) => ({ row, index, kind: classify(row) }))
    .filter(item => item.kind === 'unknown' || item.kind === 'review')
  const pending = review.filter(({ index, kind }) => ['unknown', 'review'].includes(mapping[index] ?? kind))
  const result = fromStatement(rows, { ads: value('ads'), cogs: value('cogs'), fixed: value('fixed'), variable: value('variable') }, mapping)
  if (!matched) {
    return <Notice tone="warning">Chi tiết chưa khớp tổng sao kê. Chưa thể tính lợi nhuận.</Notice>
  }
  if (!rows.length) return <Empty>Không có giao dịch kinh doanh trong sao kê này.</Empty>
  return (
    <div className="space-y-4">
      {!!review.length && <details open className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <summary className="cursor-pointer font-semibold">Phân loại giao dịch · {pending.length}/{review.length} dòng cần kiểm tra</summary>
        <p className="my-2 text-xs leading-relaxed">Đối chiếu từng dòng với sàn. Chỉ chọn hoàn thuế khi sao kê ghi rõ hoàn thuế của shop. Lựa chọn chỉ dùng cho lần xem này.</p>
        <div className="max-h-72 divide-y divide-amber-200 overflow-y-auto">
          {review.map(({ row, index, kind }) => (
            <label key={index} className="grid items-center gap-2 py-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(12rem,18rem)]">
              <span className="break-words">{row.adjustmentLabel || row.type || 'Thiếu loại giao dịch'}
                <span className="block text-xs">Giao dịch {row.transactionId || '#' + (index + 1)}{row.order_id && ' · Đơn ' + row.order_id}</span>
              </span>
              <b className="tabular-nums">{fmtVnd(row.settlement)}</b>
              <select className="min-w-0 max-w-full" aria-label={'Phân loại dòng ' + (index + 1)} value={mapping[index] ?? kind}
                onChange={e => setMapping({ ...mapping, [index]: e.target.value as Kind })}>
                <option value={kind}>Chưa xác định</option>
                {row.settlement > 0 && <option value="taxRefund">Hoàn tiền sau điều chỉnh thuế</option>}
                <option value="adjustment">Điều chỉnh kinh doanh</option>
                {kind === 'unknown' && <option value="ads">Quảng cáo qua sàn</option>}
                {kind === 'unknown' && <option value="order">Đơn hàng / hoàn trả</option>}
                <option value="excluded">Loại khỏi kết quả kinh doanh</option>
              </select>
            </label>
          ))}
        </div>
      </details>}
      {!result ? <Notice tone="warning">Cần phân loại đủ giao dịch và đối chiếu từng đơn trước khi tính.</Notice> : (
        <>
          <p className="text-sm">Quyết toán kinh doanh {fmtVnd(result.net)} · ADS đã trừ {fmtVnd(result.withheldAds)}</p>
          {rows.some(r => r.fees.some(f => f.name === 'Phí hạ tầng')) &&
            <Notice>Đối chiếu phí hạ tầng với phí xử lý đơn trên sàn theo cùng mã đơn. Hệ thống chỉ tính số tiền sàn đã trừ.</Notice>}
          <p className="text-xs text-ink-600">Chỉ nhập chi phí của sao kê này, đơn vị đồng. ADS ngoài sàn đã gồm thuế, không nhập lại ADS đã khấu trừ. Nhập 0 nếu không phát sinh. Số liệu chỉ dùng để xem thử, không lưu vào sổ.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries({ ads: 'ADS ngoài sàn', cogs: 'Giá vốn', fixed: 'Định phí', variable: 'Biến phí' }).map(([key, label]) => (
              <label className="min-w-0 text-xs font-medium" key={key}>{label}
                <input className="mt-1 w-full" inputMode="numeric" placeholder="Chưa có số liệu" value={inputs[key] ?? ''}
                  onChange={(e) => setInputs({ ...inputs, [key]: e.target.value })} />
                {inputs[key] && (value(key) == null ? <span className="text-red-700">Nhập số nguyên không âm</span> : fmtVnd(value(key)))}
              </label>
            ))}
          </div>
          <SettlementBreakdown report={result.report} source="THEO SAO KÊ · XEM THỬ" />
        </>
      )}
    </div>
  )
}

function Statements() {
  const { from, to } = usePeriod()
  const [selected, setSelected] = useState('')
  const list = useMutation({ mutationFn: () => get<{ shops: Shop[] }>('/pnl/tiktok/costs/statements', { date_from: from, date_to: to }) })
  const detail = useMutation({ mutationFn: ({ shop, statement }: { shop: string; statement: string }) =>
    get<Detail>('/pnl/tiktok/costs/statements/' + statement, { shop_id: shop, detail: true }) })
  const options = (list.data?.shops ?? []).flatMap((shop) => shop.error ? [] : shop.statements
    .filter((s) => s.date >= from && s.date <= to)
    .map((s) => ({ ...s, shop: shop.id, name: shop.name, key: shop.id + ':' + s.id })))
  const choice = options.find((s) => s.key === selected)
  return (
    <Card title="Sao kê TikTok Shop">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-600">Đọc các trang sao kê theo ngày tại Việt Nam và đối chiếu tổng tiền trước khi tính.</p>
          <Button loading={list.isPending} disabled={detail.isPending} onClick={() => { setSelected(''); detail.reset(); list.mutate() }}>Đọc danh sách sao kê</Button>
        </div>
        <ErrorBox error={list.error ?? detail.error} />
        {list.data?.shops.map((s) => s.error ? (
          <Notice key={s.id} tone="warning">{s.name} · {s.error}</Notice>
        ) : null)}
        {list.data && !options.length && !list.data.shops.some(s => s.error) && <Empty>Chưa tìm thấy sao kê trong kỳ. <Link className="underline" to="/finance/imports">Kiểm tra kết nối</Link></Empty>}
        {!!options.length && (
          <div className="flex flex-wrap items-center gap-3">
            <select className="min-w-0 max-w-full" aria-label="Chọn sao kê" disabled={detail.isPending} value={selected} onChange={(e) => { setSelected(e.target.value); detail.reset() }}>
              <option value="">Chọn shop và sao kê</option>
              {options.map((s) => <option key={s.key} value={s.key}>{s.name} · {fmtDate(s.date)} · {s.id}</option>)}
            </select>
            <Button disabled={!choice || list.isPending} loading={detail.isPending} onClick={() => choice && detail.mutate({ shop: choice.shop, statement: choice.id })}>Đọc giao dịch</Button>
          </div>
        )}
        {choice && detail.data && (detail.data.complete
          ? <StatementReport key={choice.key} rows={detail.data.transactions} matched={detail.data.sourceTotal === choice.settlement} />
          : <Notice tone="warning">Sao kê còn trang chưa tải. Chưa đủ giao dịch để tính lợi nhuận.</Notice>)}
      </div>
    </Card>
  )
}

export type QuickReport = DetailedReport & {
  feeLedger?: FeeEntry[]
  through?: string
  api?: { settled: number; estimated: number; reserve: number; cancelled?: number; returned?: number; allocated?: boolean; alerts: Alert[]; issues: string[]; at: string | null }
}

export default function FinanceDashboard({ data, source, onSource }: { source: string; onSource: (s: string) => void; data: QuickReport }) {
  const { from, to } = usePeriod()
  const t = data.total
  const lines = data.productAnalysis?.expenses
  const pending = data.productAnalysis?.pending || (!!data.api && !data.quality.ready && !data.quality.ads_missing && !data.quality.cost_warnings)
  const sum = (fixed: boolean) => !lines || pending ? null : lines.filter((l) => (l.kind === 'fixed') === fixed).reduce((n, l) => n + l.amount, 0)
  const variable = sum(false)
  const hasOps = !!t.ops && !!variable
  const hasData = data.daily.length > 0
  const adsMissing = !hasData || data.quality.ads_missing
  const video = data.ads.periods.filter((p) => p.kind === 'campaignRows').reduce((n, p) => n + p.spend, 0)
  const live = data.ads.periods.filter((p) => p.kind === 'tiktokLiveRows').reduce((n, p) => n + p.spend, 0)
  const split = !adsMissing && data.ads.periods.some(p => p.kind === 'campaignRows') && data.ads.periods.some(p => p.kind === 'tiktokLiveRows') && !data.ads.periods.some((p) => p.prorated) && Math.round(video + live) === Math.round(t.adsRaw) && !data.manualDays.length
  const adParts: Part[] = split
    ? [['ADS Video trước thuế', -video], ['ADS LIVE trước thuế', -live]]
    : [['ADS trước thuế', adsMissing ? null : -t.adsRaw]]
  const ledger = data.feeLedger ?? []
  const adjustment = ledger.reduce((n, row) => n + row.adjustment, 0)
  const r: Report = {
    revenue: t.gmvAfter, platform: t.gmvAfter - t.settleAfter + adjustment, adjustment, ledger, tax: t.taxDeduction,
    ads: adsMissing ? null : t.adsActual,
    cogs: !hasData || data.quality.cost_warnings || data.audit.some((x) => x.unmatched) ? null : t.cogsAfter,
    fixed: sum(true), variable: variable == null ? null : variable + t.ops,
    revenueParts: data.api
      ? [['Doanh thu đã quyết toán', data.api.settled], ['Doanh thu chờ quyết toán', data.api.estimated], ['Hoàn dự kiến', data.api.reserve]]
      : [['GMV', t.gmv], ['Hoàn dự kiến', t.gmvAfter - t.gmv]],
    adParts: [...adParts, ['Thuế ADS', adsMissing ? null : -t.adsTax]],
    expenseParts: [['Vận hành theo tỷ lệ', -t.ops], ...(lines ?? []).map((l): [string, number] => [l.name, -l.amount])],
  }
  return (
    <div className="space-y-4">
      {source === 'statement' ? <Statements key={from + to} /> : (
        <>
          <TikTokTrendChart key={from + to} data={data} />
          <h2 className="text-lg font-semibold">Phân tích chi phí và quyết toán</h2>
          {hasOps && <Notice tone="warning">Có cả phí vận hành theo tỷ lệ và biến phí đã phân bổ. Kiểm tra để tránh khai cùng một khoản ở hai nơi.</Notice>}
          {data.productAnalysis?.pending && <Notice tone="warning">Còn chi phí chưa phân bổ. Kiểm tra mục Chi phí vận hành.</Notice>}
          {!hasData && !data.api && (
            <Notice tone="info">Chưa có đơn hàng trong kỳ. <button className="font-medium underline" onClick={() => onSource('statement')}>Phân tích từng sao kê TikToday</button></Notice>
          )}
          {hasData ? (
            <>
              <SettlementBreakdown report={r} source="TIKTOK SHOP · TẠM TÍNH THEO KỲ" compact />
              <p className="text-xs text-ink-600">{data.api
                ? 'TikToday · Theo ngày đặt đơn. Chỉ dự phòng hoàn cho đơn chờ quyết toán. ' + (data.api.allocated ? 'Quyết toán đơn nhiều mã được phân bổ theo tỷ trọng doanh thu.' : '')
                : 'Số tạm tính đã trừ hoàn dự kiến. Các khoản chi tiết nằm trong tổng phí của nhóm. Dự phòng thuế chỉ trừ một lần khi bật trong Công thức.'}</p>
            </>
          ) : <SettlementBreakdown report={r} source="TIKTOK SHOP · CHƯA CÓ DỮ LIỆU" compact empty />}
        </>
      )}
    </div>
  )
}
