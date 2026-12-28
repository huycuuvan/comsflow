import { fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { Card, ChannelBadge, Empty, Notice, Table, Td } from '../ui'
import { expenseChannels, kindLabel, scopeLabel, totalRows, type ExpensePanel } from '../expenses-model'

export default function ExpenseAllocation({ data, rows, scope, inspect }: ExpensePanel) {
  const channels = expenseChannels(scope)
  const total = totalRows(rows)
  const pending = rows.filter(e => e.pending)
  const entries = rows.flatMap(item => item.lines.map(line => ({ line, item })))
    .sort((a, b) => b.line.amount - a.line.amount)
  return <>
    <div className={channels.length > 1 ? 'grid gap-3 lg:grid-cols-3' : ''}>
      {channels.map(channel => {
        const split = entries.filter(e => e.line.channel === channel)
        const sum = split.reduce((v, e) => v + e.line.amount, 0)
        const fixed = split.filter(e => e.item.kind === 'fixed').reduce((v, e) => v + e.line.amount, 0)
        const gmv = data.series.reduce((v, d) => v + (d[channel].gmv ?? 0), 0)
        const orders = data.series.reduce((v, d) => v + (d[channel].orders ?? 0), 0)
        return <button className="min-w-0 space-y-3 rounded-xl border border-ink-100 bg-white p-4 text-left shadow-sm hover:border-teal-500" key={channel}
          onClick={() => inspect({ title: scopeLabel(channel), rows: split.map(e => e.item), channel })}>
          <span className="flex items-center justify-between gap-2"><ChannelBadge channel={channel} /><span className="text-xs text-ink-500">{total > 0 && fmtPct(sum/total)} ↗</span></span>
          <strong className="block text-xl">{fmtVnd(sum)}</strong>
          <span className="flex h-2 overflow-hidden rounded-full bg-ink-50">
            {sum > 0 && <><span className="bg-teal-600" style={{ width: `${fixed * 100 / sum}%` }} /><span className="flex-1 bg-orange-400" /></>}
          </span>
          {[['Định phí', fmtVnd(fixed)], ['Biến phí', fmtVnd(sum-fixed)], ['Tỷ lệ trên GMV', fmtPct(gmv > 0 ? sum/gmv : null)],
            ['Chi phí / đơn', fmtVnd(orders > 0 ? sum/orders : null)]].map(([k,v]) => <span className="flex justify-between gap-1 text-xs" key={k}>{k}<b>{v}</b></span>)}
        </button>
      })}
    </div>
    {!!pending.length && <Notice tone="warning"><button className="font-semibold underline" onClick={() => inspect({ title: 'Thiếu dữ liệu phân bổ', rows: pending })}>{pending.length} khoản thiếu dữ liệu</button> · Phần chưa xác định được giữ tại đúng kênh.</Notice>}
    <Card title="Chi tiết phần đã phân bổ" description="Chọn khoản chi để xem từng ngày. Biến phí tính riêng trên dữ liệu của mỗi kênh." padded={false}
      actions={<b className="text-teal-800">{fmtVnd(total)}</b>}>
      {!entries.length ? <Empty>Chưa có khoản được duyệt trong kỳ.</Empty> :
        <Table stack paginate unit="dòng" head={['Khoản chi', 'Kênh', 'Căn cứ', 'Số tiền', 'Tỷ trọng'].map((label, i) => ({ label, right: i >= 3 }))}>
          {entries.map(({ item, line }) => <tr key={item.id + line.channel}>
            <Td label="Khoản chi"><button className="max-w-56 text-left font-semibold break-words whitespace-normal text-teal-800 hover:underline" onClick={() => inspect({ title: item.name, rows: [item], channel: line.channel })}>{item.name}</button>
              <p className="text-xs text-ink-500">{kindLabel(item.kind)}</p></Td>
            <Td label="Kênh"><ChannelBadge channel={line.channel} /></Td>
            <Td label="Căn cứ">{line.share != null ? `${line.share}% giá trị phân bổ` : item.driver === 'order' ? `${fmtNum(line.base)} đơn × ${fmtVnd(item.unit_amount)}` : `${fmtVnd(line.base)} × ${item.rate_percent}%`}
              {line.reason && <p className="text-xs text-orange-800">{line.reason}</p>}</Td>
            <Td label="Số tiền" right>{line.reason && !Object.keys(line.daily).length ? '—' : fmtVnd(line.amount)}</Td>
            <Td label="Tỷ trọng" right>{total && Object.keys(line.daily).length ? fmtPct(line.amount/total) : '—'}</Td>
          </tr>)}
        </Table>}
    </Card>
  </>
}
