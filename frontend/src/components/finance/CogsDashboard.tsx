import { useState } from 'react'
import { ArrowUpRight, CircleDollarSign, Layers, Percent, ShieldAlert } from 'lucide-react'
import { CHANNEL_LABEL, fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { cogsGroups, cogsTotals, type CogsChannel, type CogsReport, type CogsSelection, type CogsTab } from '../costs-model'
import { Empty, Notice, Segmented } from '../ui'
import CogsCharts from './CogsCharts'
import CogsProducts from './CogsProducts'
import CogsInsights from './CogsInsights'
import CogsDetailDrawer from './CogsDetailDrawer'

type Scope = CogsChannel | 'all'
export default function CogsDashboard({ data, tab, open, edit }: {
  data: CogsReport; tab: CogsTab; open: (tab: CogsTab) => void; edit: (code: string, structure: boolean) => void
}) {
  const [scope, setScope] = useState<Scope>('all')
  const [selection, inspect] = useState<CogsSelection | null>(null)
  const rows = scope === 'all' ? data.rows : data.rows.filter(r => r.channel === scope)
  const panel = { rows, inspect }
  const { net, cost, known, pending, gross, margin } = cogsTotals(rows)
  const products = cogsGroups(rows, 'code')
  const needs = products.filter(p => p.pending.length).length
  const channels = cogsGroups(rows, 'channel')
  const previous = data.previous.filter(c => scope === 'all' || c.channel === scope)
  const comparable = cost != null && channels.length === previous.length && channels.every(c =>
    previous.some(p => p.channel === c.name && p.cost != null && p.days === data.days) && new Set(c.rows.map(r => r.date)).size === data.days)
  const past = previous.reduce((n, p) => n + (p.cost ?? 0), 0)
  const change = comparable && past > 0 ? cost / past - 1 : null
  const cards = [
    { label: 'Giá vốn / doanh thu thuần', value: fmtPct(cost != null && net > 0 ? cost / net : null), note: 'Doanh thu ' + fmtVnd(rows.length ? net : null), Icon: Percent },
    { label: 'Lãi gộp', value: fmtVnd(gross), note: 'Biên lãi gộp ' + fmtPct(margin), Icon: CircleDollarSign },
    { label: 'Mã đủ giá', value: fmtNum(products.length - needs) + ' / ' + fmtNum(products.length), note: 'Trong các mã phát sinh', Icon: Layers },
    { label: 'Mã cần kiểm tra', value: fmtNum(needs), note: 'Doanh thu liên quan ' + fmtVnd(cogsTotals(pending).net), Icon: ShieldAlert },
  ]
  return <div className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Segmented<Scope> value={scope} label="Kênh bán" onChange={setScope} options={[['all', 'Tất cả kênh'], ['tiktok', 'TikTok'], ['shopee', 'Shopee'], ['retail', 'Bán lẻ']]} />
      <span className="text-xs text-ink-500">{fmtDate(data.start)} – {fmtDate(data.end)} · {new Set(rows.map(r => r.date)).size}/{data.days} ngày có dòng bán</span>
    </div>
    {tab === 'overview' && <div className="grid min-w-0 gap-4 xl:grid-cols-[1fr_1.55fr]">
      <section className="relative isolate flex min-w-0 flex-col justify-between gap-5 overflow-hidden rounded-2xl bg-linear-to-br from-[#102f35] via-[#124c4b] to-[#088477] p-5 text-white shadow-sm sm:p-6">
        <div aria-hidden className="absolute -top-14 -right-10 -z-10 size-52 rotate-30 rounded-[32%] border-[24px] border-white/5 ring-[24px] ring-white/5" />
        <div>
          <div className="flex items-center gap-2 text-xs font-bold tracking-wider text-teal-50"><span className="size-2 rounded-full bg-orange-400" />
            {pending.length ? 'GIÁ VỐN ĐÃ XÁC ĐỊNH' : 'GIÁ VỐN HÀNG BÁN'}</div>
          <button className="mt-3 flex max-w-full items-center gap-2 text-left text-2xl font-bold tracking-tight sm:text-3xl" onClick={() => open('products')}>
            <span className="break-words">{fmtVnd(rows.some(r => r.cost != null) ? known : null)}</span><ArrowUpRight className="shrink-0 text-teal-200" size={21} />
          </button>
          <p className="mt-2 text-xs text-teal-50">{change == null ? 'Chưa đủ dữ liệu so sánh' :
            (change > 0 ? '+' : '') + fmtPct(change) + ' so với ' + fmtVnd(past)}</p>
          {data.previousFrom && <p className="mt-1 text-xs text-teal-100">Kỳ trước · {fmtDate(data.previousFrom)} – {fmtDate(data.previousTo)}</p>}
        </div>
        <div>
          <div className="mb-2 flex flex-wrap justify-between gap-1 text-xs"><span>Tỷ lệ mã đủ giá</span><b>{fmtPct(products.length ? 1 - needs / products.length : null)}</b></div>
          <div className="h-2 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-linear-to-r from-orange-400 to-amber-300" style={{ width: (products.length ? 100 - needs * 100 / products.length : 0) + '%' }} /></div>
        </div>
      </section>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        {cards.map(({ label, value, note, Icon }, i) => <button key={label} onClick={() => open(i === 3 ? 'control' : 'products')}
          className="min-w-0 rounded-xl border border-ink-100 bg-white p-3 text-left shadow-sm transition hover:border-teal-400 sm:p-4">
          <span className="flex justify-between gap-1 text-xs font-semibold text-ink-600">{label}<Icon size={17} className={i === 3 ? 'shrink-0 text-orange-600' : 'shrink-0 text-teal-700'} /></span>
          <b className="mt-2 block break-words text-lg tracking-tight sm:text-xl">{value}</b>
          <span className="text-xs text-ink-500">{note}</span>
        </button>)}
      </div>
    </div>}
    {!rows.length ? <Empty>Chưa có dữ liệu bán hàng của {CHANNEL_LABEL[scope]} trong kỳ. Anh có thể thiết lập giá trước ở Bảng giá.</Empty> : <>
      {needs > 0 && tab !== 'control' && <Notice tone="warning">Chưa đủ căn cứ tính lãi gộp cho {needs} mã hoặc nhóm chưa nhận diện.
        <button className="ml-2 font-bold underline" onClick={() => open('control')}>Kiểm tra ngay</button></Notice>}
      {tab === 'overview' && <CogsCharts {...panel} start={data.start} days={data.days} />}
      {tab === 'products' && <CogsProducts {...panel} />}
      {tab === 'control' && <CogsInsights {...panel} />}
      <p className="text-xs leading-relaxed text-ink-500">Chỉ tính kênh có dữ liệu. Lãi gộp bằng doanh thu thuần trừ giá vốn sau điều chỉnh hoàn hàng, trước phí sàn, ADS và vận hành. Bán lẻ gồm phí giao hàng thu khách, chia doanh thu theo tỷ trọng tiền hàng và giữ giá đã lưu.</p>
    </>}
    {selection && <CogsDetailDrawer selection={selection} close={() => inspect(null)} edit={edit} />}
  </div>
}
