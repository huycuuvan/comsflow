import { useState } from 'react'
import { fmtNum, fmtVnd } from '../../lib/format'
import { Card, Empty, Notice, Table, Td } from '../ui'
import { abnormal, fees, feeKeys, pct, productName, type DashboardProps } from './ShopeeTypes'
import { CostMix } from './ShopeeOverview'
import { OrderList } from './ShopeeDetailDrawer'
import ShopeeAds from './ShopeeAds'

export default function ShopeeCosts({ data, select }: DashboardProps) {
  const [audit, setAudit] = useState('')
  const [lossOnly, setLossOnly] = useState(false)
  const { total: t, targets } = data
  const unusual = abnormal(data.orders)
  const sold = data.products.filter(p => p.orders)
  const losses = sold.filter(p => p.profit != null && p.profit < 0)
  const rows = lossOnly ? losses : sold
  const over = targets && t.adsActual != null ? t.adsActual - targets.adTotal : 0
  const fields = ['net', 'fees', 'ads', 'cogs', 'agency', 'ops', 'profit'] as const
  const labels = ['Mã sản phẩm', 'Thuần', 'Phí sàn', 'ADS', 'Giá vốn', 'Agency', 'Nội bộ', 'Lợi nhuận']
  if (!data.orders.length) return <ShopeeAds data={data} />
  return <>
    {over > 0 && <Notice tone="warning">Chi quảng cáo trong kỳ đã vượt ngân sách cả tháng {fmtVnd(over)}.</Notice>}
    <div className="grid gap-4 xl:grid-cols-[1fr_1.6fr]">
      <CostMix t={t} />
      <Card title="Kiểm tra phí sàn" description="Tỷ lệ trên doanh thu thuần · Mở từng khoản để tra đơn">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-linear-to-r from-[#153a40] to-teal-700 p-4 text-white">
          <b className="text-xl">{fmtVnd(t.fees)}</b><span>{pct(t.fees, t.net)} doanh thu</span>
        </div>
        {feeKeys.map(k => <button key={k} onClick={() => setAudit(audit === k ? '' : k)} className="mb-2 w-full space-y-2 rounded-lg p-2 text-left hover:bg-ink-50" aria-pressed={audit === k}>
          <div className="flex flex-wrap justify-between gap-1 text-xs"><b>{fees[k]} ›</b><span>{fmtVnd(t[k])} · {pct(t[k], t.net)}</span></div>
          <div className="h-1.5 rounded bg-ink-50"><div className="h-full rounded bg-orange-400" style={{ width: `${t.fees ? 100 * t[k] / t.fees : 0}%` }} /></div>
        </button>)}
        <button className="text-sm font-medium text-orange-800 underline" onClick={() => setAudit(audit === 'check' ? '' : 'check')}>{unusual.length} đơn cần kiểm tra phí</button>
        <p className="mt-1 text-xs text-ink-500">Có phí khi đã hoàn hết, hoặc tỷ lệ phí sau hoàn cao hơn 1,5 lần trung vị của ít nhất 3 đơn.</p>
      </Card>
    </div>
    {audit && <Card title={audit === 'check' ? 'Đơn cần kiểm tra' : fees[audit as keyof typeof fees]} padded={false} actions={<button className="text-sm underline" onClick={() => setAudit('')}>Thu gọn</button>}>
      <OrderList key={audit} orders={audit === 'check' ? unusual : data.orders.filter(o => o[audit as keyof typeof fees] > 0)} select={select} />
    </Card>}
    <ShopeeAds data={data} />
    <Card title="Hiệu quả từng mã" description="Quảng cáo ghép theo mã trước. Phần chung và chi phí nội bộ phân bổ theo doanh thu. Bấm mã để xem từng đơn." padded={false}
      actions={t.profit != null && <button onClick={() => setLossOnly(!lossOnly)} className="text-sm font-medium text-rose-700 underline">{lossOnly ? 'Xem tất cả' : `${losses.length} mã bán lỗ`}</button>}>
      {!rows.length ? <Empty>Không có mã phù hợp.</Empty> :
        <Table stack paginate pageParam="spCodes" resetKey={String(lossOnly)} head={labels.map((label, i) => ({ label, right: !!i }))}>
          {rows.map(p => <tr key={p.code}>
            <Td label="Mã"><button className="font-semibold text-teal-800 underline" onClick={() => select(p.code)}>{productName(p.code)}</button></Td>
            {fields.map((k, i) => <Td key={k} label={labels[i+1]} right className={k === 'profit' && (p[k] ?? 0) < 0 ? 'text-rose-700' : ''}>{fmtNum(p[k])}</Td>)}
          </tr>)}
        </Table>}
    </Card>
  </>
}
