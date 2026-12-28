import { fmtVnd } from '../../lib/format'
import { Card } from '../ui'
import { fees, feeKeys, pct, type Totals } from './ShopeeTypes'

type Value = number | null
type Part = [string, Value]
type Group = [string, Value, Part[]?]

export default function ShopeeProfitBridge({ t }: { t: Totals }) {
  const groups: Group[] = [
    ['A. Doanh thu thuần', t.net, [['Doanh thu sản phẩm', t.gross], ['Hoàn theo số lượng', -t.returnedRevenue], ['Dự phòng hoàn', -t.returnReserve]]],
    ['B. Phí sàn', -t.fees, feeKeys.map(k => [fees[k], -t[k]])],
    ['C. Quảng cáo', t.adsActual == null ? null : -t.adsActual, [['ADS trước thuế', t.adsBeforeTax == null ? null : -t.adsBeforeTax], ['Thuế ADS', t.adsVat == null ? null : -t.adsVat]]],
    ['D. Còn lại sau sàn và quảng cáo', t.remaining],
    ['E. Giá vốn hàng hóa', t.cogs == null ? null : -t.cogs, [['Giá vốn gốc', t.rawCost == null ? null : -t.rawCost], ['Thu hồi theo hàng hoàn và dự phòng', t.rawCost == null || t.cogs == null ? null : t.rawCost - t.cogs]]],
    ['F. Vận hành', -t.agency - t.ops, [['Agency', -t.agency], ['Định phí nội bộ', -t.fixed], ['Biến phí nội bộ', -t.variable]]],
    ['G. Lợi nhuận', t.profit],
  ]
  let balance: Value = 0
  const steps = groups.map(([name, amount], i) => {
    const before: Value = balance
    const subtotal = [0, 3, 6].includes(i)
    if (subtotal) balance = amount
    else if (balance != null && amount != null) balance += amount
    else balance = null
    return { name, amount, from: subtotal ? 0 : before, to: balance, subtotal }
  })
  const min = Math.min(0, ...steps.map(s => s.to ?? 0))
  const span = Math.max(1, Math.max(0, ...steps.map(s => s.to ?? 0)) - min)
  function row(name: string, amount: Value) {
    return <div className="grid flex-1 grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1fr_145px_85px]">
      <span>{name}</span><span className="text-right tabular-nums">{fmtVnd(amount === 0 ? 0 : amount)}</span>
      <span className="hidden text-right text-ink-500 sm:block">{pct(amount === 0 ? 0 : amount, t.net)}</span>
    </div>
  }
  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-[.85fr_1.15fr]">
      <Card title="Từ doanh thu đến lợi nhuận" description="Cam là khoản trừ · Xanh là số còn lại">
        <div className="space-y-3">
          {steps.map(s => <div key={s.name} className="space-y-1.5">
            <div className="flex flex-wrap justify-between gap-1 text-xs"><span>{s.name.slice(3)}</span><b>{fmtVnd(s.amount === 0 ? 0 : s.amount)}</b></div>
            <div className="relative h-3 rounded-sm bg-ink-50">
              {s.from != null && s.to != null && <div className={`absolute h-full rounded-sm ${s.subtotal ? s.to < 0 ? 'bg-rose-500' : 'bg-teal-700' : 'bg-orange-400'}`}
                style={{ left: `${100 * (Math.min(s.from, s.to) - min) / span}%`, width: `${100 * Math.abs(s.to - s.from) / span}%` }} />}
            </div>
          </div>)}
        </div>
        {t.profit == null && <p className="mt-4 text-xs text-ink-500">Biểu đồ dừng tại khoản chưa đủ dữ liệu để tính tiếp.</p>}
      </Card>
      <Card title="Bảng lãi lỗ" description="Mở từng nhóm để xem chi tiết · VND và % doanh thu thuần" padded={false}>
        <div className="divide-y divide-ink-100 text-[13px]">
          {groups.map(([name, amount, parts]) => parts ?
            <details key={name} open={name.startsWith('A.')}>
              <summary className="group flex cursor-pointer items-center gap-2 px-4 py-3 font-semibold hover:bg-ink-50"><span className="text-teal-600 group-open:hidden">＋</span><span className="hidden text-teal-600 group-open:inline">−</span>{row(name, amount)}</summary>
              {parts.map(([label, value]) => <div className="py-2 pr-4 pl-8 text-ink-600" key={label}>{row(label, value)}</div>)}
            </details> :
            <div key={name} className="bg-teal-50 px-4 py-3 font-bold text-teal-900">{row(name, amount)}</div>)}
          <div className="flex justify-between gap-2 px-4 py-3 font-semibold"><span>H. Biên lợi nhuận</span>{pct(t.profit, t.net)}</div>
        </div>
      </Card>
    </div>
  )
}
