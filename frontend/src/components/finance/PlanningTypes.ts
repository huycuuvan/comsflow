import type { Channel } from '../../lib/types'

export type Scope = Channel | 'all'
export const scopes: Scope[] = ['all', 'tiktok', 'shopee', 'retail']
export type Panel = 'summary' | 'business' | 'actions' | 'insights'
export const labels = {
  gmv: 'GMV / Doanh thu', refund: 'Hoàn dự kiến', net: 'Doanh thu thuần',
  platform: 'Phí sàn sau hoàn', commission: 'Hoa hồng sàn', transaction: 'Phí giao dịch',
  shipping: 'Phí vận chuyển', affiliate: 'Hoa hồng liên kết', service: 'Dịch vụ & phí nhận tiền trước',
  other: 'Phí sàn khác', ads: 'ADS trước thuế', adsTax: 'Thuế ADS', adTotal: 'ADS gồm thuế',
  adjustment: 'Điều chỉnh kinh doanh', remaining: 'Còn lại sau sàn & ADS', cogs: 'Giá vốn',
  fixed: 'Định phí', variable: 'Biến phí & chi trực tiếp', tax: 'Thuế trừ thêm', profit: 'Lợi nhuận mục tiêu',
  expected: 'Lợi nhuận theo cơ cấu',
}
export type Metric = keyof typeof labels
export const platformKeys = ['commission', 'transaction', 'shipping', 'affiliate', 'service', 'other'] as const
export const inputs = ['refund', ...platformKeys, 'ads', 'adsTax', 'adjustment', 'cogs', 'fixed', 'variable', 'tax', 'profit'] as const
export type InputKey = typeof inputs[number]
export const costs: Metric[] = ['refund', 'platform', 'adTotal', 'cogs', 'fixed', 'variable', 'tax']
export const linkKeys = ['gmv', 'profit', 'platform', 'adTotal', 'cogs', 'fixed', 'variable'] as const
export type ActionLink = typeof linkKeys[number] | 'none'
export type Amounts = Partial<Record<Metric, number | null>>
export interface Draft {
  gmv: number
  values: Record<InputKey, number>
  rates: InputKey[]
  version: number
}
export interface Plan extends Draft { targets: Record<Metric, number> }
export type Activity = {
  title: string; owner: string; unit: string; target: number; done: number
  start: string; due: string; link: ActionLink; note: string; archived: boolean; version: number
}
export type Action = Activity & { item: string; history: (Activity & { at: string })[] }
export interface Report {
  actual: Amounts
  daily: Record<string, number>
  warnings: string[]
  coverage: Partial<Record<Channel, number>>
}
export interface Planning {
  days: number; elapsed: number; today: string
  plans: Partial<Record<Scope, Plan>>
  reports: Record<Scope, Report>
  actions: Action[]
}
export interface Context {
  month: string; scope: Scope; data: Planning; report: Report; plan?: Plan; url: string
  open: (tab: Panel) => void
}

export function emptyDraft(): Draft {
  return { version: 0, gmv: 0, values: Object.fromEntries(inputs.map((k) => [k, 0])) as Draft['values'], rates: [] }
}

// Basis points of GMV, rounded to a whole đồng as in the planning engine.
export function estimate(draft: Draft) {
  const { gmv, rates, values } = draft
  const amount = (k: InputKey) => rates.includes(k) ? Math.round(gmv * values[k] / 10000) : values[k]
  const platform = platformKeys.reduce((s, k) => s + amount(k), 0)
  const net = gmv - amount('refund')
  const adTotal = amount('ads') + amount('adsTax')
  const remaining = net - platform - adTotal + amount('adjustment')
  const expected = remaining - amount('cogs') - amount('fixed') - amount('variable') - amount('tax')
  return { net, platform, adTotal, remaining, expected, profit: amount('profit'), amount }
}

export const forecast = (value: number | null | undefined, data: Planning) =>
  value == null || !data.elapsed ? null : Math.round(value * data.days / data.elapsed)

export function actionState(a: Activity, today: string) {
  if (a.archived) return 'Lưu trữ'
  if (a.done >= a.target) return 'Hoàn thành'
  if (a.due < today) return 'Quá hạn'
  if (a.start > today) return 'Sắp tới'
  const elapsed = Date.parse(today) - Date.parse(a.start)
  const length = Date.parse(a.due) - Date.parse(a.start) + 86400000
  return a.done / a.target < elapsed / length ? 'Chậm tiến độ' : 'Đang thực hiện'
}

export function signals({ data, report, plan }: Context) {
  const notes: { text: string; tab: Panel; reason: string }[] = []
  if (plan) {
    const money = (n: number) => Math.round(n).toLocaleString('vi-VN') + ' ₫'
    for (const k of ['gmv', 'profit', ...costs] as Metric[]) {
      const actual = report.actual[k]
      if (actual == null) continue
      const target = plan.targets[k]
      const projected = forecast(actual, data)
      const cost = costs.includes(k)
      if (cost && actual > target) {
        notes.push({ text: labels[k], reason: 'Vượt hạn mức ' + money(actual - target), tab: 'business' })
      } else if (projected != null && (cost ? projected > target : projected < target)) {
        notes.push({ text: labels[k], reason: (data.elapsed === data.days ? 'Cuối kỳ ' : 'Dự kiến ') +
          (cost ? 'vượt ' : 'thiếu ') + money(Math.abs(projected - target)), tab: 'business' })
      }
    }
    if (plan.targets.expected < plan.targets.profit) notes.push({ text: 'Cơ cấu chi phí', reason: 'Cần giảm ' + money(plan.targets.profit - plan.targets.expected) + ' để đạt lợi nhuận mục tiêu.', tab: 'business' })
  }
  for (const a of data.actions) {
    const state = actionState(a, data.today)
    if (state === 'Quá hạn' || state === 'Chậm tiến độ') notes.push({
      text: a.title, reason: `${state} · ${a.owner} còn ${a.target - a.done} ${a.unit}`, tab: 'actions',
    })
  }
  return notes
}
