import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Button, ErrorBox, Modal } from '../ui'
import { CHANNEL_LABEL, fmtNum, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import { put } from '../../lib/api'
import { emptyDraft, estimate, labels, platformKeys, type Context, type Draft, type InputKey } from './PlanningTypes'

export default function CostPlanner({ ctx, close }: { ctx: Context; close: () => void }) {
  const { plan, url, month, scope } = ctx
  const [draft, setDraft] = useState<Draft>(() => plan ? { gmv: plan.gmv, version: plan.version, values: plan.values, rates: plan.rates } : emptyDraft())
  const calc = estimate(draft)
  const diff = calc.expected - calc.profit
  const client = useQueryClient()
  const save = useMutation({
    meta: { success: 'Đã lưu kế hoạch kinh doanh.' },
    mutationFn: () => put(url + '/budget', draft),
    onSuccess: async () => {
      await Promise.all([client.invalidateQueries({ queryKey: ['planning', month] }), client.invalidateQueries({ queryKey: ['cashbook', 'goals'] })])
      close()
    },
  })
  const invalid = draft.gmv <= 0 || !calc.profit || calc.profit > draft.gmv || calc.net < 0
  const input = (key: InputKey) => {
    const percent = draft.rates.includes(key)
    const label = labels[key]
    const update = (value: number) => setDraft({ ...draft, values: { ...draft.values, [key]: value } })
    const toggle = () => {
      const next = percent ? calc.amount(key) : Math.round(10000 * draft.values[key] / draft.gmv)
      setDraft({ ...draft, values: { ...draft.values, [key]: next },
        rates: percent ? draft.rates.filter((k) => k !== key) : [...draft.rates, key] })
    }
    const max = percent ? 100 : 1e12
    return <div key={key} className="grid min-w-0 items-center gap-1 py-2 sm:grid-cols-[1fr_200px_140px] sm:gap-3">
      <label htmlFor={'plan-' + key} className="text-sm font-medium">{label}</label>
      <div className="flex min-w-0 items-center gap-1">
        <input key={String(percent)} id={'plan-' + key} type="number" inputMode={percent ? 'decimal' : 'numeric'} className="min-w-0 text-right tabular-nums"
          min={key === 'adjustment' ? -max : 0} max={max} step={percent ? 0.01 : 1} placeholder="0"
          defaultValue={draft.values[key] ? draft.values[key] / (percent ? 100 : 1) : ''}
          onChange={(e) => update(Math.round(Number(e.target.value) * (percent ? 100 : 1)))} />
        <button type="button" aria-label={'Đổi đơn vị ' + label} disabled={!draft.gmv && !percent} onClick={toggle}
          className="min-h-10 w-12 shrink-0 rounded-lg border border-ink-200 bg-ink-50 font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50">{percent ? '%' : '₫'}</button>
      </div>
      <span className="text-right text-xs tabular-nums text-ink-500">{percent ? fmtVnd(calc.amount(key)) : fmtPct(draft.gmv ? calc.amount(key) / draft.gmv : null, 2)}</span>
    </div>
  }
  const subtotal = (label: string, amount: number) => <p className="my-2 flex flex-wrap justify-between gap-2 rounded-lg bg-teal-50 px-3 py-2 text-sm font-semibold text-teal-900">{label}<span>{fmtVnd(amount)}</span></p>
  return <Modal open wide title={`Kế hoạch ${month.slice(5)}/${month.slice(0,4)} · ${CHANNEL_LABEL[scope]}`} onClose={close} footer={<>
    <Button variant="ghost" disabled={save.isPending} onClick={close}>Hủy</Button>
    <Button form="cost-plan" type="submit" disabled={invalid} loading={save.isPending}>Lưu kế hoạch</Button>
  </>}>
    <form id="cost-plan" onSubmit={(e) => { e.preventDefault(); if (!invalid && !save.isPending) save.mutate() }}>
      <div className="sticky top-0 z-10 mb-4 rounded-xl bg-linear-to-br from-[#123236] to-[#116657] p-4 text-white shadow-sm">
        <p className="text-xs text-teal-100">Lợi nhuận theo cơ cấu · Biên trên doanh thu thuần {fmtPct(calc.net > 0 ? calc.expected / calc.net : null)}</p>
        <p className="my-1 text-xl font-bold">{fmtVnd(calc.expected)}</p>
        <p className="text-xs">{invalid ? 'Nhập GMV và lợi nhuận mục tiêu dương. Hoàn và lợi nhuận không vượt GMV.' :
          diff < 0 ? 'Cần giảm thêm ' + fmtVnd(-diff) + ' chi phí để đạt mục tiêu.' : 'Dư địa so với mục tiêu ' + fmtVnd(diff)}</p>
        <ErrorBox error={save.error} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-sm font-semibold" htmlFor="plan-gmv">GMV mục tiêu (₫)</label>
        <input className="sm:max-w-64 text-right" id="plan-gmv" type="number" inputMode="numeric" min="1" max={1e12} required value={draft.gmv || ''} placeholder="Nhập doanh thu"
          onChange={(e) => setDraft({ ...draft, gmv: Number(e.target.value) })} />
      </div>
      <p className="mt-2 text-xs text-ink-500">GMV {fmtNum(draft.gmv)} ₫ · Bấm ₫ hoặc % để đổi đơn vị. Tỷ lệ tính trên GMV, làm tròn đến 0,01%. Ô chi phí trống tính bằng 0.</p>
      {input('profit')}
      {input('refund')}
      {subtotal('A. Doanh thu thuần', calc.net)}
      <details open className="my-3">
        <summary className="cursor-pointer text-sm font-semibold">B. Phí sàn & ADS · {fmtVnd(calc.platform + calc.adTotal)}</summary>
        {platformKeys.map(input)}
        {subtotal('Tổng phí sàn', calc.platform)}
        {input('ads')}{input('adsTax')}
        {subtotal('ADS gồm thuế', calc.adTotal)}
      </details>
      {input('adjustment')}
      <p className="text-xs text-ink-500">Khoản cộng nhập dương, khoản trừ nhập âm. Bỏ qua giải ngân và thu hồi tiền ứng trước. Phí dịch vụ chỉ tính một lần.</p>
      {subtotal('Còn lại sau sàn & ADS', calc.remaining)}
      {input('cogs')}{input('fixed')}{input('variable')}{input('tax')}
      <p className={'mt-2 text-right font-bold ' + profitClass(calc.expected)}>Lợi nhuận {fmtVnd(calc.expected)}</p>
    </form>
  </Modal>
}
