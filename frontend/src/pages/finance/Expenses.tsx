import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { useState } from 'react'
import { Button, ErrorBox, Modal, PageHeader, Spinner, toastResult } from '../../components/ui'
import { ExpenseFormModal } from '../../components/expenses-form'
import { statusBody, type Expense, type ExpenseKind, type ExpenseReport } from '../../components/expenses-model'
import ExpenseDashboard from '../../components/finance/ExpenseDashboard'
import { usePeriod } from '../../context/PeriodContext'
import { del, get, put } from '../../lib/api'

export default function ExpensesPage() {
  const { from, to } = usePeriod()
  const qc = useQueryClient()
  const [form, setForm] = useState<{ expense: Expense | null; kind: ExpenseKind } | null>(null)
  const [confirmDel, setConfirmDel] = useState<Expense | null>(null)
  const query = useQuery({
    queryKey: ['expenses', 'analysis', from, to],
    queryFn: () => get<ExpenseReport>('/expenses/analysis', { date_from: from, date_to: to }),
  })
  const refresh = () => {
    for (const k of ['expenses', 'overview', 'pnl', 'alerts', 'reports', 'shopee', 'tiktok', 'planning', 'goals']) {
      void qc.invalidateQueries({ queryKey: [k] })
    }
  }
  const toggle = useMutation({
    mutationFn: (e: Expense) => put<Expense>(`/expenses/${e.id}`, statusBody(e, e.status === 'approved' ? 'draft' : 'approved')),
    onSuccess: (e) => { toastResult(`${e.status === 'approved' ? 'Đã duyệt' : 'Đã bỏ duyệt'} “${e.name}”.`); refresh() },
    onError: refresh,
  })
  const remove = useMutation({
    mutationFn: (e: Expense) => del(`/expenses/${e.id}`),
    onSuccess: (_r, e) => { setConfirmDel(null); toastResult(`Đã xóa “${e.name}”.`); refresh() },
  })

  return <>
    <PageHeader title="Chi phí vận hành" subtitle="Theo dõi chi phí nội bộ và phần phân bổ vào lãi lỗ từng kênh."
      actions={<>
        <Button variant="secondary" onClick={() => setForm({ expense: null, kind: 'variable' })}><Plus size={16} />Thêm biến phí</Button>
        <Button onClick={() => setForm({ expense: null, kind: 'fixed' })}><Plus size={16} />Thêm định phí</Button>
      </>} />
    {query.isLoading && <Spinner />}
    <ErrorBox error={query.error} onRetry={() => query.refetch()} />
    <ErrorBox error={toggle.error} />
    {query.data && <ExpenseDashboard key={from + to} data={query.data} actions={{
      edit: expense => setForm({ expense, kind: expense.kind }), busy: toggle.isPending || query.isFetching,
      toggle: e => { toggle.reset(); toggle.mutate(e) }, remove: e => { remove.reset(); setConfirmDel(e) },
    }} />}
    {form && <ExpenseFormModal expense={form.expense} defaultKind={form.kind} onClose={() => setForm(null)}
      onSaved={e => { setForm(null); toastResult(`Đã lưu “${e.name}” · ${e.status === 'approved' ? 'Đã duyệt' : 'Nháp'}`); refresh() }} />}
    <Modal open={!!confirmDel} title="Xóa khoản chi" onClose={() => setConfirmDel(null)}
      footer={<><Button variant="ghost" onClick={() => setConfirmDel(null)}>Giữ lại</Button><Button variant="danger" loading={remove.isPending} onClick={() => confirmDel && remove.mutate(confirmDel)}>Xóa</Button></>}>
      <div className="space-y-3 text-sm">
        <p>Xóa vĩnh viễn khoản chi <strong>{confirmDel?.name}</strong>?{confirmDel?.status === 'approved' && ' Khoản đã duyệt sẽ bị loại khỏi báo cáo lãi lỗ hiện tại.'} Nếu chỉ muốn tạm ngưng, hãy dùng “Bỏ duyệt”.</p>
        <ErrorBox error={remove.error} />
      </div>
    </Modal>
  </>
}
