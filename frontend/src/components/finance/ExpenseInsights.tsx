import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, BookOpenCheck, CircleAlert } from 'lucide-react'
import { fmtDate, fmtPct, fmtVnd } from '../../lib/format'
import { Button, Card, Empty, Notice } from '../ui'
import { expenseAlerts, kindLabel, scopeLabel, type ExpenseActions, type ExpensePanel } from '../expenses-model'

export default function ExpenseInsights({ data, rows, scope, inspect, compact, openControl, actions }: ExpensePanel & {
  compact?: boolean; openControl?: () => void; actions?: ExpenseActions
}) {
  const groups = data.budget?.groups.filter(g => g.scope === scope) ?? []
  const alerts = expenseAlerts(rows)
  const [active, set] = useState<number | null>(null)
  const choice = active != null ? alerts[active] : alerts.find(a => a.rows.length) ?? alerts[0]
  const exceeded = groups.filter(g => g.spent != null && g.spent > g.budget)
  const label = scopeLabel(scope)
  const through = data.budget?.through
  return <>
    {!compact && <>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {alerts.map((a, i) => <button key={a.name} aria-pressed={a === choice} onClick={() => set(i)}
          className={`rounded-xl border p-4 text-left shadow-sm ${a === choice ? 'border-teal-700 bg-teal-900 text-white' : 'border-ink-100 bg-white hover:border-teal-400'}`}>
          <span className="text-xs font-semibold">{a.name}</span><strong className="my-1 block text-2xl">{a.rows.length}</strong>
          <span className="text-xs opacity-85">{a.note}</span>
        </button>)}
      </div>
      <Card title={choice.name} description="Chọn tên để xem chi tiết. Các cảnh báo chỉ dùng để rà soát, không tự điều chỉnh báo cáo.">
        {!choice.rows.length ? <Empty>Không có khoản chi nào trong nhóm này.</Empty> :
          <div className="max-h-96 divide-y divide-ink-100 overflow-auto">
            {choice.rows.map(e => <div className="flex flex-wrap items-center justify-between gap-2 py-3" key={e.id}>
              <button className="min-w-0 flex-1 basis-52 text-left text-sm" onClick={() => inspect({ title: e.name, rows: [e] })}>
                <b className="break-words text-teal-800">{e.name} ↗</b>
                <p className="mt-1 text-xs text-ink-600">{kindLabel(e.kind)} · {e.status === 'draft' ? 'Nháp' : fmtVnd(e.amountInView)}
                  {choice === alerts[3] && ` · Kỳ trước ${fmtVnd(e.priorInView)}`}</p>
                {e.lines.filter(l => l.reason).map(l => <span className="block text-xs text-orange-800" key={l.channel}>{scopeLabel(l.channel)} · {l.reason}</span>)}
              </button>
              {actions && <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="secondary" onClick={() => actions.edit(e)}>Sửa</Button>
                <Button size="sm" variant={e.status === 'draft' ? 'primary' : 'ghost'} disabled={actions.busy}
                  onClick={() => actions.toggle(e)}>{e.status === 'draft' ? 'Duyệt' : 'Bỏ duyệt'}</Button>
              </div>}
            </div>)}
          </div>}
      </Card>
    </>}
    {!!exceeded.length && <Notice tone="warning"><b>{exceeded.length} hạn mức vượt ngân sách tháng</b>
      {exceeded.map((g,i) => <p key={i}>{g.name} · Vượt {fmtVnd((g.spent ?? 0) - g.budget)}</p>)}</Notice>}
    <Card title="Tiến độ ngân sách" description={`${label} · ${through ? 'Từ đầu tháng đến ' + fmtDate(through) : 'Theo tháng'}`}
      actions={compact ? <Button size="sm" variant="secondary" onClick={openControl}>Kiểm soát <ArrowUpRight size={15} /></Button> :
        <Link className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700" to="/finance/cashbook"><BookOpenCheck size={16} />Kế hoạch & mục tiêu</Link>}>
      {!groups.length ? <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink-50 p-4 text-sm">
        <span>{data.series[0].date.slice(0,7) !== data.series[data.series.length-1].date.slice(0,7) ?
          'Chọn kỳ trong cùng một tháng để xem ngân sách.' : 'Chưa có hạn mức cho kênh và tháng này.'}</span>
        <Link className="font-semibold text-teal-800 underline" to="/finance/cashbook">Mở kế hoạch tháng</Link>
      </div> :
        <div className="space-y-4">
          {groups.map((g,i) => {
            const over = g.spent != null && g.spent > g.budget
            const ratio = g.spent != null && g.budget > 0 ? g.spent / g.budget : null
            return <div className="space-y-2" key={i}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <b className="min-w-0 break-words">{g.type === 'category' ? 'Nhóm · ' : ''}{g.name}</b>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span>{fmtVnd(g.spent)} / {fmtVnd(g.budget)}</span>
                  <b className={over ? 'text-rose-700' : 'text-teal-700'}>{over ? 'Vượt ' + fmtVnd((g.spent ?? 0) - g.budget) : fmtPct(ratio)}</b>
                </div>
              </div>
              <div className="h-2 rounded-full bg-ink-50"><div className={`h-full rounded-full ${over ? 'bg-rose-500' : (ratio ?? 0) >= .85 ? 'bg-orange-400' : 'bg-teal-600'}`}
                style={{ width: `${Math.min(100, (ratio ?? (over ? 1 : 0))*100)}%` }} /></div>
              {g.direct > 0 && <p className="text-xs text-ink-500">Gồm {fmtVnd(g.direct)} chi trực tiếp đã nằm trong lãi lỗ kênh. Không nhập khoản này lần nữa.</p>}
              {g.partial && <p className="text-xs text-orange-700">Số tạm tính do còn khoản chưa đủ dữ liệu.</p>}
            </div>
          })}
          <p className="flex gap-2 text-xs text-ink-500"><CircleAlert size={15} className="shrink-0" />Hạn mức nhóm được theo dõi riêng. Ngân sách còn lại dùng kế hoạch định phí và biến phí, không cộng thêm hạn mức nhóm.</p>
        </div>}
    </Card>
  </>
}
