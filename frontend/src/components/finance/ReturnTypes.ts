import { fmtNum } from '../../lib/format'

export const kinds = {
  return_with_goods: 'Trả hàng & hoàn tiền', regular_refund: 'Chỉ hoàn tiền', sample_refund: 'Hàng mẫu',
  failed: 'Giao thất bại', redelivered: 'Phát lại thành công', cancel: 'Đơn hủy', verify: 'Chưa rõ tình trạng giao',
}
export type Kind = keyof typeof kinds
export type Basis = 'placed' | 'event'
export type Dimension = 'day' | 'delivered' | 'resolved' | 'code' | 'variant' | 'carrier' | 'province'
export type Line = { code: string; name: string; seller: string; sku: string; image: string; qty: number | null; codeMatched?: boolean; variantMatched?: boolean; color?: string; size?: string; matchIssue?: string; soldSku?: string }
export type Entry = {
  shop: string; shopName: string; order: string; request?: string; day: string; event: string | null; placed: string | null
  customerName?: string; recipient?: string; customerRef?: number; refusal?: boolean
  kind: Kind; reason: string; status: string; actor: string; lines: Line[]; matched: boolean; partial: boolean
  region: string | null; province: string | null; carrier: string; fallback?: boolean; refund?: number | null
  inRate: boolean; rateIssue?: string; rejected?: boolean; withdrawn?: boolean; paid?: boolean; received?: boolean; awaiting?: boolean; overdue?: boolean; expected?: string
  loss?: number | null; missingCost?: boolean; conflict?: boolean; review?: string; checked?: boolean; noReturn?: boolean; carrierMatched?: boolean
}
export type ProductBase = { code: string; color: string; size: string; delivered: number }
export type HistoryItem = { order: string; day: string; codes: string[]; delivered: boolean }
export type Shop = { id: string; name: string; ok: boolean; issue?: string; totals: Partial<Record<Dimension, Record<string, number>>>; productBases?: ProductBase[] }
export type Report = { from: string; to: string; basis: Basis; at: string; through?: string; missingDates: number; shops: Shop[]; rows: Entry[]; customers?: { ref: number; history: HistoryItem[] }[] }
export type Detail = { title: string; rows: Entry[]; history?: HistoryItem[] }
export type View = { data: Report; rows: Entry[]; open: (detail: Detail) => void }
export const colors = ['#10786e', '#f38741', '#6077bc', '#ce5566', '#51b5ac', '#9aa8bc']
export const actors: Record<string, string> = { SELLER: 'Shop hủy', BUYER: 'Khách hủy', SYSTEM: 'Hệ thống hủy', OPERATOR: 'Sàn hủy' }
export const isRefund = (r: Entry) => ['return_with_goods', 'regular_refund', 'sample_refund'].includes(r.kind)
export const affected = (r: Entry) => r.inRate && !r.rateIssue
export const orderKey = (r: Entry) => JSON.stringify([r.shop, r.order])
export function resolvedDeliveries(rows: Entry[]) {
  const pending = new Set(rows.filter(r => r.kind === 'failed' && r.order).map(orderKey))
  return rows.filter(r => r.kind === 'redelivered' && !pending.has(orderKey(r)))
}
export const orderCount = (rows: Entry[]) => new Set(rows.filter(r => r.order).map(orderKey)).size
export const caption = (rows: Entry[]) => fmtNum(orderCount(rows)) + ' đơn · ' + fmtNum(rows.length) + ' lượt'
export const state = (r: Entry) => {
  if (r.conflict || r.kind === 'verify') return 'Cần đối chiếu'
  if (r.withdrawn) return 'Đã rút yêu cầu'
  if (r.rejected) return 'Bị từ chối'
  if (r.kind === 'redelivered') return kinds.redelivered
  if (r.kind === 'cancel') return r.partial ? 'Hủy một phần' : 'Hủy toàn đơn'
  if (r.paid) return r.partial ? 'Đã hoàn một phần' : 'Đã hoàn tiền'
  if (r.review === 'platform_approved') return 'Đã duyệt'
  if (r.received) return 'Đã về kho'
  if (r.overdue) return 'Quá hạn về kho'
  if (r.awaiting) return 'Chờ về kho'
  return r.status || 'Cần xác minh'
}
export const refused = (r: Entry) => r.kind === 'failed' && r.refusal === true
export const buyerLabel = (r: Entry) => r.customerName || (r.recipient ? 'Người nhận · ' + r.recipient : '')
export const lookup = (s: string) => s.toLocaleLowerCase('vi').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd')
export const locationName = (r: Entry) => r.province || 'Chưa rõ tỉnh'
export function group(rows: Entry[], key: (r: Entry) => string) {
  const groups = new Map<string, Entry[]>()
  for (const row of rows) {
    const label = key(row) || 'Chưa xác định'
    const list = groups.get(label) ?? []
    list.push(row)
    groups.set(label, list)
  }
  return [...groups].map(([name, list]) => ({ name, rows: list })).sort((a, b) => b.rows.length - a.rows.length)
}

// A rate compares unique orders placed in the same cohort. Unlinked requests have no reliable denominator.
export function denominator(data: Report, dimension: Dimension = 'day', key?: string) {
  if (data.basis !== 'placed' || !data.shops.length || data.shops.some(s => !s.ok)) return null
  return data.shops.reduce((n, shop) => n + (key
    ? shop.totals[dimension]?.[key] ?? 0
    : Object.values(shop.totals[dimension] ?? {}).reduce((sum, v) => sum + v, 0)), 0)
}

export const metrics = {
  delivered: { title: 'Trả / hoàn tiền', base: 'đơn giao thành công', matches: isRefund },
  resolved: { title: 'Giao thất bại', base: 'đơn có kết quả giao', matches: (r: Entry) => r.kind === 'failed' },
  day: { title: 'Hủy ngang', base: 'đơn đặt', matches: (r: Entry) => r.kind === 'cancel' },
}
export type Metric = keyof typeof metrics
// A logistics case says nothing about refund coverage. Never infer zero refunds
// for a shop that has deliveries but no verified after-delivery requests.
export function refundSourceMissing(data: Report) {
  const observed = new Set(data.rows.filter(r => isRefund(r) && r.matched && affected(r)).map(r => r.shop))
  return data.shops.some(s => Object.keys(s.totals.delivered ?? {}).length > 0 && !observed.has(s.id))
}

export function affectedRateAvailable(data: Report) {
  return metricSummary(data, 'delivered').ratio != null
    && !data.rows.some(r => r.kind === 'verify' || !r.matched || r.conflict)
}

export function metricSummary(data: Report, metric: Metric) {
  const { title, base, matches } = metrics[metric]
  const rows = data.rows.filter(r => affected(r) && matches(r))
  const refund = metric === 'delivered'
  const available = rows.length > 0 || (!refund && data.shops.some(s => s.ok))
  const uncertain = data.missingDates > 0 || (refund && refundSourceMissing(data))
    || data.rows.some(r => (matches(r) && (!r.matched || r.conflict || r.rateIssue)) || (!refund && r.kind === 'verify'))
  const count = available ? orderCount(rows) : null
  const ratio = available && !uncertain ? rate(data, rows, metric) : null
  const total = denominator(data, metric)
  const note = data.basis === 'event' ? fmtNum(rows.length) + ' lượt phát sinh'
    : !available || uncertain || total == null ? 'Chưa đủ dữ liệu' : fmtNum(total) + ' ' + base
  return { title, rows, count, ratio, note }
}
export function rate(data: Report, rows: Entry[], dim?: Dimension, key?: string) {
  const base = denominator(data, dim, key)
  if (!base || rows.some(r => !r.matched || !r.order || r.rateIssue || r.conflict || (dim === 'carrier' && r.carrierMatched === false))) return null
  const count = orderCount(rows)
  return count <= base ? count / base : null
}
export function total(rows: Entry[], field: 'refund' | 'loss') {
  const values = rows.flatMap(r => r[field] == null ? [] : [r[field]])
  return values.length ? values.reduce((n, v) => n + v, 0) : null
}
