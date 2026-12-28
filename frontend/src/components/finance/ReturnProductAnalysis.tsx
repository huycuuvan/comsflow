import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight } from 'lucide-react'
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { fmtNum, fmtPct } from '../../lib/format'
import { Card, Empty, Table, Td } from '../ui'
import OrderProductImage from './OrderProductImage'
import { Breakdown } from './ReturnOverview'
import { affected, group, lookup, metricSummary, orderCount, type Entry, type Line as OrderLine, type ProductBase, type View } from './ReturnTypes'

type Bucket = ProductBase & { rows: Entry[]; photo?: OrderLine }
const key = (code: string, color = '', size = '') => JSON.stringify([code, color, size])
const reason = (r: Entry) => r.reason.trim() || 'Chưa rõ lý do'
const label = (p: ProductBase) => [p.code, p.color, p.size].filter(Boolean).join(' · ')
const sizeOrder = ['XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL']
const levels = ['Mã sản phẩm', 'Theo màu', 'Theo size', 'Màu × size']

function buildGroups(data: View['data'], rows: Entry[]) {
  const index = new Map<string, Bucket>()
  for (const shop of data.shops) for (const base of shop.productBases ?? []) {
    const id = key(base.code, base.color, base.size)
    const prev = index.get(id)
    if (prev) prev.delivered += base.delivered
    else index.set(id, { ...base, rows: [] })
  }
  const missing: Entry[] = []
  const uncertainVariants = new Set<string>()
  let unknownCode = false
  for (const row of rows.filter(affected)) {
    let incomplete = !row.lines.length
    if (incomplete) unknownCode = true
    for (const line of row.lines) {
      if (!line.codeMatched || !line.variantMatched) incomplete = true
      if (!line.codeMatched) { unknownCode = true; continue }
      if (!line.variantMatched) uncertainVariants.add(line.code)
      const ids = [key(line.code)]
      if (line.variantMatched && line.color && line.size) ids.push(key(line.code, line.color), key(line.code, '', line.size), key(line.code, line.color, line.size))
      for (const id of ids) {
        const bucket = index.get(id)
        if (!bucket) { incomplete = true; continue }
        if (bucket.rows.at(-1) !== row) bucket.rows.push(row)
        if (!bucket.photo || line.image) bucket.photo = line
      }
    }
    if (incomplete) missing.push(row)
  }
  const avg = metricSummary(data, 'delivered').ratio
  const groups = [...index.values()].map(b => {
    const count = orderCount(b.rows)
    const uncertain = unknownCode || ((b.color || b.size) && uncertainVariants.has(b.code))
    const ratio = avg == null || uncertain || !count || !b.delivered || count > b.delivered ? null : count / b.delivered
    const flag = avg != null && ratio != null && ratio > avg && count >= 3
    return { ...b, count, ratio, flag, main: group(b.rows, reason)[0] }
  })
  return { groups, missing, avg }
}

export default function ReturnProductAnalysis({ data, rows, open }: View) {
  const { groups, missing, avg } = useMemo(() => buildGroups(data, rows), [data, rows])
  const [code, pick] = useState('')
  const [level, choose] = useState(0)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('ratio')
  const [min, setMin] = useState(0)
  const header = useRef<HTMLDivElement>(null)
  const products = groups.filter(p => !p.size && !p.color)
  const selected = products.find(p => p.code === code)
  const scoped = groups.filter(p => (!code || code === p.code) && p.delivered >= min)
  const ranking = scoped.filter(p => (code ? p.color && p.size : !p.color && !p.size) && p.ratio != null)
    .sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1) || b.count - a.count).slice(0, 10)
  const peak = ranking[0]?.ratio || 1
  const volume = scoped.filter(p => !p.color && !p.size).sort((a, b) => b.delivered - a.delivered).slice(0, 10)
  const scopeRows = selected?.rows ?? rows.filter(affected)
  const filtered = scoped.filter(p => (Number(!!p.color) + 2 * Number(!!p.size)) === level
    && lookup(label(p) + ' ' + (p.photo?.name ?? '')).includes(lookup(search.trim())))
    .sort((a, b) => (sort === 'ratio' ? (b.ratio ?? -1) - (a.ratio ?? -1) : sort === 'sales' ? b.delivered - a.delivered : 0)
      || b.count - a.count || a.code.localeCompare(b.code, 'vi'))
  const cells = groups.filter(p => p.code === code && p.color && p.size)
  const matrix = new Map(cells.map(p => [key(code, p.color, p.size), p]))
  const colors = [...new Set(cells.map(p => p.color))]
  const sizes = [...new Set(cells.map(p => p.size))].sort((a, b) => (sizeOrder.indexOf(a) + 1 || 99) - (sizeOrder.indexOf(b) + 1 || 99))
  const high = Math.max(0.01, ...cells.map(c => c.ratio ?? 0))
  function selectCode(value: string) {
    pick(value)
    choose(value ? 3 : 0)
    setSearch('')
    setMin(0)
    header.current?.scrollIntoView({ block: 'nearest' })
  }
  function inspect(p: Bucket) {
    if (p.rows.length) open({ title: label(p), rows: p.rows })
  }
  if (!products.length) return <Empty>Chưa có mã sản phẩm giao thành công để đối chiếu. Kiểm tra dữ liệu đơn và mã hàng.</Empty>
  return <>
    <div ref={header} className="flex scroll-mt-20 flex-wrap items-center gap-3 rounded-xl bg-gradient-to-r from-[#103538] to-teal-800 p-4 text-white">
      {selected && <button onClick={() => selectCode('')} className="rounded-lg bg-white/10 p-2" aria-label="Tất cả sản phẩm"><ArrowLeft size={17} /></button>}
      {selected && <OrderProductImage code={code} image={selected.photo?.image} name={selected.photo?.name} compact />}
      <div className="min-w-0 flex-1">
        <div className="text-xs text-teal-100">{selected ? 'Tỷ lệ hoàn · ' + code : 'Tỷ lệ hoàn chung'}</div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <b className="text-2xl tabular-nums">{fmtPct(selected ? selected.ratio : avg, 2)}</b>
          <span className="text-xs">{selected ? fmtNum(selected.count) + ' / ' + fmtNum(selected.delivered) + ' đơn đã giao'
            : fmtNum(products.length) + ' mã đã giao · ' + fmtNum(products.filter(p => p.flag).length) + ' mã cần chú ý'}</span>
        </div>
      </div>
      <select className="min-w-0 !bg-white !text-ink-800 sm:!w-52" aria-label="Chọn mã sản phẩm" value={code} onChange={e => selectCode(e.target.value)}>
        <option value="">Tất cả mã</option>
        {products.sort((a, b) => a.code.localeCompare(b.code, 'vi')).map(p => <option key={p.code}>{p.code}</option>)}
      </select>
    </div>
    {!!missing.length && <button className="text-left text-xs font-medium text-orange-800 underline" onClick={() => open({ title: 'Thiếu mã hoặc phân loại', rows: missing })}>
      {fmtNum(missing.length)} yêu cầu chưa khớp đủ mã hoặc phân loại. Chỉ tính vào nhóm đã đối chiếu được ↗
    </button>}
    {avg == null && <p className="text-xs text-orange-800">Chưa đủ dữ liệu để tính tỷ lệ. Các số đếm chỉ gồm đơn đã đối chiếu.</p>}
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <Card title={code ? 'Phân loại có tỷ lệ hoàn cao' : 'Top 10 mã có tỷ lệ hoàn cao'} description="Thanh màu thể hiện tỷ lệ hoàn · Số đơn hoàn / đã giao">
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-ink-600">
          Lọc xếp hạng và bảng
          <select aria-label="Số đơn giao tối thiểu" value={min} onChange={e => setMin(Number(e.target.value))} className="!w-40">
            {[0, 10, 30, 100].map(n => <option key={n} value={n}>{n ? 'Từ ' + n + ' đơn đã giao' : 'Mọi số lượng'}</option>)}
          </select>
        </div>
        {!ranking.length ? <Empty>Chưa có mã hoàn phù hợp.</Empty> : ranking.map(p =>
          <button key={label(p)} onClick={() => code ? inspect(p) : selectCode(p.code)}
            className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left text-xs hover:bg-ink-50">
            <span className="min-w-0 flex-1">
              <span className="mb-1.5 flex flex-wrap justify-between gap-1"><b className="break-words text-ink-900">{code ? p.color + ' · ' + p.size : p.code} ↗</b>
                <span className="tabular-nums text-ink-500">{fmtNum(p.count)} / {fmtNum(p.delivered)}</span></span>
              <span className="block h-1.5 rounded-full bg-ink-100"><span className={'block h-full rounded-full ' + (p.flag ? 'bg-orange-500' : 'bg-teal-700')}
                style={{ width: (p.ratio ?? 0) / peak * 100 + '%' }} /></span>
            </span>
            <b className={'w-16 text-right tabular-nums ' + (p.flag ? 'text-orange-800' : 'text-teal-800')}>{fmtPct(p.ratio, 2)}</b>
          </button>)}
      </Card>
      <div className="min-w-0 space-y-4">
        <Breakdown title={code ? 'Lý do hoàn · ' + code : 'Lý do yêu cầu hoàn'} rows={scopeRows} by={reason} open={open} />
        {!code && !!volume.length && <Card title="Lượng giao và tỷ lệ hoàn" description="10 mã giao nhiều nhất · Cột xanh là đơn đã giao, đường cam là tỷ lệ hoàn">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={volume} margin={{ top: 8, right: 0, bottom: 12, left: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="#e5eeed" />
                <XAxis dataKey="code" fontSize={10} axisLine={false} tickLine={false} minTickGap={5} />
                <YAxis width={32} fontSize={10} axisLine={false} tickLine={false} allowDecimals={false} />
                <YAxis yAxisId="right" orientation="right" width={38} fontSize={10} axisLine={false} tickLine={false} tickFormatter={n => fmtPct(n, 0)} />
                <Tooltip cursor={{ fill: '#f4f8f8' }} formatter={(v, name) => name === 'Tỷ lệ hoàn' ? fmtPct(Number(v), 2) : fmtNum(Number(v))} />
                <Bar dataKey="delivered" name="Đã giao" fill="#14786f" maxBarSize={30} radius={[4, 4, 0, 0]} cursor="pointer"
                  onClick={(_, i) => selectCode(volume[i].code)} />
                <Line dataKey="ratio" name="Tỷ lệ hoàn" yAxisId="right" stroke="#ee752e" strokeWidth={2.5} dot={{ r: 3 }} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Card>}
      </div>
    </div>
    {selected && <Card title={'Màu × size · ' + code} description="Ô đậm hơn có tỷ lệ cao hơn trong mã này. Bấm ô để xem đơn và lý do.">
      <div className="overflow-x-auto"><table className="w-full border-separate border-spacing-1 text-xs max-sm:block">
        <thead className="max-sm:hidden"><tr><th className="text-left">Màu / phân loại</th>{sizes.map(s => <th key={s} className="p-2">{s}</th>)}</tr></thead>
        <tbody className="max-sm:block">{colors.map(c => <tr key={c} className="max-sm:mb-4 max-sm:grid max-sm:grid-cols-3 max-sm:gap-1">
          <th className="min-w-28 text-left font-medium text-ink-700 [overflow-wrap:anywhere] max-sm:col-span-3 max-sm:py-1 sm:max-w-56">{c}</th>
          {sizes.map(s => {
            const item = matrix.get(key(code, c, s))
            const weight = (item?.ratio ?? 0) / high
            return <td key={s} className={'text-center text-ink-400 ' + (item ? '' : 'max-sm:hidden')}>{item ?
              <button disabled={!item.count} onClick={() => inspect(item)} aria-label={label(item) + ' · ' + fmtPct(item.ratio, 2)}
                className={'w-full rounded-lg px-1 py-2 tabular-nums enabled:hover:ring-2 enabled:hover:ring-orange-400 sm:min-w-20 ' + (weight > 0.55 ? 'text-white' : 'text-ink-900')}
                style={{ backgroundColor: 'rgba(148, 46, 25, ' + (weight > 0.55 ? 0.78 + 0.22 * weight : 0.05 + 0.65 * weight) + ')' }}>
                <span className="mb-1 block font-semibold sm:hidden">{s}</span>
                <b>{fmtPct(item.ratio, 2)}</b><span className="block">{fmtNum(item.count)} / {fmtNum(item.delivered)}</span>
              </button> : '—'}</td>
          })}</tr>)}</tbody>
      </table></div>
    </Card>}
    <Card title="Chi tiết theo sản phẩm" description="Bấm mã để xem màu × size, bấm số đơn hoàn để xem yêu cầu. Cảnh báo khi có từ 3 đơn hoàn và tỷ lệ vượt mức chung." padded={false}>
      <div className="flex flex-wrap gap-2 p-4">
        {levels.map((name, i) => <button key={name} onClick={() => choose(i)} aria-pressed={level === i}
          className="rounded-lg bg-ink-50 px-3 py-2 text-xs font-semibold text-ink-600 aria-pressed:bg-teal-800 aria-pressed:text-white">{name}</button>)}
        <input type="search" placeholder="Tìm mã, màu hoặc size…" aria-label="Tìm sản phẩm hoàn" value={search} onChange={e => setSearch(e.target.value)} className="sm:ml-auto sm:!w-52" />
        <select aria-label="Sắp xếp sản phẩm hoàn" className="sm:!w-44" value={sort} onChange={e => setSort(e.target.value)}>
          <option value="ratio">Tỷ lệ cao nhất</option><option value="count">Hoàn nhiều nhất</option><option value="sales">Giao nhiều nhất</option>
        </select>
      </div>
      {!filtered.length ? <Empty>Không có sản phẩm phù hợp.</Empty> : <Table stack paginate className="prd" pageParam="productPage" unit="nhóm" resetKey={[code, level, search, min, sort].join('|')}
        head={[{ label: 'Mã / Phân loại' }, { label: 'Đã giao', right: true }, { label: 'Đơn hoàn', right: true }, { label: 'Tỷ lệ hoàn', right: true }, { label: 'Lý do chính' }]}>
        {filtered.map(p => <tr key={label(p)}>
          <Td label="Mã / Phân loại" className="cell-full"><div className="flex min-w-0 items-center gap-2">
            <OrderProductImage code={p.code} name={p.photo?.name} image={p.photo?.image} compact />
            <button onClick={() => level && p.count ? inspect(p) : selectCode(p.code)} className="flex max-w-64 items-center text-left font-semibold whitespace-normal text-teal-800 hover:underline [overflow-wrap:anywhere]">
              {label(p)}<ChevronRight size={14} className="shrink-0" /></button>
          </div></Td>
          <Td label="Đã giao" right>{fmtNum(p.delivered)}</Td>
          <Td label="Đơn hoàn" right><button className="font-semibold text-teal-800 enabled:underline" disabled={!p.count} onClick={() => inspect(p)}>{fmtNum(p.count)}</button></Td>
          <Td label="Tỷ lệ hoàn" right><b className={'rounded-md px-2 py-1 ' + (p.flag ? 'bg-orange-50 text-orange-800' : 'text-teal-800')}>{fmtPct(p.ratio, 2)}</b></Td>
          <Td label="Lý do chính"><span className="block max-w-56 text-xs whitespace-normal [overflow-wrap:anywhere]">{p.main?.name ?? '—'}</span></Td>
        </tr>)}
      </Table>}
      <p className="p-4 text-xs leading-5 text-ink-500">Mỗi nhóm đếm một lần trên mỗi đơn đã giao, kể cả yêu cầu bị từ chối. Một đơn có thể chứa nhiều phân loại. Lý do chính tính theo lượt yêu cầu.</p>
    </Card>
  </>
}
