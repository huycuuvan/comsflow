import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { put } from '../../lib/api'
import { Button, Card, ErrorBox, Field, Modal, Notice, Segmented, toastResult } from '../ui'
import { decimal, displayValue, formulas, groups, validPercent, type AllSettings, type Formula, type Values } from './FinanceSettings'

export default function FormulaSettings({ data }: { data: AllSettings }) {
  const [channel, setChannel] = useState<Formula>('tiktok')
  return <div className="space-y-4">
    <Segmented<Formula> label="Nhóm công thức" options={[['tiktok', 'TikTok Shop'], ['shopee', 'Shopee'], ['shared', 'Chi phí chung']]}
      value={channel} onChange={setChannel} />
    {(Object.keys(formulas) as Formula[]).map(id => <div key={id} hidden={channel !== id}>
      <Group id={id} values={data[id]} />
    </div>)}
  </div>
}

function Group({ id, values }: { id: Formula; values: Values }) {
  const qc = useQueryClient()
  const fields = formulas[id]
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [base, setBase] = useState<Values | null>(null)
  const [review, setReview] = useState(false)
  const original = base ?? values
  const value = (k: string) => draft[k] ?? String(original[k])
  const errors: Record<string, string> = {}
  const patch: Values = {}
  for (const field of fields) {
    const k = field.key
    const raw = value(k).trim()
    if (field.type === 'number') {
      if (field.unit === '%' && !validPercent(raw)) errors[k] = 'Nhập tỷ lệ từ 0 đến 100%.'
      if (field.unit === '₫' && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)))) errors[k] = 'Nhập số tiền nguyên, không âm.'
    }
    const v = field.type === 'number' ? Number(raw.replace(',', '.')) : raw
    if (original[k] !== v) patch[k] = v
  }
  const changed = fields.filter(f => f.key in patch)
  const stale = changed.some(f => original[f.key] !== values[f.key])
  const valid = !Object.keys(errors).length && !stale
  function reset() {
    setBase(null)
    setDraft({})
    setReview(false)
  }
  const save = useMutation({
    mutationFn: () => put<Values>('/settings/' + id, { ...patch, _expected: original }),
    onSuccess: next => {
      qc.setQueryData<AllSettings>(['settings'], old => ({ ...old, [id]: next }))
      reset()
      toastResult('Đã lưu thiết lập ' + groups[id] + '.')
      for (const k of ['settings', 'overview', 'pnl', 'shopee', 'tiktok', 'alerts', 'reports', 'costs', 'expenses', 'planning', 'finance', 'goals']) {
        void qc.invalidateQueries({ queryKey: [k] })
      }
    },
    onError: () => { void qc.invalidateQueries({ queryKey: ['settings'] }) },
  })
  const share = Number(value('tiktokExpenseShare').replace(',', '.'))
  return <Card title={groups[id]} description="Thay đổi chỉ áp dụng khi tính lại báo cáo. Các bản đã lưu được giữ nguyên.">
    <div className="space-y-5">
      {id === 'shared' && !errors.tiktokExpenseShare && <div className="rounded-xl bg-ink-50 p-4">
        <div className="flex flex-wrap justify-between gap-2 text-sm font-semibold">
          <span className="text-teal-800">TikTok {decimal(share)}%</span><span className="text-orange-700">Shopee {decimal(100 - share)}%</span>
        </div>
        <div className="my-3 h-3 overflow-hidden rounded-full bg-orange-400"><div className="h-full bg-teal-700" style={{ width: share + '%' }} /></div>
        <p className="text-xs text-ink-500">Dành cho khoản chi chung kiểu cũ. Không thay đổi khoản đã chia tỷ lệ riêng hoặc chi phí bán lẻ.</p>
      </div>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {fields.map(f => {
          const k = f.key
          if (k === 'adsTotal' && value('adsSource') !== 'manual' && !(k in patch)) return null
          function change(v: string) {
            setBase(original)
            setDraft({ ...draft, [k]: v })
            save.reset()
          }
          return <div key={k} className={'rounded-xl border p-4 ' + (k in patch ? 'border-orange-200 bg-orange-50/50' : 'border-ink-100')}>
            <Field label={f.label + (f.type === 'number' ? ' (' + f.unit + ')' : '')} error={errors[k]} hint={f.help}>
              {f.type === 'select' ? <select value={value(k)} onChange={e => change(e.target.value)}>
                {f.options.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select> : <input value={value(k)} inputMode="decimal" onChange={e => change(e.target.value)} />}
            </Field>
            {k in patch && <p className="mt-2 text-xs font-medium text-orange-800">Đang áp dụng · {displayValue(id, k, original[k])}</p>}
          </div>
        })}
      </div>
      {stale && <Notice tone="warning">Dữ liệu đã thay đổi ở nơi khác. Bấm Bỏ thay đổi để dùng giá trị mới nhất.</Notice>}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-ink-100 pt-4">
        <span className="mr-auto text-xs text-ink-500">{changed.length ? changed.length + ' thay đổi chưa lưu' : 'Đang dùng thiết lập đã lưu'}</span>
        <Button variant="ghost" disabled={!base} onClick={reset}>Bỏ thay đổi</Button>
        <Button disabled={!valid || !changed.length} onClick={() => setReview(true)}>Xem lại thay đổi</Button>
      </div>
    </div>
    <Modal open={review} title={'Xác nhận thiết lập · ' + groups[id]} onClose={() => { if (!save.isPending) setReview(false) }}
      footer={<><Button variant="ghost" disabled={save.isPending} onClick={() => setReview(false)}>Quay lại</Button>
        <Button disabled={!valid} loading={save.isPending} onClick={() => save.mutate()}>Xác nhận lưu</Button></>}>
      <div className="space-y-3 text-sm">
        <ErrorBox error={save.error} />
        {stale && <Notice tone="warning">Có dữ liệu mới. Quay lại để kiểm tra trước khi lưu.</Notice>}
        {changed.map(f => <div key={f.key} className="rounded-xl bg-ink-50 p-3">
          <b>{f.label}</b>
          <p className="mt-1 text-ink-600">{displayValue(id, f.key, original[f.key])} → <b className="text-teal-800">{displayValue(id, f.key, patch[f.key])}</b></p>
        </div>)}
        <Notice>Thiết lập mới áp dụng cho mọi người trong không gian làm việc hiện tại, kể cả khi tính lại kỳ cũ.</Notice>
      </div>
    </Modal>
  </Card>
}
