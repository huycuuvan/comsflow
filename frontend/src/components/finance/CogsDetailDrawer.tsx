import { useState } from 'react'
import { CHANNEL_LABEL, fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { cogsGroups, cogsTotals, type CogsSelection } from '../costs-model'
import { Button, Drawer, Notice, Segmented, Table, Td } from '../ui'

type Group = 'variant' | 'date' | 'channel' | 'code'
export default function CogsDetailDrawer({ selection, close, edit }: {
  selection: CogsSelection; close: () => void; edit: (code: string, structure: boolean) => void
}) {
  const codes = cogsGroups(selection.rows, 'code')
  const [code, setCode] = useState(codes.length === 1 ? codes[0].name : '')
  const [by, setBy] = useState<Group>(code ? 'variant' : 'code')
  const rows = code ? selection.rows.filter(r => r.code === code) : selection.rows
  const total = cogsTotals(rows)
  const first = rows.find(r => r.source !== 'saved')
  const structured = first?.source === 'structure'
  const mapped = new Set(rows.filter(r => r.source === 'legacy').map(r => r.key))
  const canEdit = code && code !== 'UNKNOWN' && first && (structured || mapped.size === 1)
  const groups = cogsGroups(rows, by)
  return <Drawer open wide title={code || selection.title} subtitle={code && selection.title !== code ? selection.title : 'Chi tiết giá vốn'}
    onClose={close} footer={canEdit ? <Button onClick={() => edit(structured ? code : first.key, structured)}>
      {structured ? 'Mở cấu trúc' : 'Mở bảng giá'}</Button> : undefined}>
    <div className="prd min-w-0 space-y-4 text-sm">
      {codes.length > 1 && code && <button className="text-teal-700" onClick={() => { setCode(''); setBy('code') }}>← Tất cả mã</button>}
      <section className="rounded-2xl bg-linear-to-br from-[#12383c] to-teal-700 p-5 text-white">
        <p className="text-xs text-teal-50">Giá vốn · {fmtNum(total.qty)} đơn vị</p>
        <strong className="mt-1 block text-2xl">{fmtVnd(total.cost)}</strong>
        <div className="mt-4 flex flex-wrap justify-between gap-3 text-xs">
          <span>Doanh thu thuần <b className="block text-sm">{fmtVnd(total.net)}</b></span>
          <span>Lãi gộp <b className="block text-sm">{fmtVnd(total.gross)}</b></span>
          <span>Biên lãi <b className="block text-sm">{fmtPct(total.margin)}</b></span>
        </div>
      </section>
      {total.pending.length > 0 && <Notice tone="warning">{[...new Set(total.pending.map(r => r.reason))].join(' · ')}</Notice>}
      <Segmented<Group> label="Nhóm chi tiết" value={by} onChange={setBy}
        options={code ? [['variant', 'Phân loại'], ['channel', 'Kênh'], ['date', 'Ngày']] : [['code', 'Mã'], ['channel', 'Kênh'], ['date', 'Ngày']]} />
      <Table paginate pageParam="detail" unit="dòng" head={['Nhóm', 'SL', 'Doanh thu', 'Giá vốn', 'Lãi gộp'].map((label, i) => ({ label, right: i > 0 }))}>
        {groups.map(g => <tr key={g.name}>
          <Td>{by === 'code' ? <button className="font-semibold text-teal-700" onClick={() => { setCode(g.name); setBy('variant') }}>{g.name} ↗</button> :
            by === 'date' ? fmtDate(g.name) : by === 'channel' ? CHANNEL_LABEL[g.name] : g.name}
            {by === 'variant' && <div className="text-xs text-ink-500">{[...new Set(g.rows.map(r =>
              r.source === 'saved' ? 'Giá đã lưu' : (r.source === 'structure' ? 'Cấu trúc' : 'Giá đơn') + ' · ' + r.key))].join(', ')}</div>}
          </Td>
          <Td right>{fmtNum(g.qty)}</Td><Td right>{fmtVnd(g.net)}</Td><Td right>{fmtVnd(g.cost)}</Td><Td right>{fmtVnd(g.gross)}</Td>
        </tr>)}
      </Table>
      <p className="text-xs text-ink-500">Giá vốn sau điều chỉnh hoàn hàng. Lãi gộp chưa trừ phí sàn, quảng cáo và chi phí vận hành.</p>
    </div>
  </Drawer>
}
