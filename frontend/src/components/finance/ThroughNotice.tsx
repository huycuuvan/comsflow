import { fmtDate } from '../../lib/format'
import { Notice } from '../ui'

// The latest days are not synced yet: the figures stop at ``through`` instead of the screen going blank.
export default function ThroughNotice({ through }: { through?: string | null }) {
  if (!through) return null
  return <Notice tone="info">Số TikTok Shop tính đến <b>{fmtDate(through)}</b>. Các ngày sau chưa đồng bộ: máy chủ tự đồng bộ mỗi sáng đến hết hôm trước, hoặc bấm Đồng bộ API để lấy ngay.</Notice>
}
