import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { get } from '../../lib/api'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { Button, Card, Empty, ErrorBox, Notice } from '../ui'
import { ratio, type Audit, type CostProps } from './CostTypes'
import FeeReview from './FeeReview'

interface Statement { id: string; date: string; settlement: number }
interface Shop { id: string; name: string; error: string; statements?: Statement[] }
type Settlement = { unknown: string[]; audit: Audit; platform: number; ads: number; net: number; sourceTotal: number; settlement: number }

function Groups({ audit, total, source, open }: { audit: Audit; total: number; source: string; open: CostProps['open'] }) {
  const [search, setSearch] = useState('')
  const groups = audit.groups.filter(g => g.name.toLowerCase().includes(search.toLowerCase().trim()))
  return <>
    <FeeReview items={audit.review ?? []} onOpen={item => open({ type: 'fee', item, source: 'Cần kiểm tra · Số âm là khoản trừ' })} />
    <Card title="Chi tiết phí sàn" description={source + ' · Số âm là khoản giảm phí. Bấm từng khoản để xem đơn.'}
      actions={<input type="search" aria-label="Tìm loại phí" placeholder="Tìm loại phí" value={search} onChange={e => setSearch(e.target.value)} />}>
      {!groups.length ? <Empty>Chưa có khoản phí phù hợp.</Empty> :
        <div className="divide-y divide-ink-100">
          {groups.map(g => {
            const share = ratio(g.amount, total)
            return <button key={g.name} disabled={!g.lines.length} onClick={() => open({ type: 'fee', item: g, source })}
              className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-3 text-left text-sm enabled:hover:bg-teal-50/60 sm:grid-cols-[minmax(0,1fr)_25%_150px_75px]">
              <span className="break-words font-medium">{g.name} {g.lines.length > 0 && <span className="text-teal-700">↗</span>}</span>
              <span className="hidden h-2 rounded-full bg-ink-50 sm:block"><span className={`block h-full rounded-full ${g.amount < 0 ? 'bg-teal-400' : 'bg-teal-700'}`}
                style={{ width: `${Math.min(100, Math.abs(share ?? 0) * 100)}%` }} /></span>
              <b className="text-right tabular-nums">{fmtVnd(g.amount)}</b>
              <span className="text-xs text-ink-500 sm:text-right">{fmtPct(share)}</span>
            </button>
          })}
        </div>}
      <div className="mt-2 flex justify-between gap-3 rounded-lg bg-teal-50 p-3 text-sm font-semibold text-teal-900">Tổng phí sàn <span>{fmtVnd(total)}</span></div>
    </Card>
    <Card title="Kiểm tra vận chuyển" description="Đánh dấu đơn có phí từ hai lần mức trung vị. Chỉ so sánh khi có ít nhất 5 đơn có phí dương.">
      {!audit.median ? <p className="text-sm text-ink-500">Chưa đủ đơn để so sánh.</p> :
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>Trung vị {fmtVnd(audit.median)} · {fmtNum(audit.shippingHigh.length)} đơn cần rà soát</span>
          {!!audit.shippingHigh.length && <Button size="sm" onClick={() => open({ type: 'fee', source, item: {
            name: 'Vận chuyển cao', amount: audit.shippingHigh.reduce((n, r) => n + r.amount, 0), lines: audit.shippingHigh,
          } })}>Xem các đơn</Button>}
        </div>}
    </Card>
  </>
}

function Statements({ data, open }: CostProps) {
  const [selected, setSelected] = useState('')
  const path = '/pnl/tiktok/costs/statements'
  const list = useMutation({ mutationFn: () => get<{ shops: Shop[] }>(path, { date_from: data.start, date_to: data.end }) })
  const detail = useMutation({ mutationFn: (s: { id: string; shop: string }) => get<Settlement>(path + '/' + s.id, { shop_id: s.shop }) })
  const options = (list.data?.shops ?? []).flatMap(s => (s.statements ?? []).map(item => ({
    ...item, shop: s.id, label: s.name, key: s.id + ':' + item.id,
  })))
  const choice = options.find(o => o.key === selected)
  const result = detail.data
  return <>
    <Card title="Đối chiếu sao kê TikToday" description="Lọc theo ngày sao kê tại Việt Nam. Chỉ đọc khi bấm, không ghi vào sổ và không cộng vào số tạm tính.">
      <div className="space-y-3">
        <Button disabled={detail.isPending} loading={list.isPending} onClick={() => { setSelected(''); detail.reset(); list.mutate() }}>Đọc danh sách sao kê</Button>
        <ErrorBox error={list.error ?? detail.error} />
        {list.data?.shops.map(s => s.error && <Notice key={s.id} tone="warning">{s.name} · {s.error}</Notice>)}
        {list.data && !options.length && <Empty>Không tìm thấy sao kê trong kỳ. <Link className="underline" to="/finance/imports">Kiểm tra shop đã kết nối</Link></Empty>}
        {!!options.length && <div className="flex flex-wrap gap-3">
          <select className="min-w-0 flex-1 basis-60" aria-label="Chọn sao kê" disabled={detail.isPending} value={selected} onChange={e => { setSelected(e.target.value); detail.reset() }}>
            <option value="">Chọn shop và sao kê</option>
          {options.map(s => <option key={s.key} value={s.key}>{s.label} · {fmtDate(s.date)} · {s.id}</option>)}
          </select>
          <Button disabled={!choice} loading={detail.isPending} onClick={() => choice && detail.mutate(choice)}>Đọc giao dịch</Button>
        </div>}
      </div>
    </Card>
    {result && choice && (result.unknown.length ?
      <Notice tone="warning">Tạm dừng đối chiếu vì chưa xác định được giao dịch · {result.unknown.join(', ')}</Notice> :
      result.sourceTotal !== choice.settlement || result.settlement !== result.net ?
        <Notice tone="danger">Tổng giao dịch chưa khớp sao kê. Hãy tải lại trước khi sử dụng số liệu.</Notice> : <>
          {result.audit.review?.length ?
            <Notice tone="warning">Tổng tiền khớp sao kê {choice.id}. Còn khoản chưa xác định, cần đối chiếu trước khi chốt.</Notice> :
            <Notice tone="success">Đã khớp sao kê {choice.id}. ADS khấu trừ qua sàn được trình bày riêng.</Notice>}
          <div className="grid gap-3 sm:grid-cols-3">
            {[['Quyết toán kinh doanh', result.net], ['Phí sàn', result.platform], ['ADS khấu trừ qua sàn', result.ads]].map(([name, value]) =>
              <div key={name} className="rounded-xl border border-ink-100 bg-white p-4"><div className="mb-1 text-xs text-ink-500">{name}</div><b>{fmtVnd(Number(value))}</b></div>)}
          </div>
          <Groups key={choice.key} audit={result.audit} total={result.platform} source={'Sao kê ' + choice.id + ' · Chưa gồm ADS'} open={open} />
        </>)}
  </>
}

export default function CostFeeAudit({ data, open }: CostProps) {
  const [api, setApi] = useState(false)
  return <>
    <div className="flex flex-wrap gap-2">
      {['Tạm tính theo kỳ', 'Sao kê TikToday'].map((label, i) =>
        <button key={label} aria-pressed={api === !!i} onClick={() => setApi(!!i)} className="rounded-lg border border-ink-100 bg-white px-3 py-2 text-sm font-medium aria-pressed:bg-teal-800 aria-pressed:text-white">{label}</button>)}
    </div>
    {api ? <Statements data={data} open={open} /> : data.totals.platform == null ?
      <Empty>Chưa có giao dịch theo kỳ. <button className="font-medium text-brand-700 underline" onClick={() => setApi(true)}>Mở sao kê TikToday</button></Empty> : <>
        <Notice>Phí sàn tạm tính bằng doanh thu thuần trừ số sẽ quyết toán sau hoàn. Phần chưa tách được giữ riêng. Chọn Sao kê TikToday để đối chiếu số đã quyết toán.</Notice>
        <Groups audit={data.feeAudit} total={data.totals.platform} source="Sau hoàn dự kiến · Chưa gồm ADS" open={open} />
      </>}
  </>
}
