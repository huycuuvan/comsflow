import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { put } from '../../lib/api'
import { CHANNEL_LABEL, fmtDate } from '../../lib/format'
import { Badge, Button, ErrorBox, Modal, Notice, toastResult } from '../ui'
import { decimal, displayValue, keys, metrics, severityLabels, validPercent, type Checks, type Metric, type Rule } from './FinanceSettings'

type Draft = Omit<Rule, 'threshold'> & { threshold: string }
const help: Record<Metric, string> = {
  ads: 'Chi quảng cáo gồm VAT chia doanh thu thuần.',
  cogs: 'Giá vốn sau điều chỉnh hàng hoàn chia doanh thu thuần.',
  fees: 'Phí sàn chưa gồm ADS chia doanh thu thuần. TikTok dùng chênh lệch giữa doanh thu và quyết toán sau hoàn.',
  ops: 'Chi phí đã phân bổ cộng phí vận hành trực tiếp của kênh, chia doanh thu thuần.',
  margin: 'Lợi nhuận sau phân bổ chia doanh thu thuần. Cảnh báo khi thấp hơn ngưỡng.',
  refund: 'Giá trị đã hoàn chia tiền hàng trước hoàn. Không dùng tỷ lệ hoàn dự phòng.',
}

function triggers(r: Checks['results'][number], rule: Rule) {
  return rule.enabled && rule.channels.includes(r.channel) && r.value != null &&
    (r.metric === 'margin' ? r.value < rule.threshold : r.value > rule.threshold)
}

export default function AlertSettings({ data, from, to }: { data?: Checks; from: string; to: string }) {
  const qc = useQueryClient()
  const [edits, setEdits] = useState<Partial<Record<Metric, Draft>>>({})
  const [base, setBase] = useState<Checks['rules'] | null>(null)
  const [review, setReview] = useState(false)
  const original = base ?? data?.rules
  const changed: Partial<Record<Metric, Rule>> = {}
  const problems: Partial<Record<Metric, string>> = {}
  for (const key of keys) {
    const draft = edits[key]
    if (!draft || !original) continue
    if (!validPercent(draft.threshold)) problems[key] = 'Nhập ngưỡng từ 0 đến 100%.'
    if (!draft.channels.length) problems[key] = 'Chọn ít nhất một kênh áp dụng.'
    const next = { ...draft, threshold: Number(draft.threshold.replace(',', '.')) }
    if (next.enabled !== original[key].enabled || next.severity !== original[key].severity ||
      next.threshold !== original[key].threshold || next.channels.join() !== original[key].channels.join()) changed[key] = next
  }
  const dirty = keys.filter(k => changed[k])
  function reset() {
    setEdits({})
    setBase(null)
    setReview(false)
  }
  const save = useMutation({
    mutationFn: () => put<Checks['rules']>('/settings/finance/alerts', { rules: changed, expected: original }),
    onSuccess: async () => {
      qc.removeQueries({ queryKey: ['alerts'], type: 'inactive' })
      await Promise.all(['alerts', 'settings'].map(key => qc.invalidateQueries({ queryKey: [key] })))
      reset()
      toastResult('Đã lưu ngưỡng cảnh báo tài chính.')
    },
    onError: () => { void qc.invalidateQueries({ queryKey: ['alerts'] }) },
  })
  // Keep the draft mounted while another reporting period loads.
  if (!data || !original) return null
  const stale = dirty.some(k => JSON.stringify(original[k]) !== JSON.stringify(data.rules[k]))
  const invalid = Object.keys(problems).length > 0 || stale
  const current = data.results.filter(r => r.triggered).length
  const preview = data.results.filter(r => triggers(r, changed[r.metric] ?? data.rules[r.metric])).length
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 className="font-bold">Thử ngưỡng trên dữ liệu trong kỳ</h2>
        <p className="text-xs leading-5 text-ink-500">{fmtDate(from)} – {fmtDate(to)} · Thay đổi bên dưới chỉ áp dụng khi lưu. Dấu gạch ngang cho biết chưa đủ dữ liệu.</p>
      </div>
      <Link to="/finance/alerts" className="text-sm font-semibold text-brand-700">Xem cảnh báo đang áp dụng ↗</Link>
    </div>
    <div className="grid items-start gap-4 xl:grid-cols-2">
      {keys.map(k => {
        const rule = edits[k] ?? { ...data.rules[k], threshold: String(data.rules[k].threshold) }
        const results = data.results.filter(r => r.metric === k)
        const update = (patch: Partial<Draft>) => {
          setBase(original)
          setEdits({ ...edits, [k]: { ...rule, ...patch } })
          save.reset()
        }
        return <section key={k} className={'min-w-0 rounded-2xl border bg-white p-4 shadow-sm sm:p-5 ' + (changed[k] ? 'border-orange-300' : 'border-ink-100')}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold">{metrics[k]}</h3>
              <p className="mt-1 min-h-9 text-xs leading-5 text-ink-500">{help[k]}</p>
            </div>
            <button type="button" role="switch" aria-label={metrics[k]} aria-checked={rule.enabled} onClick={() => update({ enabled: !rule.enabled })}
              className={'flex min-h-10 shrink-0 items-center gap-1 text-xs font-semibold ' + (rule.enabled ? 'text-teal-800' : 'text-ink-500')}>
              <span className={'inline-block h-6 w-11 rounded-full p-1 ' + (rule.enabled ? 'bg-teal-700' : 'bg-ink-300')}>
                <span className={'block size-4 rounded-full bg-white shadow-sm transition-transform ' + (rule.enabled ? 'translate-x-5' : '')} />
              </span>{rule.enabled ? 'Bật' : 'Tắt'}
            </button>
          </div>
          <div className="my-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] gap-3 text-sm">
            <label className="min-w-0"><span className="mb-1 block text-xs font-medium text-ink-600">{k === 'margin' ? 'Thấp hơn' : 'Vượt'} (%)</span>
              <input inputMode="decimal" aria-label={'Ngưỡng ' + metrics[k]} value={rule.threshold} onChange={e => update({ threshold: e.target.value })} />
            </label>
            <label className="min-w-0"><span className="mb-1 block text-xs font-medium text-ink-600">Mức độ</span>
              <select aria-label={'Mức độ ' + metrics[k]} value={rule.severity} onChange={e => update({ severity: e.target.value as Rule['severity'] })}>
                {Object.entries(severityLabels).map(([v, name]) => <option key={v} value={v}>{name}</option>)}
              </select>
            </label>
          </div>
          {problems[k] && <p role="alert" className="text-xs text-rose-700">{problems[k]}</p>}
          <div className="mt-3 space-y-1">
            {results.map(r => {
              const selected = rule.channels.includes(r.channel)
              const active = selected && rule.enabled && !problems[k]
              const hit = active && triggers(r, changed[k] ?? data.rules[k])
              return <div key={r.channel} className="rounded-lg bg-ink-50 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="mr-auto flex cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" aria-label={metrics[k] + ' · ' + CHANNEL_LABEL[r.channel]} checked={selected}
                      onChange={() => update({ channels: results.map(c => c.channel).filter(c => c === r.channel ? !selected : rule.channels.includes(c)) })} />
                    {CHANNEL_LABEL[r.channel]}
                  </label>
                  <strong>{r.value == null ? '—' : decimal(r.value) + '%'}</strong>
                  {!active ? <span className="text-ink-500">Chưa áp dụng</span> : hit ?
                    <Badge tone={rule.severity === 'danger' ? 'red' : rule.severity === 'info' ? 'blue' : 'amber'}>{severityLabels[rule.severity]}</Badge> :
                    r.value != null && <span className="text-teal-700">Trong ngưỡng</span>}
                </div>
                {active && r.reason && <div className="mt-1 pl-5 text-ink-500">{r.reason}</div>}
              </div>
            })}
          </div>
        </section>
      })}
    </div>
    {stale && <Notice tone="warning">Ngưỡng đã được sửa ở nơi khác. Bấm Bỏ thay đổi để xem bản mới.</Notice>}
    <div className="sticky bottom-2 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-ink-100 bg-white p-3 shadow-md">
      <div className="mr-auto text-xs text-ink-600" aria-live="polite">
        {dirty.length ? <>{dirty.length} quy tắc chưa lưu
          {!invalid && <strong className="ml-2 text-teal-800">Cảnh báo trong kỳ · {current} → {preview}</strong>}
        </> : 'Cảnh báo dữ liệu và ngân sách vẫn hoạt động độc lập.'}
      </div>
      <Button variant="ghost" disabled={!base} onClick={reset}>Bỏ thay đổi</Button>
      <Button disabled={invalid || !dirty.length} onClick={() => setReview(true)}>Xem lại ngưỡng</Button>
    </div>
    <Modal open={review} title="Xác nhận ngưỡng cảnh báo" onClose={() => { if (!save.isPending) setReview(false) }}
      footer={<><Button variant="ghost" disabled={save.isPending} onClick={() => setReview(false)}>Quay lại</Button>
        <Button disabled={invalid} loading={save.isPending} onClick={() => save.mutate()}>Lưu cảnh báo</Button></>}>
      <ErrorBox error={save.error} />
      <Notice>Ngưỡng mới áp dụng cho mọi kỳ trong không gian làm việc này. Kỳ đang xem có {current} cảnh báo theo ngưỡng, dự kiến sau khi lưu là {preview}.</Notice>
      {dirty.map(k => <div key={k} className="space-y-1 border-b border-ink-100 py-3 text-sm">
        <b>{metrics[k]}</b><p className="text-ink-500">{displayValue('finance_alerts', k, original[k])}</p>
        <p className="font-semibold text-teal-800">→ {displayValue('finance_alerts', k, changed[k])}</p>
      </div>)}
    </Modal>
  </div>
}
