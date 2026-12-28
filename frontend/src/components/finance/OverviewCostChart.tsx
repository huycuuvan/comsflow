import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { CHANNEL_LABEL, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import type { ChannelSummary, Totals } from './OverviewValues'
import { Card, Empty } from '../ui'

const categories = [
  ['fees', 'Phí sàn', '#2d7378'], ['ads', 'Quảng cáo', '#f5823e'], ['cogs', 'Giá vốn', '#6e62b3'],
  ['other_direct', 'Trực tiếp khác', '#4899a6'], ['additional_expense', 'Chi phí bổ sung', '#d69b38'],
] as const

function steps(t: Totals) {
  // Keep the server's profit authoritative, including return reserves and other channel adjustments.
  if (t.profit == null || t.ads == null) return []
  const delta = t.profit - t.gmv + categories.reduce((sum, [key]) => sum + (t[key] ?? 0), 0)
  const changes: { name: string; value: number }[] = categories.map(([key, name]) => ({ name, value: -(t[key] ?? 0) }))
  changes.push({ name: 'Hoàn & điều chỉnh', value: delta })
  let running = t.gmv
  const bars = changes.map(({ name, value }) => {
    const start = running
    running += value
    return { name, start, end: running, value, total: false }
  })
  return [{ name: 'GMV / Doanh thu', start: 0, end: t.gmv, value: t.gmv, total: true }, ...bars,
    { name: 'Lợi nhuận', start: 0, end: t.profit, value: t.profit, total: true }]
}

export default function OverviewCostChart({ total, channels, available }: {
  total: Totals; channels: ChannelSummary[]; available: boolean
}) {
  const [detail, setDetail] = useState<number | null>(null)
  if (total.profit == null || total.ads == null) return null
  const bars = steps(total)
  const min = Math.min(...bars.map((s) => s.end), 0)
  const max = Math.max(...bars.map((s) => s.end), 0)
  const scale = (v: number) => (v - min) * 100 / (max - min || 1)
  const show = available || channels.some((c) => c.profit || c.additional_expense)
  const adjustments = bars.length - 2
  const details = channels.map((c) => ({ channel: c.channel, steps: steps(c) }))
  const hasAdjustments = Math.abs(bars[adjustments].value) >= 0.5 || details.some((c) => Math.abs(c.steps[adjustments].value) >= 0.5)
  return <div className="grid gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,1fr)]">
    <Card title="Từ doanh thu đến lợi nhuận" description="Chọn một khoản để xem chi tiết theo kênh">
      {!show ? <Empty>Chưa có giao dịch hoặc chi phí.</Empty> : bars.map((s, i) => {
        if (i === adjustments && !hasAdjustments) return null
        const color = i === 0 ? 'bg-teal-800' : s.value < 0 ? s.total ? 'bg-rose-600' : 'bg-orange-400' : 'bg-emerald-500'
        return <div key={s.name}>
          <button aria-expanded={detail === i} className={'grid w-full grid-cols-[1fr_auto] items-center gap-2 rounded-lg px-1 py-2.5 text-left text-xs hover:bg-ink-50 sm:grid-cols-[145px_1fr_120px] ' + (s.total ? 'bg-ink-50 font-bold' : '')}
            onClick={() => setDetail(detail === i ? null : i)}>
            <span className="flex items-center gap-1"><ChevronDown size={13} className={detail === i ? 'rotate-180' : ''} />{s.name}</span>
            <span aria-hidden className="relative col-span-2 row-start-2 h-3 rounded-sm bg-ink-50 sm:col-span-1 sm:row-start-auto">
              <span className="absolute inset-y-0 w-px bg-ink-300" style={{ left: scale(0) + '%' }} />
              <span className={'absolute inset-y-0 rounded-sm ' + color} style={{ left: scale(Math.min(s.start, s.end)) + '%', width: Math.abs(scale(s.start) - scale(s.end)) + '%' }} />
            </span>
            <span className={'text-right tabular-nums ' + (i ? profitClass(Math.round(s.value)) : '')}>{fmtVnd(Math.round(s.value) || 0)}</span>
          </button>
          {detail === i && <div className="space-y-1 bg-teal-50/60 px-4 py-2 text-xs">{details.map((c) =>
            <p className="flex justify-between" key={c.channel}><span>{CHANNEL_LABEL[c.channel]}</span><b>{fmtVnd(Math.round(c.steps[i].value) || 0)}</b></p>)}</div>}
        </div>
      })}
      {show && hasAdjustments && <p className="mt-3 text-xs text-ink-500">Hoàn &amp; điều chỉnh là phần chênh lệch còn lại so với lợi nhuận từng kênh, gồm ảnh hưởng của hoàn dự kiến.</p>}
    </Card>
    <Card title="Cơ cấu chi phí" description="Tỷ lệ từng khoản trên doanh thu thuần">
      {total.net <= 0 ? <Empty>Chưa có doanh thu dương để tính tỷ lệ.</Empty> : <div className="space-y-4">
        {categories.map(([key, name, color]) => {
          const ratio = (total[key] ?? 0) / total.net
          return <div key={key}>
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs"><span>{name}</span><span className="ml-auto tabular-nums">{fmtVnd(total[key])}</span><b className="min-w-12 text-right">{fmtPct(ratio)}</b></div>
            <div className="h-2 overflow-hidden rounded-full bg-ink-100"><div className="h-full rounded-full" style={{ width: Math.min(100, Math.abs(ratio) * 100) + '%', background: color }} /></div>
          </div>
        })}
        <div className="flex justify-between rounded-lg bg-teal-50 p-3 text-sm font-semibold text-teal-900">Biên lợi nhuận <span>{fmtPct(total.profit / total.net, 2)}</span></div>
      </div>}
    </Card>
  </div>
}
