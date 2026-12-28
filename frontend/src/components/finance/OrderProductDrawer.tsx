import { useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtDate, fmtNum, fmtPct, fmtVnd, shiftIso } from '../../lib/format'
import { Drawer, Empty, Table, Td } from '../ui'
import { average, signals, type OrderProduct, type OrderReport } from './OrderTypes'

function Distribution({ label, values, total }: { label: string; values: Record<string, number>; total: number }) {
  const rows = Object.entries(values).sort((a, b) => b[1] - a[1])
  const missing = total - rows.reduce((sum, [, n]) => sum + n, 0)
  if (missing > 0 && rows.length) rows.push(['Chưa rõ', missing])
  return (
    <div className="min-w-0 rounded-xl border border-ink-100 p-3">
      <h4 className="mb-3 font-semibold">{label}</h4>
      {!rows.length ? <p className="text-xs text-ink-500">Chưa có thông tin phân loại.</p> :
        rows.map(([name, n]) => <div key={name} className="mb-3 space-y-1 text-xs">
          <div className="flex justify-between gap-2"><span className="break-words">{name}</span><b className="shrink-0">{fmtNum(n)} · {fmtPct(n / total)}</b></div>
          <div className="h-1.5 rounded bg-ink-50"><div className="h-full rounded bg-teal-600" style={{ width: `${100 * n / total}%` }} /></div>
        </div>)}
    </div>
  )
}

export default function OrderProductDrawer({ product: p, data, onClose }: { product: OrderProduct; data: OrderReport; onClose: () => void }) {
  const [search, setSearch] = useState('')
  const end = data.daily[data.daily.length - 1].date
  const dates = new Set(data.history)
  const history = Array.from({ length: 90 }, (_, i) => {
    const date = shiftIso(end, i - 89)
    return { date, qty: dates.has(date) ? (p.byDay[date] ?? 0) : null }
  })
  const orders = new Map<string, { date: string; qty: number; revenue: number; skus: Set<string> }>()
  for (const line of p.lines) {
    if (!line.order || !line.order.toLowerCase().includes(search.trim().toLowerCase())) continue
    const item = orders.get(line.order) ?? { date: line.date, qty: 0, revenue: 0, skus: new Set<string>() }
    item.qty += line.qty
    item.revenue += line.revenue
    if (line.sku) item.skus.add(line.sku)
    orders.set(line.order, item)
  }
  const rows = [...orders].sort((a, b) => b[1].date.localeCompare(a[1].date))
  return (
    <Drawer wide open title={p.code} onClose={onClose} subtitle={`${signals[p.status][0]} · ${fmtDate(data.daily[0].date)} – ${fmtDate(end)}`}>
      <div className="space-y-5 text-sm">
        <div className="grid grid-cols-2 gap-4 rounded-xl bg-linear-to-br from-[#122f35] to-[#0f655c] p-4 text-white sm:grid-cols-3">
          {[
            ['Số bán', fmtNum(p.qty)], ['Đơn có mã này', fmtNum(p.orders)], ['TB/ngày có dữ liệu', average(p.qty, data.covered)],
            ['Doanh thu thuần', fmtVnd(p.revenue)], ['Giá vốn', fmtVnd(p.cogs)], ['Lợi nhuận', fmtVnd(p.profit)],
          ].map(([label, value]) => <div key={label}><div className="mb-1 text-xs text-teal-100">{label}</div><b className="break-all tabular-nums">{value}</b></div>)}
        </div>
        <p className="text-xs text-ink-500">Số tiền tạm tính sau hoàn dự kiến theo Báo cáo nhanh. Dấu — khi chưa có giao dịch hoặc chưa đủ nguồn tính.</p>
        <section>
          <h3 className="font-semibold">Sức bán 90 ngày đến {fmtDate(end)}</h3>
          <div className="mt-4 h-40">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history} margin={{ right: 12, top: 8 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#dce8e8" />
                <XAxis dataKey="date" fontSize={10} minTickGap={18} tickFormatter={d => fmtDate(d).slice(0, 5)} />
                <YAxis fontSize={10} width={32} allowDecimals={false} />
                <Tooltip labelFormatter={d => fmtDate(String(d))} formatter={v => fmtNum(Number(v))} />
                <Area dataKey="qty" name="Số bán" type="monotone" stroke="#0f766e" fill="#99dfcc" strokeWidth={2} dot={{ r: 1.5 }} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {[7, 30, 90].map(n => {
              const days = history.slice(-n).filter(d => d.qty != null)
              const qty = days.reduce((sum, d) => sum + (d.qty ?? 0), 0)
              return <div key={n} className="rounded-lg bg-ink-50 p-2.5 text-xs">
                <span className="font-medium">{n} ngày</span>
                <b className="my-1 block text-lg">{fmtNum(days.length ? qty : null)}</b>
                <span className="block text-teal-800">{average(qty, days.length)} / ngày</span>
                <span className="text-ink-500">Có {days.length}/{n} ngày</span>
              </div>
            })}
          </div>
        </section>
        <div className="grid gap-3 sm:grid-cols-2">
          <Distribution label="Màu sắc trong kỳ" values={p.colors} total={p.qty} />
          <Distribution label="Kích cỡ trong kỳ" values={p.sizes} total={p.qty} />
        </div>
        <h3 className="font-semibold">Đơn liên quan trong kỳ · {fmtNum(p.orders)}</h3>
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Tìm mã đơn" aria-label="Tìm mã đơn" />
        {!rows.length ? <Empty>Không có đơn phù hợp.</Empty> :
          <div className="prd"><Table stack paginate unit="đơn" resetKey={search} pageParam="relatedOrders" head={[
            { label: 'Mã đơn' }, { label: 'Ngày' }, { label: 'Biến thể' }, { label: 'Số bán', right: true }, { label: 'Doanh thu mã', right: true },
          ]}>
            {rows.map(([id, row]) => <tr key={id}><Td label="Mã đơn" className="break-all">{id}</Td><Td label="Ngày">{fmtDate(row.date)}</Td><Td label="Biến thể" className="break-words">{[...row.skus].join(' · ') || '—'}</Td>
              <Td label="Số bán" right>{fmtNum(row.qty)}</Td><Td label="Doanh thu mã" className="cell-full" right>{fmtVnd(row.revenue)}</Td></tr>)}
          </Table></div>}
      </div>
    </Drawer>
  )
}
