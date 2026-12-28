import { useState } from 'react'
import { fmtDate, fmtNum, fmtPct, fmtVnd } from '../../lib/format'
import { Drawer, Empty, Table, Td } from '../ui'
import { colors, keys, multiple, names, ratio, roas, type CostReport, type Detail, type FeeGroup } from './CostTypes'

function Metrics({ items }: { items: string[][] }) {
  return <div className="grid grid-cols-2 gap-4 rounded-xl bg-linear-to-br from-[#163339] to-[#0d7268] p-4 text-white">
    {items.map(([name, value]) => <div key={name}><span className="text-xs text-teal-100">{name}</span>
      <b className="mt-1 block break-words tabular-nums">{value}</b></div>)}
  </div>
}

function Orders({ item }: { item: FeeGroup }) {
  const [query, setQuery] = useState('')
  const rows = item.lines.filter(l => l.order.includes(query.trim()))
  return <>
    <Metrics items={[['Giá trị khoản phí', fmtVnd(item.amount)], ['Dòng đối chiếu', fmtNum(item.lines.length)]]} />
    <input type="search" placeholder="Tìm mã đơn" aria-label="Tìm mã đơn" value={query} onChange={e => setQuery(e.target.value)} />
    {!rows.length ? <Empty>Chưa tìm thấy mã đơn.</Empty> :
      <div className="prd"><Table stack paginate resetKey={query} unit="dòng" pageParam="costOrders" head={[
        { label: 'Mã đơn' }, { label: 'Doanh thu', right: true }, { label: 'Phí', right: true }, { label: '% doanh thu', right: true },
      ]}>
        {rows.map((r, i) => <tr key={i}><Td label="Mã đơn" className="break-all">{r.order || 'Chưa có mã'}</Td>
          <Td right label="Doanh thu">{fmtVnd(r.revenue)}</Td><Td right label="Phí">{fmtVnd(r.amount)}</Td>
          <Td right label="% doanh thu">{fmtPct(ratio(r.amount, r.revenue))}</Td></tr>)}
      </Table></div>}
    <p className="text-xs text-ink-500">Các dòng có cùng mã đơn được gộp trong nguồn đang xem. Giao dịch không có mã được giữ riêng.</p>
  </>
}

export default function CostDetailDrawer({ data, detail, onClose }: { data: CostReport; detail: Detail; onClose: () => void }) {
  const product = detail.type === 'product' ? detail.item : null
  const campaign = detail.type === 'campaign' ? detail.item : null
  const title = detail.type === 'product' ? detail.item.code : detail.item.name
  const campaigns = data.campaigns.filter(c => c.code === product?.code)
  return <Drawer wide open title={title} onClose={onClose} subtitle={detail.type === 'fee' ? detail.source : fmtDate(data.start) + ' – ' + fmtDate(data.end)}>
    <div className="space-y-5 text-sm">
      {detail.type === 'fee' && <Orders item={detail.item} />}
      {product && <>
        <Metrics items={[['Doanh thu thuần', fmtVnd(product.net)], ['Lợi nhuận', fmtVnd(product.profit)],
          ['Đơn chứa mã', fmtNum(product.orders)], ['Biên lợi nhuận', fmtPct(ratio(product.profit, product.net))]]} />
        {keys.map(k => {
          const share = ratio(product[k], product.net)
          return <div key={k}>
            <div className="mb-2 flex flex-wrap justify-between gap-2"><span>{names[k]}</span><b>{fmtVnd(product[k])} · {fmtPct(share)}</b></div>
            <div className="h-2 rounded-full bg-ink-50"><div className="h-full rounded-full" style={{ background: colors[k], width: `${Math.min(100, Math.max(0, (share ?? 0) * 100))}%` }} /></div>
          </div>
        })}
        <h3 className="font-semibold">Chiến dịch VIDEO ghép đúng mã</h3>
        {!campaigns.length && <Empty>Chưa có chiến dịch ghép trực tiếp với mã này.</Empty>}
        {campaigns.map((c, i) => <div key={i} className="flex flex-wrap justify-between gap-2"><span>{c.name}</span><b>{fmtVnd(c.spend)}</b></div>)}
        <p className="text-xs text-ink-500">Chi phí chiến dịch là số trước thuế để đối chiếu. Chi phí ADS trong lợi nhuận đã gồm thuế và phân bổ theo doanh thu thuần, không trừ thêm lần nữa.</p>
      </>}
      {campaign && <>
        <Metrics items={[['Chi phí trước thuế', fmtVnd(campaign.spend)], ['Doanh thu quảng cáo', fmtVnd(campaign.gross)],
          ['Hiệu quả', multiple(roas(campaign))], ['Chi phí / đơn', fmtVnd(ratio(campaign.spend, campaign.orders))]]} />
        <p>Mã sản phẩm · <b>{campaign.code}</b></p>
        <p>Kỳ chiến dịch · {fmtDate(campaign.from)} – {fmtDate(campaign.to)}</p>
        <p>Số đơn quảng cáo · {fmtNum(campaign.orders)}</p>
        <p className="text-xs text-ink-500">{campaign.partial ? 'Chỉ lấy phần chi phí giao với kỳ đã chọn. Chọn đủ kỳ chiến dịch để xem chỉ số hiệu quả nếu nguồn có cung cấp.' : 'Dấu — là chỉ số chưa đủ căn cứ tính. Hiệu quả quảng cáo chưa trừ chi phí bán hàng.'}</p>
      </>}
    </div>
  </Drawer>
}
