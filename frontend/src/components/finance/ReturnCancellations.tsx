import { Breakdown, Metrics, RateHeader, Trend } from './ReturnOverview'
import { Ranking } from './ReturnRefunds'
import { actors, affected, type View } from './ReturnTypes'

export default function ReturnCancellations({ data, rows: all, open }: View) {
  const rows = all.filter(affected)
  const partial = all.filter(r => r.partial)
  return <>
    <RateHeader data={data} metric="day" open={open}>
      Tính trên tất cả đơn đặt trong kỳ. Chỉ tính đơn hủy toàn bộ trước khi bàn giao cho đơn vị vận chuyển.
    </RateHeader>
    {!!partial.length && <button className="text-xs font-medium text-teal-800 underline"
      onClick={() => open({ title: 'Hủy một phần', rows: partial })}>Xem {partial.length} lượt hủy một phần ngoài tỷ lệ ↗</button>}
    <Metrics open={open} items={[
      ['Khách hủy', rows.filter(r => r.actor === 'BUYER')],
      ['Shop hủy', rows.filter(r => r.actor === 'SELLER')],
      ['Sàn / hệ thống', rows.filter(r => ['SYSTEM', 'OPERATOR'].includes(r.actor))],
      ['Chưa rõ bên hủy', rows.filter(r => !actors[r.actor])],
    ]} />
    <div className="grid gap-4 xl:grid-cols-2">
      <Trend data={data} rows={rows} open={open} metric="day" />
      <Breakdown title="Bên thực hiện hủy" rows={rows} by={r => actors[r.actor]} open={open} />
      <Ranking title="Lý do hủy" rows={rows} by={r => r.reason} open={open} />
      <Ranking title="Thời gian từ đặt đến hủy" rows={rows} by={r => {
        if (!r.placed || !r.event || r.event < r.placed) return 'Chưa đủ ngày'
        const days = (Date.parse(r.event) - Date.parse(r.placed)) / 86400000
        return !days ? 'Trong ngày đặt' : days === 1 ? 'Ngày kế tiếp' : days <= 3 ? 'Sau 2–3 ngày' : 'Sau hơn 3 ngày'
      }} open={open} />
    </div>
    <p className="text-xs text-ink-500">Biểu đồ chỉ tính hủy ngang. Danh sách tra cứu bên dưới bao gồm cả các lượt hủy một phần nếu có.</p>
  </>
}
