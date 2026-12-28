import { CHANNEL_LABEL, fmtVnd } from '../../lib/format'

export type Values = Record<string, string | number>
export type AllSettings = Record<string, Values>

export type FieldDef = { key: string; label: string; help: string } & (
  | { type: 'number'; unit: string; max?: number }
  | { type: 'select'; options: [string, string][] }
)

const TIKTOK: FieldDef[] = [
  { key: 'returnRate', label: 'Tỷ lệ hoàn dự phòng', type: 'number', unit: '%', max: 100, help: 'Phần GMV, khoản quyết toán và giá vốn được giả định sẽ bị hoàn. Nhập 5 để trừ dự phòng 5%.' },
  { key: 'opsRate', label: 'Phí vận hành (TSP)', type: 'number', unit: '%', max: 100, help: 'Tỷ lệ phí vận hành tính trên GMV sau hoàn.' },
  { key: 'adsVat', label: 'VAT của ADS', type: 'number', unit: '%', max: 100, help: 'Cộng thêm vào ADS gốc để ra ADS thực chi. Để 0 nếu số ADS nhập vào đã gồm VAT.' },
  { key: 'adsTotal', label: 'Tổng ADS nhập tay', type: 'number', unit: '₫', help: 'Tổng chi quảng cáo của kỳ được chia cho các ngày khi chọn nguồn nhập tay.' },
  { key: 'allocation', label: 'Cách chia ADS cho các ngày', type: 'select', options: [['gmv', 'Theo GMV từng ngày'], ['equal', 'Chia đều mỗi ngày']], help: 'Áp dụng cho phần ADS không có số liệu theo ngày.' },
  { key: 'adsSource', label: 'Nguồn ADS', type: 'select', options: [['auto', 'Tự nhận nguồn đã có'], ['imported', 'Đủ cả VIDEO và LIVE'], ['video', 'Chỉ Video / chiến dịch'], ['live', 'Chỉ LIVE'], ['manual', 'Nhập tay']], help: 'Tự nhận dựa trên lịch sử dữ liệu. Chọn cả hai để ẩn lợi nhuận khi thiếu một nguồn. Ngày có chi phí 0 đồng vẫn được tính là có dữ liệu.' },
  { key: 'taxPolicyScope', label: 'Phạm vi áp dụng thuế bổ sung', type: 'select', options: [['auto', 'Tự động theo ngày hiệu lực'], ['all', 'Áp dụng cho mọi ngày'], ['off', 'Tắt']], help: 'Khoản thuế giả định 0,5% trên phí nền tảng. "Tự động" chỉ áp từ ngày chính sách có hiệu lực.' },
  { key: 'feeVatMode', label: 'Cách hiểu VAT trong phí', type: 'select', options: [['included', 'Phí đã gồm VAT'], ['excluded', 'Phí chưa gồm VAT']], help: 'Nếu phí đã gồm VAT, hệ thống chia 1,1 trước khi nhân 0,5%.' },
  { key: 'taxTreatment', label: 'Xử lý thuế bổ sung', type: 'select', options: [['settlement', 'Chỉ theo dõi, không trừ lợi nhuận'], ['reserve', 'Trừ vào lợi nhuận (dự phòng)']], help: 'Chọn trừ để giảm lợi nhuận ngay hoặc chỉ theo dõi riêng.' },
]

const SHOPEE: FieldDef[] = [
  { key: 'returnRate', label: 'Tỷ lệ hoàn dự phòng', type: 'number', unit: '%', max: 100, help: 'Phần doanh thu được giả định sẽ bị hoàn, trừ ra khỏi doanh thu sau hoàn.' },
  { key: 'agencyRate', label: 'Phí agency', type: 'number', unit: '%', max: 100, help: 'Tỷ lệ phí agency/đối tác. Để 0 nếu không dùng agency.' },
  { key: 'agencyBase', label: 'Cơ sở tính agency', type: 'select', options: [['net-sales', 'Doanh thu sau hoàn dự phòng'], ['post-fees', 'Doanh thu sau hoàn và sau phí sàn']], help: 'Agency tính trên doanh thu nào; "sau phí sàn" không bao giờ âm.' },
  { key: 'returnCostRecovery', label: 'Thu hồi giá vốn hàng hoàn', type: 'number', unit: '%', max: 100, help: '100 nghĩa là hàng hoàn nhập lại kho đủ, giá vốn hàng hoàn được trừ ngược 100%.' },
  { key: 'adsVatRate', label: 'VAT của ADS Shopee', type: 'number', unit: '%', max: 100, help: 'Cộng thêm vào ADS để ra ADS thực chi.' },
]

const SHARED: FieldDef[] = [
  { key: 'tiktokExpenseShare', label: 'Phần chi phí chung chia cho TikTok', type: 'number', unit: '%', max: 100, help: 'Chỉ áp cho khoản chi kiểu cũ "Tất cả kênh": TikTok nhận tỷ lệ này, Shopee nhận phần còn lại, Bán lẻ không nhận. Khoản chi mới nên đặt tỷ lệ riêng từng kênh.' },
]

export const formulas = { tiktok: TIKTOK, shopee: SHOPEE, shared: SHARED }
export type Formula = keyof typeof formulas
export const groups = { tiktok: 'TikTok Shop', shopee: 'Shopee', shared: 'Chi phí chung', finance_alerts: 'Cảnh báo' }
export const severityLabels = { info: 'Thông tin', warning: 'Cảnh báo', danger: 'Nghiêm trọng' }
export const metrics = {
  ads: 'Chi phí quảng cáo', cogs: 'Giá vốn hàng hóa', fees: 'Phí sàn', ops: 'Chi phí vận hành',
  margin: 'Biên lợi nhuận ròng', refund: 'Tỷ lệ hoàn thực tế',
}
export type Metric = keyof typeof metrics
export const keys = Object.keys(metrics) as Metric[]
export type Channel = 'tiktok' | 'shopee' | 'retail'
export type Rule = { enabled: boolean; threshold: number; channels: Channel[]; severity: keyof typeof severityLabels }
export type Checks = {
  rules: Record<Metric, Rule>
  results: { metric: Metric; channel: Channel; value: number | null; reason: string; triggered: boolean }[]
}
export type Listing = {
  ready: boolean
  shops: { shop_id: string; name: string; region: string; enabled: boolean; linked: boolean; counts_sales: boolean }[]
  link_expires_at: string | null
}
export type FileLog = { imports: { kind: string; created_at: string; rows_total: number; period_start: string; period_end: string }[] }

export const decimal = (v: number) => v.toLocaleString('vi-VN', { maximumFractionDigits: 4 })
export const validPercent = (s: string) => /^\d+(?:[.,]\d+)?$/.test(s.trim()) && Number(s.replace(',', '.')) <= 100
export function displayValue(group: keyof typeof groups, key: string, v: number | string | Rule | undefined) {
  if (v == null) return 'Chưa ghi nhận'
  if (typeof v === 'object') return [v.enabled ? 'Bật' : 'Tắt', (key === 'margin' ? '< ' : '> ') + decimal(v.threshold) + '%',
    severityLabels[v.severity], v.channels.map(c => CHANNEL_LABEL[c]).join(', ')].join(' · ')
  const field = group !== 'finance_alerts' ? formulas[group].find(f => f.key === key) : null
  if (!field) return String(v)
  if (field.type === 'select') return field.options.find(([id]) => id === v)?.[1] ?? String(v)
  return field.unit === '%' ? decimal(Number(v)) + '%' : fmtVnd(Number(v))
}
