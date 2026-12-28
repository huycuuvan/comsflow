import { fmtPct } from '../../lib/format'

type Money = number | null
export type Totals = {
  orders: number; canceledOrders: number; returnedOrders: number; review: number; days: number; span: number
  gross: number; gmv: number; returnedRevenue: number; returnReserve: number; net: number
  fees: number; fixedFee: number; service: number; transaction: number; shipping: number
  adsActual: Money; adsBeforeTax: Money; adsVat: Money; remaining: Money; agency: number; cogs: Money
  rawCost: Money; fixed: number; variable: number; ops: number; profit: Money; missingCostLines: number
}
export type Line = { code: string; color: string; size: string; variant: string; qty: number; back: number; combo: boolean; gross: number; net?: number }
type Amounts = { net: number; fees: number; ads: Money; agency: number; ops: number; cogs: Money; profit: Money }
export type Order = Partial<Amounts> & {
  order: string; date: string; hour: number | null; province: string; status: string; canceled: boolean
  qty: number; back: number; refund: number; returns: string; review: boolean; missing: boolean
  lines: Line[]; gross: number; fees: number; fixedFee: number; service: number; transaction: number; shipping: number
}
export type Campaign = {
  name: string; code: string; from: string; to: string; spend: number; views: Money; clicks: Money; cart: Money
  conversions: Money; sold: Money; sales: Money; direct: Money
}
export type Product = Amounts & { code: string; qty: number; orders: number; previous: Money }
export type Report = {
  total: Totals; warnings: string[]; combos: number; periods: { from: string; to: string; spend: number }[]
  orders: Order[]; daily: (Amounts & { date: string; orders: number; canceled: number })[]
  products: Product[]; campaigns: Campaign[]; targets: Record<string, number> | null
}
export type DashboardProps = { data: Report; select: (code: string) => void }
export const productName = (code: string) => code === 'UNKNOWN' ? 'Chưa rõ mã' : code
export const pct = (v: Money, base: Money) => v == null || !base ? '—' : fmtPct(v / base)
export const fees = { fixedFee: 'Phí cố định', service: 'Dịch vụ', transaction: 'Xử lý giao dịch', shipping: 'Vận chuyển trả hàng' } as const
export const feeKeys = Object.keys(fees) as (keyof typeof fees)[]
export const colors = ['#10766c', '#f97342', '#4574aa', '#db9f35', '#7559ad']
export const costParts = (t: Totals) => [
  ['Phí sàn', t.fees], ['Quảng cáo', t.adsActual], ['Giá vốn', t.cogs], ['Agency', t.agency], ['Nội bộ', t.ops],
].map(([name, value], i) => ({ name: name as string, value: value as Money, color: colors[i] }))
export function abnormal(orders: Order[]) {
  const rows = orders.filter(o => !o.canceled && o.gross > o.refund)
  const ratios = rows.map(o => o.fees / (o.gross - o.refund)).sort((a, b) => a - b)
  const n = ratios.length
  const median = n ? (ratios[Math.floor(n / 2)] + ratios[Math.floor((n - 1) / 2)]) / 2 : 0
  return orders.filter(o => !o.canceled && o.fees > 0 && (o.gross <= o.refund || (n >= 3 && o.fees > 1.5 * median * (o.gross - o.refund))))
}
