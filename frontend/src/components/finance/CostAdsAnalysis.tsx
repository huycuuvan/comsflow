import { useState } from 'react'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { Card, Empty, Notice, Table, Td } from '../ui'
import { compact, multiple, ratio, roas, type CostProps } from './CostTypes'

export default function CostAdsAnalysis({ data: d, open }: CostProps) {
  const [sort, setSort] = useState('spend')
  const [search, setSearch] = useState('')
  const [metric, setMetric] = useState('net')
  const rate = metric === 'rate'
  const series = d.daily.map(day => ({ ...day, rate: ratio(day.ads, day.net) }))
  const campaigns = d.campaigns.filter(c => (c.name + ' ' + c.code).toLowerCase().includes(search.toLowerCase().trim()))
    .sort((a, b) => sort === 'spend' ? b.spend - a.spend : (roas(b) ?? -1) - (roas(a) ?? -1))
  const video = d.sources.video, live = d.sources.live
  const pool = (video ?? 0) + (live ?? 0)
  return <>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(300px,1fr)]">
      <Card title="Quảng cáo theo ngày" description="Cột xanh là ADS phân bổ gồm thuế · Đường cam đọc theo trục phải"
        actions={<select aria-label="So sánh ADS với" value={metric} onChange={e => setMetric(e.target.value)}>
          <option value="net">Doanh thu thuần</option><option value="rate">ADS / doanh thu</option>
        </select>}>
        {d.totals.ads == null ? <Empty>Chưa đủ dữ liệu quảng cáo để phân bổ theo ngày.</Empty> :
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series} margin={{ top: 10 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#e2ebed" />
                <XAxis dataKey="date" minTickGap={15} fontSize={10} axisLine={false} tickLine={false} tickFormatter={v => fmtDate(v).slice(0, 5)} />
                <YAxis fontSize={10} width={43} tickFormatter={compact} axisLine={false} tickLine={false} />
                <YAxis orientation="right" yAxisId="metric" fontSize={10} width={44} tickFormatter={v => rate ? fmtPct(v, 0) : compact(v)} axisLine={false} tickLine={false} />
                <Tooltip labelFormatter={v => fmtDate(String(v))} formatter={(v, name) => name === 'Tỷ lệ ADS' ? fmtPct(Number(v)) : fmtVnd(Number(v))} />
                <Bar dataKey="ads" name="ADS phân bổ" fill="#126860" maxBarSize={40} radius={[4, 4, 0, 0]} />
                <Line dataKey={metric} yAxisId="metric" type="monotone" stroke="#ee7936" strokeWidth={3} name={rate ? 'Tỷ lệ ADS' : 'Doanh thu thuần'} dot={{ r: 2 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>}
      </Card>
      <Card title="VIDEO và LIVE" description={`Trước thuế · ${d.adsDays} ngày có nguồn ADS`}>
        <div className="space-y-4">
          <div className="flex h-4 overflow-hidden rounded-lg bg-ink-50">
            {pool > 0 && <><div className="bg-teal-700" style={{ width: `${100 * (video ?? 0) / pool}%` }} /><div className="flex-1 bg-orange-400" /></>}
          </div>
          {([['VIDEO', video], ['LIVE', live]] as const).map(([label, value]) => <div key={label} className="flex items-center gap-2 text-sm">
            <span className={`size-2 rounded-full ${label === 'VIDEO' ? 'bg-teal-700' : 'bg-orange-400'}`} />
            <span>{label}</span><b className="ml-auto">{fmtVnd(value)}</b><span className="w-14 text-right text-xs text-ink-500">{fmtPct(ratio(value, pool))}</span>
          </div>)}
          <div className="flex justify-between border-t border-ink-100 pt-3 text-sm">Thuế ADS<b>{fmtVnd(d.vat)}</b></div>
          <div className="flex justify-between text-sm">Đã gồm thuế<b className="text-teal-800">{fmtVnd(d.totals.ads)}</b></div>
          <p className="text-xs text-ink-500">LIVE chỉ có tổng theo kỳ. Ngày hiển thị là ngày phân bổ chi phí, chưa phản ánh hiệu quả từng phiên.</p>
        </div>
      </Card>
    </div>
    {d.campaigns.some(c => c.partial) && <Notice>Chiến dịch chỉ giao một phần kỳ được chia chi phí theo số ngày. Doanh thu, đơn và hiệu quả của phần này chưa xác định.</Notice>}
    <Card title="Chiến dịch VIDEO theo mã" description="Chỉ gồm chiến dịch đã ghép mã. Hiệu quả là doanh thu quảng cáo chia cho chi phí trước thuế." padded={false}>
      <div className="grid gap-2 p-4 sm:grid-cols-[1fr_220px]">
        <input type="search" placeholder="Tìm chiến dịch hoặc mã" aria-label="Tìm chiến dịch" value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Xếp hạng chiến dịch" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="spend">Chi phí cao nhất</option><option value="roas">Hiệu quả cao nhất</option>
        </select>
      </div>
      {!campaigns.length ? <div className="p-4"><Empty>Chưa có chiến dịch phù hợp.</Empty></div> :
        <div className="prd"><Table paginate stack pageParam="costCampaigns" resetKey={sort + search} unit="chiến dịch" head={[
          { label: 'Chiến dịch' }, { label: 'Mã' }, { label: 'Chi phí', right: true }, { label: 'Doanh thu ADS', right: true },
          { label: 'Số đơn', right: true }, { label: 'Chi phí / đơn', right: true }, { label: 'Hiệu quả', right: true },
        ]}>
          {campaigns.map((c, i) => <tr key={i} className="cursor-pointer hover:bg-teal-50/50" onClick={() => open({ type: 'campaign', item: c })}>
            <Td label="Chiến dịch" className="cell-full"><button className="break-words text-left font-semibold text-teal-800 hover:underline">{c.name}</button>
              {c.partial && <div className="text-xs text-amber-700">Chia theo ngày</div>}</Td>
            <Td label="Mã">{c.code}</Td><Td label="Chi phí" right>{fmtVnd(c.spend)}</Td><Td label="Doanh thu ADS" right>{fmtVnd(c.gross)}</Td>
            <Td label="Số đơn" right>{fmtNum(c.orders)}</Td><Td label="Chi phí / đơn" right>{fmtVnd(ratio(c.spend, c.orders))}</Td>
            <Td label="Hiệu quả" right className={c.gross != null && c.gross < c.spend ? 'text-rose-700' : ''}>{multiple(roas(c))}</Td>
          </tr>)}
        </Table></div>}
    </Card>
  </>
}
