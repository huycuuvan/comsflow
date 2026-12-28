import { fmtVnd, fmtPct } from '../../lib/format'
import { cogsGroups, cogsTotals, lowMargin, type CogsPanel } from '../costs-model'
import { Card, Empty } from '../ui'

export default function CogsInsights({ rows, inspect }: CogsPanel) {
  const { pending } = cogsTotals(rows)
  const groups = cogsGroups(pending, 'reason').sort((a, b) => b.net - a.net)
  const low = cogsGroups(rows, 'code').filter(lowMargin).sort((a, b) => (a.gross ?? 0) - (b.gross ?? 0))
  return <div className="grid gap-4 lg:grid-cols-2">
    <Card title="Giá vốn cần xác minh" description="Doanh thu thuần của các dòng chưa đủ căn cứ tính lãi gộp">
      <div className="mb-3 rounded-xl bg-orange-50 p-4 text-orange-900">
        <strong className="text-xl">{fmtVnd(cogsTotals(pending).net)}</strong>
        <p className="mt-1 text-xs">{cogsGroups(pending, 'code').length} mã hoặc nhóm chưa nhận diện</p>
      </div>
      {!groups.length && <Empty>Không có cảnh báo giá vốn trong dữ liệu đang xem.</Empty>}
      {groups.map(g => <button key={g.name} onClick={() => inspect({ title: g.name, rows: g.rows })}
        className="flex w-full flex-wrap justify-between gap-2 border-b border-ink-100 py-3 text-left text-sm hover:bg-orange-50/50">
        <span className="min-w-0 flex-1 basis-40 break-words">{g.name.replace('Chưa có cost cho', 'Thiếu giá vốn cho')} ↗
          <span className="mt-1 block text-xs text-ink-500">{[...new Set(g.rows.map(r => r.code))].slice(0, 5).join(' · ')}</span>
        </span><b>{fmtVnd(g.net)}</b>
      </button>)}
    </Card>
    <Card title="Biên lãi cần lưu ý" description="Mã lỗ gộp hoặc có biên dưới 20% trước phí sàn, ADS và vận hành">
      {!low.length && <Empty>Chưa có mã dưới ngưỡng trong các mã đủ giá.</Empty>}
      {low.map(g => <button key={g.name} onClick={() => inspect({ title: g.name, rows: g.rows })}
        className="flex w-full flex-wrap items-center gap-3 border-b border-ink-100 py-4 text-left text-sm hover:bg-ink-50">
        <b className="mr-auto text-teal-800">{g.name} ↗</b><span>{fmtVnd(g.gross)}</span>
        <b className={(g.gross ?? 0) < 0 ? 'text-rose-700' : 'text-orange-700'}>{fmtPct(g.margin)}</b>
      </button>)}
    </Card>
  </div>
}
