type Amounts = Record<string, number>
export interface FeeEntry {
  order_id: string
  date: string
  revenue: number
  shipping: number
  shippingParts: Amounts
  adjustment: number
  adjustments: Amounts
  fees: Amounts
}
export interface Transaction extends Omit<FeeEntry, 'adjustments' | 'fees'> {
  type: string
  transactionId: string
  adsParts?: Amounts
  adjustmentLabel: string | null
  settlement: number
  fee: number
  fees: { name: string; amount: number }[]
}
export type Kind = 'order' | 'ads' | 'adjustment' | 'unknown' | 'review' | 'taxRefund' | 'excluded'
export interface Costs {
  cogs: number | null
  fixed: number | null
  variable: number | null
  ads: number | null
}
export type Part = [string, number | null]
export interface Report {
  revenue: number
  platform: number
  ads: number | null
  adjustment: number
  tax?: number
  cogs: number | null
  fixed: number | null
  variable: number | null
  ledger: FeeEntry[]
  /** Totals worked out by the server, whose order lines are asked for when a drawer opens. */
  sections?: ServerSections
  revenueParts: Part[]
  adParts: Part[]
  expenseParts: Part[]
}

export function totals(r: Report) {
  const fees = r.ads == null ? null : r.platform + r.ads
  const remaining = fees == null ? null : r.revenue - fees + r.adjustment
  const operations = r.fixed == null || r.variable == null ? null : r.fixed + r.variable
  const profit = remaining == null || operations == null || r.cogs == null ? null : remaining - operations - r.cogs - (r.tax ?? 0)
  return { fees, remaining, operations, profit, margin: profit == null || r.revenue <= 0 ? null : profit / r.revenue }
}

export function classify(row: Transaction): Kind {
  if (row.type === 'ORDER') return 'order'
  if (row.type === 'GMV_PAYMENT_FOR_ADS') return 'ads'
  if (row.type === 'OTHER_ADJUSTMENT') return 'review'
  return row.adjustmentLabel ? 'adjustment' : 'unknown'
}

const sum = (values: Amounts) => Object.values(values).reduce((a, b) => a + b, 0)

// Signed components describe their parent. Only parent amounts enter the P&L.
export function fromStatement(rows: Transaction[], costs: Costs, mapping: Record<number, Kind>) {
  const ledger: FeeEntry[] = []
  const embedded: Amounts = {}
  let sales = 0, refunds = 0, directAds = 0, adjustment = 0, platform = 0, net = 0
  for (const [index, row] of rows.entries()) {
    const kind = mapping[index] ?? classify(row)
    if (kind === 'unknown') return null
    if (kind === 'excluded') continue
    net += row.settlement
    if (kind === 'ads') {
      directAds -= row.settlement
      continue
    }
    if (kind === 'adjustment' || kind === 'taxRefund' || kind === 'review') {
      if (kind === 'taxRefund' && row.settlement <= 0) return null
      const label = kind === 'taxRefund' ? 'Hoàn tiền sau điều chỉnh thuế' :
        kind === 'review' ? 'Điều chỉnh chưa xác định' :
        kind === mapping[index] ? 'Điều chỉnh đã xác nhận' : row.adjustmentLabel || 'Điều chỉnh khác'
      adjustment += row.settlement
      ledger.push({ order_id: row.order_id, date: row.date, revenue: 0, shipping: 0, shippingParts: {}, fees: {},
        adjustment: row.settlement, adjustments: { [label]: row.settlement } })
      continue
    }
    const ads = row.adsParts ?? {}
    if (row.settlement !== row.revenue + row.shipping + row.fee + row.adjustment + sum(ads)) return null
    for (const [name, value] of Object.entries(ads)) embedded[name] = (embedded[name] ?? 0) + value
    if (row.revenue >= 0) sales += row.revenue
    else refunds += row.revenue
    const fees: Amounts = Object.create(null)
    for (const f of row.fees) fees[f.name] = (fees[f.name] ?? 0) + f.amount
    const other = row.fee - sum(fees)
    if (other) fees['Phí và thuế chưa tách'] = other
    platform -= row.shipping + row.fee
    adjustment += row.adjustment
    ledger.push({ ...row, fees, adjustments: row.adjustment ? { 'Điều chỉnh chưa tách': row.adjustment } : {} })
  }
  const withheldAds = directAds - sum(embedded)
  const report: Report = {
    ...costs, revenue: sales + refunds, revenueParts: [['Doanh thu sau giảm giá', sales], ['Hoàn tiền', refunds]],
    platform, ledger, adjustment, ads: costs.ads == null ? null : withheldAds + costs.ads,
    adParts: [['Thanh toán ADS từ doanh thu', -directAds], ...Object.entries(embedded),
      ['ADS ngoài sàn gồm thuế', costs.ads == null ? null : -costs.ads]],
    expenseParts: [],
  }
  if (net !== report.revenue - platform - withheldAds + adjustment) return null
  return { report, withheldAds, net }
}

type Order = { order: string; date: string; revenue: number }
export type ChargeLine = Order & { amount: number; high: boolean }
export type Charge = {
  group: 'fee' | 'shipping' | 'adjust'
  name: string
  amount: number
  count: number
  plus: number
  minus: number
  /** Absent for a period report: the drawer asks the server for them page by page. */
  lines?: ChargeLine[]
  flagged: number
  baseline: number | null
}
export type ServerSections = {
  regular: Charge[]; affiliate: Charge[]; shippingParts: Charge[]; adjustmentParts: Charge[]; review: Charge[]; alerts: Charge[]
  commission: number; feeTotal: number; freight: number; adjustment: number; rows: number
}
const affiliateNames = ['Hoa hồng liên kết', 'Hoa hồng quảng cáo liên kết', 'Hoa hồng đối tác', 'Hoa hồng quảng cáo đối tác',
  'Tạm giữ hoa hồng liên kết', 'Hoàn tạm giữ hoa hồng liên kết', 'Phí tiếp thị liên kết bên ngoài']
const pending = (name: string) => name.includes('chưa tách') || name.includes('chưa xác định')

export function feeSections(ledger: FeeEntry[], platform: number) {
  const orders = new Map<string, Order>()
  const fees = new Map<string, Map<Order, number>>()
  const shipping = new Map<string, Map<Order, number>>()
  const adjustments = new Map<string, Map<Order, number>>()
  let freight = 0
  ledger.forEach(row => {
    const order = orders.get(row.order_id) ?? { order: row.order_id, date: row.date, revenue: 0 }
    if (row.order_id) orders.set(row.order_id, order)
    order.date ||= row.date
    order.revenue += row.revenue
    const add = (target: typeof fees, name: string, value: number) => {
      if (!value) return
      const entries = target.get(name) ?? new Map<Order, number>()
      // Preserve opposite unresolved lines even when they share an order.
      if (pending(name)) entries.set({ ...order, revenue: row.revenue }, value)
      else entries.set(order, (entries.get(order) ?? 0) + value)
      target.set(name, entries)
    }
    for (const [key, value] of Object.entries(row.fees)) add(fees, key, value)
    for (const [key, value] of Object.entries(row.shippingParts)) add(shipping, key, value)
    add(shipping, 'Vận chuyển chưa tách', row.shipping - sum(row.shippingParts))
    freight += row.shipping
    for (const [key, value] of Object.entries(row.adjustments)) add(adjustments, key, value)
    add(adjustments, 'Điều chỉnh chưa tách', row.adjustment - sum(row.adjustments))
  })

  function charges(groups: typeof fees, group: Charge['group'], monitor = false): Charge[] {
    return Array.from(groups, ([name, entries]) => {
      const lines = Array.from(entries, ([order, amount]) => ({ ...order, amount, high: false }))
        .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))
      const rates = monitor && !pending(name) ? lines
        .filter(l => l.order && l.amount < 0 && l.revenue > 0)
        .map(l => -l.amount / l.revenue).sort((a, b) => a - b) : []
      const m = Math.floor(rates.length / 2)
      const baseline = rates.length < 5 ? null : (rates[m] + rates[rates.length - m - 1]) / 2
      let flagged = 0
      if (baseline != null) for (const l of lines) {
        if (l.order && l.revenue > 0 && -l.amount / l.revenue >= 2 * baseline) {
          l.high = true
          flagged++
        }
      }
      return { group, name, lines, flagged, baseline, count: lines.length, amount: lines.reduce((n, l) => n + l.amount, 0),
        plus: lines.reduce((n, l) => n + Math.max(l.amount, 0), 0), minus: lines.reduce((n, l) => n + Math.min(l.amount, 0), 0) }
    })
  }
  const all = charges(fees, 'fee', true)
  const affiliate = all.filter(c => affiliateNames.includes(c.name))
  const shippingParts = charges(shipping, 'shipping', true)
  const adjustmentParts = charges(adjustments, 'adjust')
  return {
    regular: all.filter(c => !affiliateNames.includes(c.name)), affiliate, freight, shippingParts,
    commission: affiliate.reduce((n, c) => n + c.amount, 0),
    adjustmentParts,
    review: [...all, ...shippingParts, ...adjustmentParts].filter(c => pending(c.name)),
    difference: Math.round(-platform) - freight - all.reduce((n, c) => n + c.amount, 0),
    alerts: [...all, ...shippingParts].filter(c => c.flagged).sort((a, b) => b.flagged - a.flagged),
  }
}
