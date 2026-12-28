import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, CheckCircle2, History, Plus, UserRound } from 'lucide-react'
import { Badge, Button, Card, Empty, ErrorBox, Field, Modal } from '../ui'
import { put } from '../../lib/api'
import { CHANNEL_LABEL, fmtDate, fmtNum, fmtPct, fmtStamp, monthEnd } from '../../lib/format'
import { actionState, labels, linkKeys, type Action, type Activity, type Context } from './PlanningTypes'

const templates = [
  ['Booking KOC', 'KOC', 10], ['Tổ chức livestream', 'phiên', 20], ['Ra sản phẩm mới', 'mẫu', 5],
] as const
type Form = Activity & { item?: string }

export default function ActionGoals({ month, scope, data, url, plan, open }: Context) {
  const [form, setForm] = useState<Form | null>(null)
  const [history, setHistory] = useState<Action | null>(null)
  const [view, setView] = useState('current')
  const [search, setSearch] = useState('')
  const client = useQueryClient()
  const save = useMutation({
    mutationFn: (body: Form) => put(url + '/actions', body),
    meta: { success: 'Đã lưu hành động.' },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['planning', month, scope] })
      setForm(null)
    },
  })
  const add = (title = '', unit = '', target = 1) => {
    save.reset()
    setForm({ title, unit, target, done: 0, owner: '', start: month + '-01', due: monthEnd(month + '-01'),
      link: 'none', archived: false, version: 0, note: '' })
  }
  const edit = (a: Action) => {
    save.reset()
    const { history: _history, ...values } = a
    setForm({ ...values, note: '' })
  }
  const actions = data.actions.filter((a) => !a.archived)
  const shown = data.actions.filter((a) => {
    if (a.archived !== (view === 'archived')) return false
    if (view === 'open' && a.done >= a.target) return false
    if (view === 'complete' && a.done < a.target) return false
    return (a.title + ' ' + a.owner).toLowerCase().includes(search.trim().toLowerCase())
  }).sort((a,b) => a.due.localeCompare(b.due))
  const done = actions.filter((a) => a.done >= a.target).length
  return <>
    <section className="rounded-2xl border border-teal-100 bg-linear-to-r from-teal-50 to-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-bold text-teal-950"><CheckCircle2 size={20} />{done}/{actions.length} hành động hoàn thành</h2>
          <p className="mt-1 text-xs text-ink-600">{CHANNEL_LABEL[scope]} · Từng việc có đơn vị riêng, không cộng vào số tiền kế hoạch.</p>
        </div>
        <Button onClick={() => add()}><Plus size={16} />Thêm hành động</Button>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        <b>Tạo nhanh</b>
        {templates.map(([title, unit, target]) => <button key={title} onClick={() => add(title,unit,target)}
          className="rounded-full border border-teal-100 bg-white px-3 py-2 text-teal-900 hover:border-teal-600">+ {title} · {target} {unit}</button>)}
      </div>
    </section>
    <div className="flex flex-wrap gap-2">
      <input type="search" className="sm:max-w-xs" aria-label="Tìm hành động" placeholder="Tìm công việc, người phụ trách..." value={search} onChange={(e) => setSearch(e.target.value)} />
      <select aria-label="Trạng thái công việc" className="sm:w-auto!" value={view} onChange={(e) => setView(e.target.value)}>
        <option value="current">Tất cả công việc</option><option value="open">Chưa hoàn thành</option>
        <option value="complete">Đã hoàn thành</option><option value="archived">Lưu trữ</option>
      </select>
    </div>
    {!shown.length && <Card><Empty>{actions.length || view !== 'current' || search ? 'Không có hành động phù hợp.' : 'Chọn mẫu tạo nhanh hoặc thêm một hành động cho tháng này.'}</Empty></Card>}
    <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
      {shown.map((a) => {
        const state = actionState(a, data.today)
        const late = state === 'Quá hạn' || state === 'Chậm tiến độ'
        return <Card key={a.item} title={<span className="wrap-anywhere">{a.title}</span>} actions={<Badge tone={late ? 'amber' : a.done >= a.target ? 'green' : 'blue'}>{state}</Badge>}>
          <div className="flex flex-wrap justify-between gap-2 text-xs text-ink-600">
            <span className="flex min-w-0 items-center gap-1 wrap-anywhere"><UserRound size={15} />{a.owner}</span>
            <span className="flex items-center gap-1"><CalendarClock size={15} />{fmtDate(a.start)} – {fmtDate(a.due)}</span>
          </div>
          <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
            <p className="wrap-anywhere"><b className="text-2xl">{fmtNum(a.done)}</b> / {fmtNum(a.target)} {a.unit}</p>
            <b className="text-sm text-teal-800">{fmtPct(a.done / a.target)}</b>
          </div>
          <div className="my-3 h-2 overflow-hidden rounded-full bg-ink-100"><div className={'h-full rounded-full ' + (late ? 'bg-orange-400' : 'bg-teal-600')} style={{ width: Math.min(100, a.done / a.target * 100) + '%' }} /></div>
          {a.link !== 'none' && <button className="mb-2 text-left text-xs font-semibold text-brand-700" onClick={() => open('business')}>{labels[a.link]} {plan ? '→' : '· Chưa lập kế hoạch →'}</button>}
          {a.note && <p className="mb-2 wrap-anywhere text-sm text-ink-600">{a.note}</p>}
          <div className="flex flex-wrap gap-2 border-t border-ink-100 pt-3">
            <Button variant="secondary" size="sm" onClick={() => edit(a)}>{a.archived ? 'Xem và khôi phục' : 'Cập nhật tiến độ'}</Button>
            <Button variant="ghost" size="sm" onClick={() => setHistory(a)}><History size={15} />Lịch sử ({a.version})</Button>
          </div>
        </Card>
      })}
    </div>
    {history && <Modal open title={'Lịch sử · ' + history.title} onClose={() => setHistory(null)}
      footer={<Button variant="secondary" onClick={() => setHistory(null)}>Đóng</Button>}>
      <ol className="space-y-3">
        {history.history.map((h) => <li key={h.version} className="rounded-xl border border-ink-100 p-4 wrap-anywhere">
          <div className="flex flex-wrap justify-between gap-2 text-xs text-ink-600">
            <span>Lần {h.version} · {fmtStamp(h.at)}</span><span>{h.owner}</span>
          </div>
          <p className="my-2 font-semibold">{h.title} · {fmtNum(h.done)} / {fmtNum(h.target)} {h.unit}</p>
          <p className="text-xs text-ink-500">{fmtDate(h.start)} – {fmtDate(h.due)}{h.archived ? ' · Lưu trữ' : ''}</p>
          {h.note && <p className="mt-2 text-sm">{h.note}</p>}
        </li>)}
      </ol>
    </Modal>}
    {form && <Modal open onClose={() => setForm(null)} title={form.item ? 'Cập nhật hành động' : 'Thêm hành động'} footer={<>
      <Button variant="ghost" onClick={() => setForm(null)}>Hủy</Button>
      <Button form="activity-form" type="submit" loading={save.isPending}>{form.archived ? 'Lưu vào kho' : 'Lưu hành động'}</Button>
    </>}>
      <form id="activity-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!save.isPending) save.mutate(form) }}>
        <Field label="Tên hành động"><input required maxLength={140} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Người phụ trách"><input required maxLength={100} value={form.owner} onChange={(e) => setForm({ ...form, owner: e.target.value })} /></Field>
          <Field label="Đơn vị"><input required maxLength={30} placeholder="KOC, phiên, mẫu..." value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} /></Field>
          <Field label="Mục tiêu"><input required type="number" min={1} max={1e9} value={form.target || ''} onChange={(e) => setForm({ ...form, target: Number(e.target.value) })} /></Field>
          <Field label="Đã làm (lũy kế)"><input type="number" min={0} max={1e9} placeholder="0" value={form.done || ''} onChange={(e) => setForm({ ...form, done: Number(e.target.value) })} /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Bắt đầu"><input required type="date" min={month + '-01'} max={form.due} value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></Field>
          <Field label="Hạn hoàn thành"><input required type="date" min={form.start} max={monthEnd(month + '-01')} value={form.due} onChange={(e) => setForm({ ...form, due: e.target.value })} /></Field>
        </div>
        <Field label="Chỉ tiêu kinh doanh liên quan"><select value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value as Activity['link'] })}>
          <option value="none">Không liên kết</option>{linkKeys.map((key) => <option key={key} value={key}>{labels[key]}</option>)}
        </select></Field>
        <Field label="Ghi chú lần cập nhật"><textarea maxLength={500} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></Field>
        {form.item && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.archived} onChange={(e) => setForm({ ...form, archived: e.target.checked })} />Lưu trữ công việc, giữ lịch sử</label>}
        <ErrorBox error={save.error} />
      </form>
    </Modal>}
  </>
}
