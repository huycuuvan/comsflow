import { fmtVnd } from '../../lib/format'

export const keys = ['platform', 'ads', 'cogs', 'ops', 'tax'] as const
export type Category = typeof keys[number]
export const names = { platform: 'Phí sàn', ads: 'Quảng cáo', cogs: 'Giá vốn', ops: 'Vận hành', tax: 'Dự phòng thuế' }
export const colors = { platform: '#126860', ads: '#ed793b', cogs: '#6095b6', ops: '#9a83c2', tax: '#b68a41' }
export type Money = number | null
export type Amounts = Record<Category, Money>
interface Totals extends Amounts {
  net: Money
  total: Money
  profit: Money
  perOrder: Money
  orders: Money
}
export interface FeeLine { order: string; amount: number; revenue: number }
export interface FeeGroup { name: string; amount: number; lines: FeeLine[] }
export interface Audit { groups: FeeGroup[]; shippingHigh: FeeLine[]; median: Money; review?: FeeGroup[] }
export interface Product extends Amounts { code: string; net: number; qty: number; orders: number; profit: Money }
export interface Campaign { name: string; code: string; from: string; to: string; partial: boolean; spend: number; gross: Money; orders: Money }
export interface CostReport {
  start: string
  end: string
  today: string
  totals: Totals
  previous: (Totals & { from: string; to: string }) | null
  plan: Record<Category, number> | null
  covered: number
  adsDays: number
  source: string
  adsWarnings?: string[]
  sources: { video?: number; live?: number }
  vat: Money
  daily: (Partial<Amounts> & { date: string; net?: number })[]
  feeAudit: Audit
  products: Product[]
  campaigns: Campaign[]
  audit: { family: string; costKey: string; unitCost: Money; shirts: number; rows: number; cogs: number; gmv: number; unmatched: boolean }[]
  allocation: { name: string; kind: string; amount: number }[]
}
export type Detail = { type: 'fee'; item: FeeGroup; source: string } | { type: 'product'; item: Product } | { type: 'campaign'; item: Campaign }
export interface CostProps { data: CostReport; open: (item: Detail) => void }
export const ratio = (v: Money | undefined, base: Money | undefined) => v != null && base != null && base > 0 ? v / base : null
export const compact = (v: number) => Intl.NumberFormat('vi-VN', { notation: 'compact', maximumFractionDigits: 1 }).format(v)
export const roas = (c: Campaign) => ratio(c.gross, c.spend)
export const multiple = (v: Money) => v == null ? '—' : v.toLocaleString('vi-VN', { maximumFractionDigits: 2 }) + '×'

export interface Finding {
  title: string
  text: string
  value: Money
  level: 'Ưu tiên' | 'Theo dõi' | 'Thiếu dữ liệu'
  tab: number
  detail?: Detail
}

export function findings(d: CostReport) {
  const alerts: Finding[] = []
  const { totals: t, feeAudit: f, previous: prev } = d
  const gap = f.groups.find(g => g.name === 'Chênh lệch chưa tách')
  if (gap && Math.abs(gap.amount) > d.covered) alerts.push({ title: 'Phí sàn chưa tách hết', value: gap.amount, level: 'Theo dõi',
    text: 'Đã nằm trong tổng phí sàn. Đối chiếu sao kê để xác định khoản phí hoặc điều chỉnh còn thiếu.', tab: 1,
    detail: { type: 'fee', item: gap, source: 'Phần chênh lệch trong phí sàn tạm tính' } })
  if (f.shippingHigh.length && f.median) {
    const baseline = f.median
    alerts.push({ title: `${f.shippingHigh.length} đơn có phí vận chuyển cao`,
      text: `Ít nhất gấp đôi trung vị ${fmtVnd(baseline)}. Kiểm tra cân nặng, hoàn hàng và trợ giá.`,
      level: 'Ưu tiên', tab: 1, value: f.shippingHigh.reduce((n, l) => n + l.amount - baseline, 0),
      detail: { type: 'fee', source: 'So với trung vị phí vận chuyển trong kỳ', item: { name: 'Vận chuyển cao', lines: f.shippingHigh, amount: f.shippingHigh.reduce((n, l) => n + l.amount, 0) } } })
  }
  for (const key of keys) {
    const now = t[key]
    if (now == null) continue
    const target = d.plan?.[key]
    if (target != null && now > target) {
      alerts.push({ title: names[key] + ' vượt kế hoạch tháng', value: now - target, level: 'Ưu tiên',
        text: `Đã ghi nhận ${fmtVnd(now)} trên ngân sách tháng ${fmtVnd(target)}. Soát lại các khoản lớn.`, tab: 0 })
    }
    const current = ratio(now, t.net)
    const prior = ratio(prev?.[key], prev?.net)
    if (current != null && prior != null && current - prior >= 0.02 && t.net) {
      alerts.push({ title: `Tỷ trọng ${names[key].toLowerCase()} tăng ${((current - prior) * 100).toFixed(1).replace('.', ',')} điểm %`,
        text: 'Chênh lệch ước tính nếu giữ tỷ lệ chi phí trên doanh thu thuần như kỳ trước. Xem lại cơ cấu đơn và đơn giá.',
        value: Math.round((current - prior) * t.net), level: 'Theo dõi', tab: { platform: 1, ads: 2, cogs: 3, ops: 0, tax: 0 }[key] })
    }
  }
  for (const c of d.campaigns) {
    if (c.gross != null && c.spend > c.gross) alerts.push({
      title: c.name, text: 'Chi phí VIDEO trước thuế cao hơn doanh thu quảng cáo ghi nhận. Kiểm tra phân bổ và nội dung trước khi điều chỉnh.',
      value: c.spend - c.gross, level: 'Ưu tiên', tab: 2, detail: { type: 'campaign', item: c },
    })
  }
  for (const p of d.products) {
    if (p.profit != null && p.profit < 0) alerts.push({ title: p.code + ' đang lỗ sau phân bổ',
      value: -p.profit, text: 'Xem tỷ trọng giá vốn, phí sàn và ADS phân bổ trước khi thay đổi giá bán.',
      level: 'Ưu tiên', tab: 3, detail: { type: 'product', item: p } })
  }
  if (d.covered < d.daily.length) alerts.push({ title: 'Thiếu ngày giao dịch', text: `Có dữ liệu ${d.covered}/${d.daily.length} ngày. Kiểm tra kết nối của shop.`,
    value: null, level: 'Thiếu dữ liệu', tab: 1 })
  if (d.covered) {
    for (const key of ['ads', 'cogs', 'ops'] as const) {
      if (t[key] == null) alerts.push({ title: 'Chưa đủ dữ liệu ' + names[key].toLowerCase(),
        text: { ads: 'Kiểm tra nguồn VIDEO, LIVE và số ngày được ghi nhận.', cogs: 'Kiểm tra mã hàng và các combo chưa khớp giá vốn.', ops: 'Rà soát các khoản chưa đủ căn cứ phân bổ.' }[key],
        value: null, level: 'Thiếu dữ liệu', tab: { ads: 2, cogs: 3, ops: 0 }[key] })
    }
  }
  return alerts
}
