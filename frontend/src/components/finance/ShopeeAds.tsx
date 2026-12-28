import { useState } from 'react'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Card, Empty, Notice, Table, Td } from '../ui'
import { pct, type Campaign, type Report } from './ShopeeTypes'

const ratio = (sales: number | null, spend: number) => sales == null || !spend ? '—' : (sales / spend).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '×'
const metrics = ['views', 'clicks', 'cart', 'conversions', 'sold', 'sales', 'direct', 'spend'] as const

export default function ShopeeAds({ data }: { data: Report }) {
  const rows = data.campaigns
  const [quadrant, set] = useState(-1)
  const [query, search] = useState('')
  if (!rows.length) return <Card title="Hiệu quả quảng cáo"><Empty>Nhập Dịch vụ Hiển thị và chọn trọn kỳ quảng cáo.</Empty></Card>
  const sum = (key: typeof metrics[number]) => rows.every(r => r[key] == null) ? null : rows.reduce((v, r) => v + (r[key] ?? 0), 0)
  const spend = sum('spend') ?? 0
  const sales = sum('sales')
  const clicks = sum('clicks')
  const conversions = sum('conversions')
  const views = sum('views')
  const stages = [['Lượt xem', views], ['Lượt nhấp', clicks], ['Thêm giỏ', sum('cart')], ['Chuyển đổi', conversions], ['SP đã bán', sum('sold')]] as const
  const stats = [
    ['Chi trước thuế', fmtVnd(spend)], ['Doanh số ADS', fmtVnd(sales)], ['Trực tiếp', fmtVnd(sum('direct'))],
    ['ROAS', ratio(sales, spend)], ['ACOS', pct(spend, sales)], ['CTR', pct(clicks, views)],
    ['Chi mỗi nhấp', fmtVnd(clicks ? spend / clicks : null)], ['Chi mỗi chuyển đổi', fmtVnd(conversions ? spend / conversions : null)],
  ]
  const avg = spend / (rows.filter(r => r.spend > 0).length || 1)
  const group = (r: Campaign) => !r.spend || r.sales == null || sales == null ? -1 :
    (r.spend >= avg ? 0 : 2) + (r.sales * spend >= sales * r.spend ? 0 : 1)
  const risks = rows.filter(r => group(r) === 1)
  const selected = rows.filter(r => (quadrant === -1 || group(r) === quadrant) && (r.name + ' ' + r.code).toLowerCase().includes(query.trim().toLowerCase()))
  const general = rows.reduce((n, r) => n + (r.code ? 0 : r.spend), 0)
  return <>
    <Card title="Hiệu quả quảng cáo" description="Doanh số do Shopee ghi nhận cho quảng cáo được theo dõi riêng. Lượt chuyển đổi có thể khác số đơn.">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {stats.map(([label, v], i) => <div key={label} className={`rounded-xl p-3 ${i === 3 ? 'bg-linear-to-br from-orange-500 to-orange-700 text-white' : 'bg-ink-50'}`}>
          <span className="text-xs">{label}</span><b className="mt-1 block break-words text-base">{v}</b>
        </div>)}
      </div>
      <p className="mt-3 text-xs text-ink-600">Ghép theo mã {fmtVnd(spend - general)} · Quảng cáo chung và chưa ghép {fmtVnd(general)}. Chỉ phân bổ khi đủ kỳ và có doanh thu.</p>
    </Card>
    <div className="grid gap-4 xl:grid-cols-2">
      <Card title="Phễu quảng cáo" description="Số lượt từng bước · Dấu gạch là dữ liệu chưa có">
        {stages.map(([label, n], i) => <div className="mb-3 grid grid-cols-[76px_1fr_50px] items-center gap-2 text-xs" key={label}>
          {label}<div className="flex h-6 justify-center"><div className="h-full rounded" style={{ width: `${n ? 100 * Math.sqrt(n / Math.max(1, ...stages.map(s => s[1] ?? 0))) : 0}%`, background: i === 4 ? '#f47943' : `rgba(10,118,105,${1 - .16*i})` }} /></div>
          <b className="text-right">{fmtNum(n)}</b>
        </div>)}
        <p className="text-xs text-ink-500">Độ rộng theo căn bậc hai để dễ đọc các bước nhỏ. Một chuyển đổi có thể bán nhiều sản phẩm.</p>
      </Card>
      <Card title="Ma trận chiến dịch" description={`Mốc chi ${fmtVnd(avg)} · ROAS toàn kỳ ${ratio(sales, spend)} · Chọn ô để lọc`}>
        <div className="grid grid-cols-2 gap-2">
          {['Chi cao · Hiệu quả cao', 'Chi cao · Hiệu quả thấp', 'Chi thấp · Hiệu quả cao', 'Chi thấp · Hiệu quả thấp'].map((name, i) => {
            const list = rows.filter(r => group(r) === i)
            return <button key={name} aria-pressed={quadrant === i} className={`rounded-xl p-3 text-left text-xs ${i === 1 ? 'bg-orange-50 text-orange-900' : i % 2 ? 'bg-ink-50' : 'bg-teal-50 text-teal-900'} ${quadrant === i ? 'ring-2 ring-teal-700' : ''}`} onClick={() => set(quadrant === i ? -1 : i)}>
              {name}<b className="my-1 block text-xl">{list.length}</b>{fmtVnd(list.reduce((n, r) => n + r.spend, 0))}
            </button>
          })}
        </div>
        <p className="mt-3 text-xs text-ink-500">So với mức chi trung bình của chiến dịch có chi và ROAS toàn kỳ. Bỏ qua dòng chưa chi hoặc thiếu doanh số.</p>
      </Card>
    </div>
    {!!risks.length && <Notice tone="warning"><button className="text-left underline" onClick={() => { set(1); search('') }}>{risks.length} chiến dịch chi cao nhưng ROAS dưới mức chung · Lọc để kiểm tra</button></Notice>}
    <Card title={`Chiến dịch · ${selected.length}/${rows.length}`} description="Mở tên chiến dịch để xem lượt nhấp và chuyển đổi" padded={false}
      actions={<>{quadrant !== -1 && <button className="text-sm text-teal-700 underline" onClick={() => set(-1)}>Bỏ lọc</button>}<input aria-label="Tìm chiến dịch" placeholder="Tên hoặc mã sản phẩm" value={query} onChange={e => search(e.target.value)} /></>}>
      {!selected.length ? <Empty>Không tìm thấy chiến dịch.</Empty> : <Table stack paginate pageParam="spAds" resetKey={query + quadrant} head={['Chiến dịch', 'Phân bổ', 'Chi phí', 'Doanh số', 'ROAS', 'ACOS', 'CTR'].map((label, i) => ({ label, right: i > 1 }))}>
        {selected.map((r, i) => <tr key={i + r.name}>
          <Td label="Chiến dịch"><details><summary className="max-w-xs cursor-pointer break-words whitespace-normal font-medium text-teal-800">{r.name || 'Chưa đặt tên'}</summary>
            <div className="space-y-1 py-2 text-xs"><p>{fmtDate(r.from)} – {fmtDate(r.to)}</p><p>Xem {fmtNum(r.views)} · Nhấp {fmtNum(r.clicks)} · Giỏ {fmtNum(r.cart)}</p>
              <p>Chuyển đổi {fmtNum(r.conversions)} · Bán {fmtNum(r.sold)} SP</p><p>Chi mỗi nhấp {fmtVnd(r.clicks ? r.spend/r.clicks : null)}</p>
              <p>Chi mỗi chuyển đổi {fmtVnd(r.conversions ? r.spend/r.conversions : null)}</p></div></details></Td>
          <Td label="Phân bổ">{r.code || 'Chung'}</Td><Td label="Chi phí" right>{fmtNum(r.spend)}</Td><Td label="Doanh số" right>{fmtNum(r.sales)}</Td>
          <Td label="ROAS" right>{ratio(r.sales, r.spend)}</Td><Td label="ACOS" right>{pct(r.spend, r.sales)}</Td><Td label="CTR" right>{pct(r.clicks, r.views)}</Td>
        </tr>)}
      </Table>}
    </Card>
  </>
}
