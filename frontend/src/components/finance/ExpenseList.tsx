import { CheckCircle2, Pencil, Trash2, Undo2 } from 'lucide-react'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { ActionMenu, Badge, Button, Card, Empty, Table, Td } from '../ui'
import {
  BASIS_LABEL, expenseCategory, kindLabel, netAmount, sharesText, totalRows,
  type ExpenseActions, type ExpenseKind, type ExpensePanel,
} from '../expenses-model'

type Filters = Record<'status' | 'category' | 'search' | 'range', string>

export default function ExpenseList({ rows, kind, filters, keep, actions, inspect }: ExpensePanel & {
  kind: ExpenseKind; actions: ExpenseActions; filters: Filters; keep: (patch: Partial<Filters>) => void
}) {
  const { search, status, category, range } = filters
  const groups = [...new Set(rows.map(expenseCategory))].sort((a,b) => a.localeCompare(b, 'vi'))
  const shown = rows.filter(e => (!status || e.status === status) && (!category || expenseCategory(e) === category)
    && (!range ? e.inPeriod : true)
    && [e.name, e.category, e.note, e.budget_purpose].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const fixed = kind === 'fixed'
  return <Card padded={false} title={`${kindLabel(kind)} · ${shown.length} khoản`}
    description={fixed ? 'Chỉ phần giao với kỳ xem được ghi nhận. Bấm tên khoản để xem chi tiết.' : 'Áp dụng theo nguồn doanh thu hoặc đơn của từng kênh. Bấm tên khoản để xem chi tiết.'}
    actions={<div className="rounded-lg bg-teal-50 px-3 py-2 text-xs text-teal-900">Đã phân bổ trong kỳ <b>{fmtVnd(totalRows(shown))}</b></div>}>
    <div className="flex flex-wrap gap-2 p-4">
      <input className="min-w-0 flex-1 basis-44" type="search" aria-label="Tìm khoản chi" value={search} onChange={e => keep({ search: e.target.value })} placeholder="Tên, nhóm, ghi chú…" />
      <select className="max-w-full sm:!w-auto" value={status} onChange={e => keep({ status: e.target.value })} aria-label="Trạng thái">
        <option value="">Mọi trạng thái</option><option value="draft">Nháp</option><option value="approved">Đã duyệt</option>
      </select>
      <select className="max-w-full sm:!w-auto" value={category} onChange={e => keep({ category: e.target.value })} aria-label="Nhóm chi phí">
        <option value="">Tất cả nhóm</option>{groups.map(g => <option key={g}>{g}</option>)}
      </select>
      {fixed && <select className="max-w-full sm:!w-auto" value={range} onChange={e => keep({ range: e.target.value })} aria-label="Kỳ áp dụng">
        <option value="">Trong kỳ</option><option value="all">Tất cả thời gian</option>
      </select>}
      {(category || search || status || range) && <Button variant="ghost" onClick={() => keep({ category: '', status: '', search: '', range: '' })}>Xóa lọc</Button>}
    </div>
    {!shown.length ? <Empty>Không có khoản chi phù hợp.{fixed && !range ? ' Chọn “Tất cả thời gian” để xem các kỳ khác.' : ''}</Empty> :
      <Table stack paginate resetKey={[search,status,category,range].join('|')} unit="khoản chi"
        head={['Khoản chi', 'Cách tính', 'Kênh áp dụng', 'Trong kỳ', 'Trạng thái', 'Thao tác'].map((label,i) => ({ label, right: i === 3 || i === 5 }))}>
        {shown.map(e => <tr key={e.id}>
          <Td label="Khoản chi">
            <button className="max-w-56 text-left font-semibold break-words whitespace-normal text-teal-800 hover:underline" onClick={() => inspect({ title: e.name, rows: [e] })}>{e.name}</button>
            <div className="text-xs text-ink-500">{expenseCategory(e)}</div>
            {e.duplicate && <Badge tone="amber">Có thể trùng</Badge>}
          </Td>
          <Td label="Cách tính">
            {fixed ? <><b>{fmtVnd(e.amount)}</b>
              {e.vat_included && e.deduct_vat && e.vat_rate > 0 && <p className="text-xs">Sau VAT {fmtVnd(netAmount(e.amount, e.vat_rate, true, true))}</p>}
              <p className="text-xs text-ink-600">{BASIS_LABEL[e.allocation_basis]}</p>
              <p className="text-xs text-ink-500">{fmtDate(e.period_start)}{e.period_end && e.allocation_basis !== 'once' && ' – ' + fmtDate(e.period_end)}</p></> :
              e.driver === 'revenue' ? `${e.rate_percent}% doanh thu` : `${fmtNum(e.unit_amount)} ₫ / đơn`}
          </Td>
          <Td label="Kênh áp dụng" className="text-xs"><div className="max-w-44 whitespace-normal">{sharesText(e)}</div></Td>
          <Td label="Trong kỳ" right>{!e.inPeriod ? 'Ngoài kỳ' : e.status === 'draft' || (e.pending && !e.amountInView) ? '—' : fmtVnd(e.amountInView)}
            {e.pending && <div className="text-xs text-orange-800">Thiếu dữ liệu</div>}</Td>
          <Td label="Trạng thái"><Badge tone={e.status === 'approved' ? 'green' : 'gray'}>{e.status === 'approved' ? 'Đã duyệt' : 'Nháp'}</Badge></Td>
          <Td label="Thao tác" right>
            <ActionMenu label={`Thao tác với ${e.name}`} actions={[
              { label: e.status === 'draft' ? 'Duyệt' : 'Bỏ duyệt', icon: e.status === 'draft' ? CheckCircle2 : Undo2, disabled: actions.busy, onSelect: () => actions.toggle(e) },
              { label: 'Sửa', icon: Pencil, onSelect: () => actions.edit(e) },
              { label: 'Xóa khoản chi', icon: Trash2, danger: true, onSelect: () => actions.remove(e) },
            ]} />
          </Td>
        </tr>)}
      </Table>}
  </Card>
}
