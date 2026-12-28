import { useState } from 'react'
import { PencilLine, Plus } from 'lucide-react'
import { Button, Card, Empty, Table, Td } from '../ui'
import { CHANNEL_LABEL, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import { costs, forecast, labels, platformKeys, type Context, type Metric } from './PlanningTypes'
import CostPlanner from './CostPlanner'

const rows: Metric[] = ['gmv','refund','net','platform','adTotal','adjustment','remaining','cogs','fixed','variable','tax','profit']

export default function BusinessGoals(ctx: Context) {
  const { plan, data, scope, report } = ctx
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState<Metric[]>([])
  const [percent, setPercent] = useState(false)
  const t = plan?.targets
  const actual = report.actual
  const keys = rows.flatMap((key): Metric[] => !expanded.includes(key) ? [key] : key === 'platform' ? [key, ...platformKeys] : [key, 'ads', 'adsTax'])
  const display = (n: number | null | undefined, gmv?: number | null) =>
    percent ? fmtPct(gmv && n != null ? n / gmv : null, 2) : fmtVnd(n)
  return <>
    <Card title={'Kế hoạch kinh doanh · ' + CHANNEL_LABEL[scope]} description="Mỗi phạm vi có kế hoạch riêng. Chỉ tiêu toàn doanh nghiệp độc lập với chỉ tiêu từng kênh."
      actions={<Button onClick={() => setEditing(true)}>{plan ? <PencilLine size={16} /> : <Plus size={16} />}{plan ? 'Điều chỉnh kế hoạch' : 'Lập kế hoạch'}</Button>}>
      {!t ? <Empty>Nhập GMV, lợi nhuận cần đạt và hạn mức từng khoản chi để xây dựng kế hoạch tháng.</Empty> :
        <div className="grid gap-3 sm:grid-cols-3">
          {[['Lợi nhuận mục tiêu', t.profit], ['Lợi nhuận theo cơ cấu', t.expected], ['Dư địa chi phí', t.expected - t.profit]].map(([title, n]) =>
            <div key={title} className="rounded-xl bg-ink-50 p-4">
              <p className="text-xs text-ink-600">{title}</p>
              <p className={'mt-1 wrap-anywhere text-lg font-bold ' + profitClass(Number(n))}>{fmtVnd(Number(n))}</p>
            </div>)}
        </div>}
    </Card>
    {t && <Card title="Kế hoạch và thực tế" description="Chênh lệch = thực tế trừ kế hoạch. Chi phí vượt hạn mức hiển thị đỏ."
      actions={<label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={percent} onChange={(e) => setPercent(e.target.checked)} />Theo % GMV</label>}>
      <Table head={['Khoản mục','Kế hoạch','Thực tế tạm tính','Chênh lệch (₫)','Dự báo cuối kỳ','Tiến độ'].map((label,i) => ({ label, right: i > 0 }))}>
        {keys.map((key) => {
          const target = t[key], value = actual[key]
          const cost = costs.includes(key) || key === 'ads' || key === 'adsTax'
          const delta = value == null ? null : value - target
          const end = forecast(value, data)
          const group = key === 'platform' || key === 'adTotal'
          const sub = !rows.includes(key)
          const title = key === 'profit' ? 'Lợi nhuận điều chỉnh' : labels[key]
          return <tr key={key} className={['profit','remaining','net'].includes(key) ? 'bg-teal-50 font-bold' : ''}>
            <Td>{group ? <button className="font-semibold text-teal-800" aria-expanded={expanded.includes(key)}
              onClick={() => setExpanded(expanded.includes(key) ? expanded.filter((k) => k !== key) : [...expanded, key])}>{expanded.includes(key) ? '− ' : '+ '}{title}</button> :
              <span className={sub ? 'pl-4 text-xs text-ink-500' : ''}>{title}</span>}</Td>
            <Td right>{display(target, t.gmv)}</Td><Td right>{display(value, actual.gmv)}</Td>
            <Td right><span className={delta == null || key === 'adjustment' ? '' : profitClass(cost ? -delta : delta)}>{fmtVnd(delta)}</span></Td>
            <Td right>{display(end, forecast(actual.gmv, data))}</Td>
            <Td right>{value == null || target <= 0 ? cost && value != null && value > target ? 'Vượt mức' : '—' :
              <span className={cost && value > target ? 'text-rose-700' : ''}>{fmtPct(value / target)}</span>}</Td>
          </tr>
        })}
        <tr><Td>Biên lợi nhuận thuần</Td><Td right>{fmtPct(t.net > 0 ? t.profit / t.net : null)}</Td>
          <Td right>{fmtPct(actual.net && actual.net > 0 && actual.profit != null ? actual.profit / actual.net : null)}</Td><Td right>—</Td><Td right>—</Td><Td right>—</Td></tr>
      </Table>
      <p className="mt-3 text-xs leading-relaxed text-ink-500">Dấu — là thiếu nguồn hoặc chưa tính được. Báo cáo kỳ cung cấp tổng phí sàn sau hoàn. Các phí con và điều chỉnh riêng chỉ có số kế hoạch khi chưa có nguồn đối soát tương ứng. Dự báo theo bình quân các ngày đã qua.</p>
    </Card>}
    {editing && <CostPlanner ctx={ctx} close={() => setEditing(false)} />}
  </>
}
