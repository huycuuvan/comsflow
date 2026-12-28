import { AlertTriangle, ArrowUpRight } from 'lucide-react'
import { fmtNum, fmtVnd } from '../../lib/format'
import type { FeeGroup } from './CostTypes'

export default function FeeReview<T extends FeeGroup>({ items, onOpen }: { items: T[]; onOpen: (item: T) => void }) {
  if (!items.length) return null
  let plus = 0, minus = 0, count = 0
  for (const item of items) for (const line of item.lines) {
    count++
    if (line.amount > 0) plus += line.amount
    else minus += line.amount
  }
  return (
    <section className="min-w-0 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950" aria-label="Khoản chưa xác định">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <AlertTriangle size={17} className="shrink-0" />Có {fmtNum(count)} dòng phí và điều chỉnh cần kiểm tra
      </h3>
      <p className="mt-1 text-xs leading-relaxed">Các khoản này đã nằm trong tổng quyết toán. Bấm từng khoản để tra đơn trước khi chốt lợi nhuận.</p>
      <div className="my-3 flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums">
        <span>Khoản trừ <b className="text-red-800">{fmtVnd(minus)}</b></span>
        <span>Khoản cộng <b className="text-teal-900">{fmtVnd(plus)}</b></span>
      </div>
      <div className="max-h-64 divide-y divide-amber-200 overflow-y-auto border-t border-amber-200">
        {items.map(item => <button key={item.name} type="button" onClick={() => onOpen(item)}
          className="flex w-full items-center gap-2 py-2 text-left text-xs hover:underline">
          <span className="min-w-0 flex-1 break-words">{item.name} · {fmtNum(item.lines.length)} dòng</span>
          <b className="tabular-nums">{fmtVnd(item.amount)}</b><ArrowUpRight size={14} className="shrink-0" />
        </button>)}
      </div>
    </section>
  )
}
