import { useState } from 'react'
import { Link } from 'react-router-dom'
import { fmtNum, fmtPct, fmtVnd, profitClass } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import { colors, keys, names, ratio, type CostProps, type Product } from './CostTypes'

const sorts = { net: 'Doanh thu cao', ads: 'ADS cao', platform: 'Phí sàn cao', cogs: 'Giá vốn cao', ops: 'Vận hành cao', profit: 'Lợi nhuận thấp' }

export default function CostProductAnalysis({ data, open }: CostProps) {
  const [search, setSearch] = useState('')
  const [by, setBy] = useState<keyof typeof sorts>('net')
  const [percent, setPercent] = useState(false)
  const rows = data.products.filter(p => p.code.toLowerCase().includes(search.toLowerCase().trim())).sort((a, b) => {
    const x = a[by], y = b[by]
    if (x == null || y == null) return Number(x == null) - Number(y == null)
    return by === 'profit' ? x - y : y - x
  })
  const show = (item: Product) => open({ type: 'product', item })
  const unmatched = data.audit.filter(a => a.unmatched).length
  return <>
    <Card title="Cơ cấu từng mã" description="Tối đa 8 mã theo thứ tự bảng. Thanh màu biểu thị tỷ lệ từng khoản trên doanh thu thuần.">
      <div className="mb-3 flex flex-wrap gap-3 text-xs text-ink-600">
        {keys.map(k => <span key={k} className="flex items-center gap-1"><span className="size-2 rounded-sm" style={{ background: colors[k] }} />{names[k]}</span>)}
      </div>
      {!rows.length ? <Empty>Chưa có mã phù hợp.</Empty> : rows.slice(0, 8).map(p => {
        const total = p.profit == null ? null : ratio(p.net - p.profit, p.net)
        const scale = Math.max(1, keys.reduce((n, k) => n + Math.max(0, ratio(p[k], p.net) ?? 0), 0))
        return <button key={p.code} onClick={() => show(p)} className="flex w-full items-center gap-3 rounded-md py-2.5 text-left text-xs hover:bg-ink-50">
          <b className="w-20 truncate">{p.code}</b>
          <span className="flex h-3 flex-1 overflow-hidden rounded-md bg-ink-50">
            {keys.map(k => <span key={k} title={names[k] + ' · ' + fmtVnd(p[k])} style={{
              background: colors[k], width: `${Math.max(0, ratio(p[k], p.net) ?? 0) * 100 / scale}%`,
            }} />)}
          </span>
          <b className={`w-14 text-right ${total != null && total > 1 ? 'text-rose-700' : 'text-ink-600'}`}>{fmtPct(total)}</b>
        </button>
      })}
      <p className="mt-3 text-xs text-ink-500">Thanh trên 100% được thu vừa khung. Khoản âm hoặc chưa rõ chỉ hiển thị trong bảng.</p>
    </Card>
    <Card title="Chi phí và lợi nhuận theo mã" description="ADS và vận hành phân bổ theo doanh thu thuần như Báo cáo nhanh. Bấm mã để xem chi tiết." padded={false}>
      <div className="grid gap-2 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_200px_auto]">
        <input type="search" aria-label="Tìm mã sản phẩm" placeholder="Tìm mã sản phẩm" value={search} onChange={e => setSearch(e.target.value)} />
        <select value={by} aria-label="Sắp xếp sản phẩm" onChange={e => setBy(e.target.value as keyof typeof sorts)}>
          {Object.entries(sorts).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
        <button aria-pressed={percent} onClick={() => setPercent(!percent)} className="rounded-lg border border-ink-100 px-3 py-2 text-sm font-medium aria-pressed:bg-teal-50 aria-pressed:text-teal-800">{percent ? 'Xem số tiền' : 'Xem % doanh thu'}</button>
      </div>
      {!rows.length ? <div className="p-4"><Empty>Chưa có sản phẩm phù hợp.</Empty></div> :
        <div className="prd"><Table paginate stack resetKey={search + by} pageParam="costProducts" unit="mã" head={[
          { label: 'Mã SP' }, { label: 'Doanh thu thuần', right: true }, ...keys.map(k => ({ label: names[k], right: true })), { label: 'Lợi nhuận', right: true },
        ]}>
          {rows.map(p => <tr key={p.code} onClick={() => show(p)} className="cursor-pointer hover:bg-teal-50/50">
            <Td label="Mã SP"><button className="font-semibold text-teal-800 hover:underline">{p.code}</button></Td>
            <Td label="Doanh thu thuần" right>{fmtVnd(p.net)}</Td>
            {keys.map(k => <Td key={k} label={names[k]} right>{percent ? fmtPct(ratio(p[k], p.net)) : fmtVnd(p[k])}</Td>)}
            <Td label="Lợi nhuận" right className={profitClass(p.profit ?? 0)}>{percent ? fmtPct(ratio(p.profit, p.net)) : fmtVnd(p.profit)}</Td>
          </tr>)}
        </Table></div>}
    </Card>
    <Card title="Kiểm toán giá vốn theo nhóm" description={`${unmatched} nhóm chưa khớp · Số liệu trước hoàn`} padded={false}
      actions={<Link className="text-xs font-medium text-brand-700" to="/finance/costs">Mở Giá vốn hàng hóa →</Link>}>
      {!data.audit.length ? <div className="p-4"><Empty>Chưa có chi tiết giá vốn.</Empty></div> :
        <div className="prd"><Table paginate stack pageParam="costAudit" unit="nhóm" head={[
          { label: 'Nhóm' }, { label: 'Khóa giá vốn' }, { label: 'Đơn giá', right: true }, { label: 'Dòng', right: true },
          { label: 'Áo', right: true }, { label: 'Giá vốn', right: true }, { label: 'GMV', right: true },
        ]}>
          {[...data.audit].sort((a, b) => Number(b.unmatched) - Number(a.unmatched) || b.cogs - a.cogs).map((a, i) =>
            <tr key={i} className={a.unmatched ? 'bg-rose-50' : ''}>
              <Td label="Nhóm">{a.family ?? '—'}</Td><Td label="Khóa giá vốn">{a.costKey} {a.unmatched && '· Chưa khớp'}</Td>
              <Td label="Đơn giá" right>{fmtVnd(a.unitCost)}</Td><Td label="Dòng" right>{fmtNum(a.rows)}</Td>
              <Td label="Áo" right>{fmtNum(a.shirts)}</Td><Td label="Giá vốn" right>{fmtVnd(a.unmatched ? null : a.cogs)}</Td><Td label="GMV" right>{fmtVnd(a.gmv)}</Td>
            </tr>)}
        </Table></div>}
    </Card>
  </>
}
