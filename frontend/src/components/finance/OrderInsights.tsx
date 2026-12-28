import { useState } from 'react'
import { fmtNum, profitClass } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import { change, signals, type OrderProps, type Signal } from './OrderTypes'

export default function OrderInsights({ data, open, compact = false }: OrderProps & { compact?: boolean }) {
  const [filter, setFilter] = useState<Signal | null>(null)
  const rows = data.products.filter(p => !filter || p.status === filter)
    .sort((a, b) => Math.abs(b.qty - b.previous) - Math.abs(a.qty - a.previous))
  const message = data.inProgress ? 'Hôm nay chưa kết thúc. Chọn kỳ đã kết thúc để so sánh.' : 'Chưa đủ hai kỳ để so sánh. Ngày thiếu dữ liệu không được tính là ngày bán 0 sản phẩm.'
  if (compact) {
    const changes = rows.filter(p => p.status !== 'pending' && p.qty !== p.previous).slice(0, 6)
    return (
      <Card title="Biến động nổi bật" description="Các mã thay đổi nhiều nhất về số lượng">
        {!data.comparable || !changes.length
          ? <Empty title={data.comparable ? 'Chưa có biến động' : 'Tạm ẩn so sánh'}>{data.comparable ? 'Chưa ghi nhận thay đổi ở các mã đủ điều kiện.' : message}</Empty>
          : changes.map(p => <button key={p.code} onClick={() => open(p)} className="flex w-full flex-wrap items-center justify-between gap-2 border-b border-ink-100 py-3 text-sm last:border-0 hover:bg-ink-50">
            <b className="break-all">{p.code}</b>
            <span className="ml-auto text-ink-500">{fmtNum(p.previous)} → {fmtNum(p.qty)}</span>
            <b className={`min-w-20 text-right ${profitClass(p.qty - p.previous)}`}>{p.status === 'new' ? 'Mã mới' : change(p)}</b>
          </button>)}
      </Card>
    )
  }
  if (!data.comparable) return <Empty title="Tạm ẩn cảnh báo">{message}</Empty>
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(Object.keys(signals) as Signal[]).map(key => {
          const [label, hint, color] = signals[key]
          const count = data.products.filter(p => p.status === key).length
          return <button key={key} aria-pressed={filter === key} onClick={() => setFilter(filter === key ? null : key)}
            className="rounded-xl border border-ink-100 bg-white p-3 text-left shadow-sm transition hover:border-teal-600 aria-pressed:ring-2 aria-pressed:ring-teal-700">
            <span className={`inline-block rounded-md px-2 py-1 text-xs font-medium ${color}`}>{label}</span>
            <span className="my-2 block text-2xl font-bold">{fmtNum(count)} <span className="text-xs font-normal text-ink-500">mã</span></span>
            <span className="text-xs text-ink-500">{hint}</span>
          </button>
        })}
      </div>
      <Card title={filter ? signals[filter][0] : 'Cảnh báo & cơ hội'} description="Xếp theo chênh lệch số bán. Mã mới và ngừng bán chỉ xét trong hai kỳ so sánh."
        actions={filter && <button className="text-sm font-semibold text-brand-700" onClick={() => setFilter(null)}>Xem tất cả</button>} padded={false}>
        {!rows.length ? <div className="p-4"><Empty>Không có mã trong nhóm này.</Empty></div> :
          <div className="prd"><Table stack paginate unit="mã" pageParam="signals" resetKey={filter ?? ''} head={[
            { label: 'Mã sản phẩm' }, { label: 'Kỳ trước', right: true }, { label: 'Kỳ này', right: true },
            { label: 'Tăng giảm', right: true }, { label: 'Đánh giá' }, { label: 'Gợi ý kiểm tra' },
          ]}>
            {rows.map(p => <tr key={p.code}>
              <Td label="Mã sản phẩm"><button onClick={() => open(p)} className="font-semibold text-teal-800 hover:underline">{p.code}</button></Td>
              <Td label="Kỳ trước" right>{fmtNum(p.previous)}</Td><Td label="Kỳ này" right>{fmtNum(p.qty)}</Td>
              <Td label="Tăng giảm" right className={profitClass(p.growth ?? 0)}>{change(p)}</Td>
              <Td label="Đánh giá"><span className={`whitespace-nowrap rounded px-2 py-1 text-xs ${signals[p.status][2]}`}>{signals[p.status][0]}</span></Td>
              <Td label="Gợi ý kiểm tra" className="cell-full md:min-w-48 text-xs">{signals[p.status][3]}</Td>
            </tr>)}
          </Table></div>}
      </Card>
    </div>
  )
}
