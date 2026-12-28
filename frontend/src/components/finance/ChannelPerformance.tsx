import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Music2, ShoppingBag, Store } from 'lucide-react'
import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { CHANNEL_LABEL, fmtNum, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import type { Channel } from '../../lib/types'
import type { ChannelSummary, Overview } from './OverviewValues'
import { Card, Empty } from '../ui'

const brands = {
  tiktok: { color: '#166361', icon: Music2 },
  shopee: { color: '#f57936', icon: ShoppingBag },
  retail: { color: '#7264be', icon: Store },
}
type Props = { channels: ChannelSummary[]; onSelect: (channel: Channel | 'all') => void }
type Metric = 'gmv' | 'orders' | 'profit'

export function ChannelShare({ channels, scope, onSelect, data }: Props & { data: Overview; scope: Channel | 'all' }) {
  const [metric, setMetric] = useState<Metric>('gmv')
  const incomplete = metric === 'profit' && channels.some(c => c.profit == null)
  const entries = incomplete ? [] : channels.filter((c) => (c[metric] ?? 0) > 0)
  const total = entries.reduce((sum, c) => sum + (c[metric] ?? 0), 0)
  const compact = (n: number, scale: number) => (n / scale).toLocaleString('vi-VN', { maximumFractionDigits: 2 })
  const center = metric === 'orders' ? fmtNum(total) : total >= 1e9 ? compact(total, 1e9) + ' tỷ' : total >= 1e6 ? compact(total, 1e6) + ' tr' : fmtVnd(total)
  const format = metric === 'orders' ? fmtNum : fmtVnd
  const highlighted = channels.find((c) => c.channel === scope)
  const select = (channel: Channel) => onSelect(scope === channel ? 'all' : channel)
  return <Card title="Tỷ trọng đa kênh" actions={<select aria-label="Chỉ số tỷ trọng" value={metric} className="text-xs!" onChange={(e) => setMetric(e.target.value as Metric)}>
    <option value="gmv">Doanh thu</option><option value="orders">Đơn hàng</option><option value="profit">Lợi nhuận</option>
  </select>}>
    {total > 0 ? <div className="relative mx-auto h-44">
      <ResponsiveContainer>
        <PieChart>
          <Pie data={entries} dataKey={metric} nameKey="channel" startAngle={90} endAngle={-270} innerRadius="72%" outerRadius="98%" paddingAngle={entries.length > 1 ? 3 : 0}
            stroke="none" isAnimationActive={false} className="cursor-pointer" onClick={(_, i) => select(entries[i].channel)}>
            {entries.map(({ channel }) => <Cell key={channel} fill={brands[channel].color} opacity={scope === 'all' || channel === scope ? 1 : 0.3} />)}
          </Pie>
          <Tooltip formatter={(v, name) => [format(Number(v)), CHANNEL_LABEL[String(name)]]} />
        </PieChart>
      </ResponsiveContainer>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-xs text-ink-500">
        <span>{highlighted ? CHANNEL_LABEL[scope] : metric === 'profit' ? 'Tổng lãi dương' : metric === 'orders' ? 'Tổng đơn' : 'Doanh thu'}</span>
        <b className="text-base text-ink-900">{highlighted ? fmtPct(Math.max(0, highlighted[metric] ?? 0) / total) : center}</b>
      </div>
    </div> : <Empty>{incomplete ? 'Chưa đủ ADS để tính tỷ trọng lợi nhuận.' : metric === 'profit' ? 'Chưa có lợi nhuận dương.' : 'Chưa có số liệu để tính tỷ trọng.'}</Empty>}
    <div className="mt-2 space-y-1">
      {channels.map((c) => <button key={c.channel} aria-pressed={scope === c.channel} onClick={() => select(c.channel)}
        className={'flex w-full flex-wrap items-center gap-2 rounded-lg px-2 py-2 text-xs hover:bg-ink-50 ' + (scope === c.channel ? 'bg-orange-50' : '')}>
        <span className="size-2 rounded-full" style={{ background: brands[c.channel].color }} />
        <span>{CHANNEL_LABEL[c.channel]}</span><b className="ml-auto">{data.reports[c.channel].daily.length || c[metric] ? format(c[metric]) : '—'}</b>
        <span className="w-12 text-right text-ink-500">{incomplete ? '—' : (c[metric] ?? 0) < 0 ? 'Âm' : total && (c[metric] || data.reports[c.channel].daily.length) ? fmtPct((c[metric] ?? 0) / total) : '—'}</span>
      </button>)}
    </div>
    <p className="mt-2 text-xs text-ink-500">{metric === 'profit' ? 'Tỷ trọng chỉ tính trên tổng lãi dương.' : 'Chọn kênh để lọc, bấm lại để xem tất cả.'}</p>
  </Card>
}

export default function ChannelPerformance({ channels, data, old, onSelect }: Omit<Props, 'onSelect'> & { data: Overview; old?: Overview; onSelect?: Props['onSelect'] }) {
  return <div className={'grid gap-4 ' + (channels.length > 1 ? 'lg:grid-cols-3' : '')}>
    {channels.map((c) => {
      const { icon: Icon, color } = brands[c.channel]
      const daily = data.reports[c.channel].daily
      const prior = old?.channels.find((v) => v.channel === c.channel)
      const delta = daily.length && old?.reports[c.channel].daily.length && prior?.profit != null && c.profit != null ? c.profit - prior.profit : null
      return <section key={c.channel} className="min-w-0 rounded-xl border border-ink-100 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-lg p-2" style={{ color, backgroundColor: color + '12' }}><Icon size={17} /></span>
          <h2 className="font-semibold">{CHANNEL_LABEL[c.channel]}</h2>
          <span className={'ml-auto rounded-full px-2 py-1 text-xs ' + (daily.length && c.ready ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-900')}>{!daily.length ? 'Chưa có đơn' : c.ready ? 'Đủ dữ liệu' : 'Tạm tính'}</span>
        </div>
        <div className="my-4 flex flex-wrap items-center justify-between gap-2">
          <div><p className="text-xs text-ink-500">Doanh thu · {fmtNum(c.orders)} đơn</p><b className="text-lg">{daily.length ? fmtVnd(c.gmv) : '—'}</b></div>
          {daily.length > 1 && <div className="h-12 w-24" aria-label="Xu hướng doanh thu">
            <ResponsiveContainer><AreaChart data={daily}>
              <Area dataKey={c.channel === 'retail' ? 'revenue' : 'gmv'} type="monotone" stroke={color} fill={color} fillOpacity={0.12} isAnimationActive={false} />
            </AreaChart></ResponsiveContainer>
          </div>}
        </div>
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap justify-between gap-1">Lợi nhuận điều chỉnh <b className={profitClass(c.profit ?? 0)}>{daily.length || c.profit ? fmtVnd(c.profit) : '—'}</b></div>
          <div className="flex justify-between text-xs text-ink-600">Biên lợi nhuận <b>{c.profit != null && c.net > 0 ? fmtPct(c.profit / c.net, 2) : '—'}</b></div>
          <div className="flex flex-wrap justify-between gap-1 text-xs text-ink-600">Chênh lệch lợi nhuận <b className={profitClass(delta ?? 0)}>{delta != null && delta > 0 ? '+' : ''}{fmtVnd(delta)}</b></div>
        </div>
        <div className="mt-4 flex flex-wrap justify-between gap-3 border-t border-ink-100 pt-3 text-xs font-semibold">
          {onSelect && <button className="text-ink-600 hover:underline" onClick={() => onSelect(channels.length === 1 ? 'all' : c.channel)}>{channels.length === 1 ? 'Hiện tất cả kênh' : 'Lọc theo kênh'}</button>}
          <Link className="inline-flex items-center gap-1 text-brand-700" to={'/finance/' + c.channel}>Mở báo cáo <ArrowUpRight size={15} /></Link>
        </div>
      </section>
    })}
  </div>
}
