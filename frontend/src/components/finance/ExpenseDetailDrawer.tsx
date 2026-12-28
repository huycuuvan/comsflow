import { useState } from 'react'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Button, Drawer, Empty, Notice, Table, Td } from '../ui'
import {
  BASIS_LABEL, expenseCategory, kindLabel, netAmount, scopeLabel, sharesText,
  type Expense, type ExpenseRow, type ExpenseScope, type ExpenseSelection,
} from '../expenses-model'

export default function ExpenseDetailDrawer({ selection, scope, close, edit }: {
  selection: ExpenseSelection; scope: ExpenseScope; close: () => void; edit: (item: Expense) => void
}) {
  const { rows, day, channel, title } = selection
  const [item, set] = useState<ExpenseRow | null>(rows.length === 1 ? rows[0] : null)
  const lines = (r: ExpenseRow) => r.lines.filter(l => !channel || l.channel === channel)
  const amount = (r: ExpenseRow) => lines(r).reduce((v, l) => v + (day ? l.daily[day] ?? 0 : l.amount), 0)
  const total = rows.reduce((v, r) => v + amount(r), 0)
  const byDay = item ? lines(item).flatMap(l => Object.entries(l.daily).filter(([d]) => !day || d === day)
    .map(([date, value]) => ({ date, value, channel: l.channel }))).sort((a,b) => a.date.localeCompare(b.date)) : []
  return <Drawer open wide onClose={close} title={item?.name ?? title}
    subtitle={`${scopeLabel(channel ?? scope)} · ${day ? fmtDate(day) : 'Trong kỳ đã chọn'}`}
    footer={item && <Button onClick={() => edit(item)}>Sửa khoản chi</Button>}>
    <div className="prd min-w-0 space-y-4 text-sm">
      {item && rows.length > 1 && <button onClick={() => set(null)} className="font-semibold text-teal-700">← Quay lại danh sách</button>}
      <div className="rounded-xl bg-linear-to-br from-[#143639] to-teal-700 p-5 text-white">
        <p className="mb-1 text-xs text-teal-50">{item ? `${kindLabel(item.kind)} · ${expenseCategory(item)}` : `${rows.length} khoản chi`}</p>
        <b className="text-xl">{item?.status === 'draft' ? 'Nháp · Chưa phân bổ' : item && !item.inPeriod ? 'Ngoài kỳ' : fmtVnd(item ? amount(item) : total)}</b>
        {item && <p className="mt-2 text-xs">{sharesText(item)}</p>}
      </div>
      {!rows.length && <Empty>Không có khoản chi trong lựa chọn này.</Empty>}
      {!item && rows.map(e => <button key={e.id} className="flex w-full items-center justify-between gap-2 border-b border-ink-100 pb-3 text-left hover:text-teal-700" onClick={() => set(e)}>
        <span className="min-w-0 break-words">{e.name}<small className="block text-ink-500">{expenseCategory(e)} · {kindLabel(e.kind)}</small></span>
        <b className="shrink-0">{fmtVnd(amount(e))} ›</b>
      </button>)}
      {item && <>
        {item.duplicate && <Notice tone="warning">Có khoản chi tương tự. Kiểm tra tên, kỳ chi và kênh trước khi duyệt.</Notice>}
        <div className="space-y-2 rounded-xl border border-ink-100 p-4">
          <h3 className="font-semibold">Cách tính</h3>
          {item.kind === 'fixed' ? <>
            <p>{BASIS_LABEL[item.allocation_basis]} · {fmtDate(item.period_start)}{item.period_end && item.allocation_basis !== 'once' && ' – ' + fmtDate(item.period_end)}</p>
            <p>Giá trị gốc <b>{fmtVnd(item.amount)}</b> · Sau xử lý VAT <b>{fmtVnd(netAmount(item.amount, item.vat_rate, item.vat_included, item.deduct_vat))}</b></p>
          </> : <p>{item.driver === 'revenue' ? `${item.rate_percent}% doanh thu mỗi ngày` : `${fmtVnd(item.unit_amount)} trên mỗi đơn`}</p>}
          <p className="text-xs text-ink-600">VAT {item.vat_rate}% · {item.vat_included && item.deduct_vat ? 'Tách phần được khấu trừ' : 'Giữ nguyên số tiền'}</p>
          {item.budget_purpose && <p className="break-words">Mục đích · {item.budget_purpose}</p>}
          {item.note && <p className="break-words">Ghi chú · {item.note}</p>}
        </div>
        {lines(item).map(l => <div key={l.channel}>
          <div className="flex flex-wrap justify-between gap-1"><b>{scopeLabel(l.channel)}</b><span>{fmtVnd(day ? l.daily[day] : Object.keys(l.daily).length ? l.amount : null)}</span></div>
          {!day && l.base != null && <small>{item.driver === 'order' ? `${fmtNum(l.base)} đơn` : `GMV tính phí ${fmtVnd(l.base)}`}</small>}
          {l.reason && <p className="text-xs text-orange-800">{l.reason}</p>}
        </div>)}
        {!!byDay.length && <Table stack paginate pageParam="expDay" unit="dòng" head={[{label:'Ngày'}, {label:'Kênh'}, {label:'Đã phân bổ',right:true}]}>
          {byDay.map(d => <tr key={d.date + d.channel}><Td label="Ngày">{fmtDate(d.date)}</Td><Td label="Kênh">{scopeLabel(d.channel)}</Td><Td label="Đã phân bổ" right>{fmtVnd(d.value)}</Td></tr>)}
        </Table>}
      </>}
    </div>
  </Drawer>
}
