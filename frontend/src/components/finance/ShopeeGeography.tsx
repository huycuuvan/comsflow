import { useState } from 'react'
import { fmtNum } from '../../lib/format'
import { Card, Empty } from '../ui'
import { pct, type Order } from './ShopeeTypes'

const regions = [
  ['Miền Bắc', 'Hà Nội|Hải Phòng|Hà Giang|Cao Bằng|Lào Cai|Bắc Kạn|Lạng Sơn|Tuyên Quang|Yên Bái|Thái Nguyên|Phú Thọ|Bắc Giang|Quảng Ninh|Lai Châu|Điện Biên|Sơn La|Hòa Bình|Vĩnh Phúc|Bắc Ninh|Hải Dương|Hưng Yên|Thái Bình|Hà Nam|Nam Định|Ninh Bình'],
  ['Miền Trung', 'Thanh Hóa|Nghệ An|Hà Tĩnh|Quảng Bình|Quảng Trị|Thừa Thiên Huế|Huế|Đà Nẵng|Quảng Nam|Quảng Ngãi|Bình Định|Phú Yên|Khánh Hòa|Ninh Thuận|Bình Thuận|Kon Tum|Gia Lai|Đắk Lắk|Đắk Nông|Lâm Đồng'],
  ['Miền Nam', 'Hồ Chí Minh|Bình Phước|Tây Ninh|Bình Dương|Đồng Nai|Bà Rịa - Vũng Tàu|Long An|Tiền Giang|Bến Tre|Trà Vinh|Vĩnh Long|Đồng Tháp|An Giang|Kiên Giang|Cần Thơ|Hậu Giang|Sóc Trăng|Bạc Liêu|Cà Mau'],
]
const area = new Map(regions.flatMap(([region, names]) => names.split('|').map(name => [name, region] as const)))

export default function ShopeeGeography({ orders }: { orders: Order[] }) {
  const [region, set] = useState('')
  const totals = new Map<string, number>()
  const provinces = new Map<string, number>()
  const counts = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  for (const o of orders) {
    const r = area.get(o.province) ?? 'Chưa rõ'
    totals.set(r, (totals.get(r) ?? 0) + 1)
    if (!region || region === r) provinces.set(o.province, (provinces.get(o.province) ?? 0) + 1)
    if (o.hour != null && o.hour < 24) counts[(new Date(o.date).getUTCDay() + 6) % 7][o.hour]++
  }
  const peak = Math.max(...counts.flat())
  const [slot, setSlot] = useState('')
  const labels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
  return <div className="grid gap-4 xl:grid-cols-[1.3fr_1fr]">
    <Card title="Bản đồ nhiệt đơn hàng" description="Giờ đặt hàng · Màu đậm thể hiện nhiều đơn hơn">
      {!peak ? <Empty>Chưa có giờ đặt hàng.</Empty> : <>
        <div className="grid items-center gap-px text-[10px]" style={{ gridTemplateColumns: '24px repeat(24, minmax(0, 1fr))' }}>
          <span />{counts[0].map((_, h) => <span key={h}>{h % 4 === 0 && `${h}h`}</span>)}
          {counts.map((row, i) => <div className="contents" key={i}>
            <b>{labels[i]}</b>
            {row.map((v, h) => {
              const info = `${labels[i]} · ${h}h – ${h+1}h · ${v} đơn`
              return <button key={h} title={info} aria-label={info} onClick={() => setSlot(info)} onFocus={() => setSlot(info)}
                className="my-px h-7 rounded-[3px] hover:ring-2 hover:ring-orange-400" style={{ backgroundColor: v ? `rgba(10,119,105,${.2 + .8 * v / peak})` : '#eff4f5' }} />
            })}
          </div>)}
        </div>
        <p className="mt-4 text-xs text-teal-800">{slot || `Cao nhất ${peak} đơn · Chọn ô để xem khung giờ`}</p>
      </>}
    </Card>
    <Card title="Thị trường theo khu vực" description="Chọn miền để lọc các tỉnh, thành">
      <div className="flex flex-wrap gap-2">{[...totals].map(([k, n]) => <button key={k} onClick={() => set(region === k ? '' : k)}
        className={`flex-1 rounded-lg p-2 text-xs ${region === k ? 'bg-teal-800 text-white' : 'bg-teal-50 text-teal-900'}`}>{k}<b className="block">{pct(n, orders.length)}</b></button>)}</div>
      <div className="mt-4 max-h-52 space-y-3 overflow-auto pr-2 text-xs">
        {[...provinces].sort((a, b) => b[1] - a[1]).map(([k, n]) => <div key={k} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
          <span>{k}</span><div className="h-2 rounded bg-ink-50"><div className="h-full rounded bg-teal-600" style={{ width: `${100 * n / (totals.get(region) ?? orders.length)}%` }} /></div><b>{fmtNum(n)} đơn</b>
        </div>)}
      </div>
    </Card>
  </div>
}
