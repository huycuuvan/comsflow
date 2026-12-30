import { fmtPct } from '../../lib/format'

export const signals = {
  surge: ['Bứt phá', 'Tăng từ 30%', 'bg-teal-100 text-teal-900', 'Kiểm tra tồn kho và khả năng bổ sung hàng.'],
  up: ['Tăng trưởng', 'Tăng 10% đến dưới 30%', 'bg-emerald-50 text-emerald-800', 'Ưu tiên các biến thể có nhiều đơn.'],
  steady: ['Chững lại', 'Biến động dưới 10%', 'bg-amber-50 text-amber-800', 'Thử đổi nội dung bán hàng và theo dõi thêm.'],
  down: ['Suy giảm', 'Giảm 10% đến dưới 30%', 'bg-orange-50 text-orange-800', 'Soát giá bán, khuyến mãi và hàng có sẵn.'],
  drop: ['Giảm mạnh', 'Giảm từ 30%, vẫn có bán', 'bg-rose-50 text-rose-800', 'Kiểm tra các biến thể thiếu hàng trước khi giảm sản xuất.'],
  new: ['Mã mới', 'Chỉ bán trong kỳ này', 'bg-sky-50 text-sky-800', 'Theo dõi thêm trước khi tăng sản lượng.'],
  stopped: ['Ngừng bán', 'Chỉ bán trong kỳ trước', 'bg-rose-100 text-rose-900', 'Kiểm tra tồn kho và trạng thái niêm yết của mã.'],
  pending: ['Chưa đánh giá', 'Cần đủ kỳ, mã và số lượng', 'bg-ink-50 text-ink-600', 'Kiểm tra nguồn dữ liệu và mã sản phẩm.'],
} as const

export type Signal = keyof typeof signals
export interface OrderDay {
  date: string
  orders: number | null
  qty: number | null
  shirts: number | null
  gmv: number | null
}
export interface OrderProduct {
  code: string
  qty: number
  previous: number
  orders: number
  growth: number | null
  status: Signal
  byDay: Record<string, number>
  colors: Record<string, number>
  sizes: Record<string, number>
  revenue: number | null
  cogs: number | null
  profit: number | null
  lines: { date: string; order: string; sku: string; qty: number; revenue: number }[]
}
export interface OrderReport {
  daily: OrderDay[]
  products: OrderProduct[]
  covered: number
  previousCovered: number
  previousFrom: string
  comparable: boolean
  inProgress: boolean
  history: string[]
  missingIds: number
  missingQtyCodes: number
}
export interface OrderProps {
  data: OrderReport
  open: (product: OrderProduct) => void
}

export const average = (n: number, days: number) => days
  ? (n / days).toLocaleString('vi-VN', { maximumFractionDigits: 2 }) : '—'
export const change = (p: OrderProduct) => (p.growth != null && p.growth > 0 ? '+' : '') + fmtPct(p.growth)
export const palette = ['#126c65', '#ed793b', '#59b7a0', '#487995', '#e5b450', '#c5d5d7']

export interface SaleLine {
  key: string
  sku: string
  seller: string
  color: string
  size: string
  style: string
  combo: boolean
  qty: number
  shirts: number | null
}
export interface PlacedOrder {
  id: string
  shop: string
  day: string
  province: string | null
  region: 'Bắc' | 'Trung' | 'Nam' | null
  status: string
  lines: SaleLine[]
}
export interface SaleProduct { key: string; code: string; name: string; image: string; previous: number }
export interface OrderStats {
  shops: { id: string; name: string }[]
  disconnected: number
  at: string
  saved?: boolean
  through?: string
  compare: boolean
  today: boolean
  products: SaleProduct[]
  orders: PlacedOrder[]
  excluded: Record<string, number>
}
export type Sold = SaleLine & { order: PlacedOrder }
export const soldQty = (rows: SaleLine[]) => rows.reduce((n, row) => n + row.qty, 0)
export const shirtQty = (rows: SaleLine[]) => rows.some(row => row.shirts == null)
  ? null : rows.reduce((n, row) => n + (row.shirts ?? 0), 0)

export function rankProducts(products: SaleProduct[], orders: PlacedOrder[]) {
  const grouped = new Map<string, Sold[]>()
  for (const order of orders) for (const line of order.lines) {
    const list = grouped.get(line.key) ?? []
    list.push({ ...line, order })
    grouped.set(line.key, list)
  }
  return products.flatMap(p => {
    const lines = grouped.get(p.key)
    return lines ? [{ ...p, lines, qty: soldQty(lines), shirts: shirtQty(lines),
      count: new Set(lines.map(l => l.order)).size }] : []
  }).sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'vi'))
}
