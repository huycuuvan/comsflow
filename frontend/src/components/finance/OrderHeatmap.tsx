import { useState } from 'react'
import { Card } from '../ui'
import { average, type OrderProps } from './OrderTypes'

const labels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const shades = ['bg-ink-50 text-ink-500', 'bg-teal-50 text-teal-900', 'bg-teal-100 text-teal-900', 'bg-teal-200 text-teal-950', 'bg-teal-700 text-white', 'bg-teal-900 text-white']

export default function OrderHeatmap({ data, open }: OrderProps) {
  const [all, setAll] = useState(false)
  const days = labels.map(() => [] as string[])
  for (const d of data.daily) {
    if (d.qty != null) days[(new Date(d.date).getUTCDay() + 6) % 7].push(d.date)
  }
  const sold = data.products.filter(p => p.qty)
  const rows = sold.slice(0, all ? sold.length : 10).map(product => ({
    product, cells: days.map(dates => dates.reduce((n, date) => n + (product.byDay[date] ?? 0), 0)),
  }))
  if (!rows.length) return null
  const max = rows.reduce((m, row) => Math.max(m, ...row.cells.map((v, i) => v / (days[i].length || 1))), 0)
  return (
    <Card title="Sức bán theo thứ" description="Số bán trung bình mỗi ngày có dữ liệu. Ô đậm hơn cho biết sức bán cao hơn."
      actions={sold.length > 10 && <button className="text-sm font-medium text-brand-700" onClick={() => setAll(!all)}>{all ? 'Thu gọn' : 'Xem tất cả mã'}</button>}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[540px] table-fixed border-separate border-spacing-1 text-xs tabular-nums">
          <thead><tr className="text-ink-500"><th className="w-28 text-left">Mã sản phẩm</th>
            {labels.map((label, i) => <th key={label} className="pb-2">{label}<span className="block text-[11px] font-normal">{days[i].length} ngày</span></th>)}
          </tr></thead>
          <tbody>
            {rows.map(({ product, cells }) => <tr key={product.code}>
              <th className="sticky left-0 bg-white text-left"><button onClick={() => open(product)} className="break-all py-2 text-left hover:text-brand-700">{product.code}</button></th>
              {cells.map((n, i) => {
                const count = days[i].length
                const shade = count ? shades[Math.min(5, Math.ceil(n / count / max * 5))] : 'border border-dashed border-ink-100 text-ink-400'
                return <td key={i} className={`rounded-md text-center ${shade}`}>
                  <button className="w-full py-2" title={`${product.code} · ${labels[i]} · ${n} sản phẩm / ${count} ngày`} onClick={() => open(product)}>{average(n, count)}</button>
                </td>
              })}
            </tr>)}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
