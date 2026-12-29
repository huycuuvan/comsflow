// Create the missing production SKUs from the products on TikTok, after showing what would be added.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { post } from '../lib/api'
import { fmtNum } from '../lib/format'
import { Button, ErrorBox, Notice, Table, Td } from './ui'

interface Preview {
  id: string; products: number; new: number; new_sold: number; existing: number
  codes: { code: string; new: number; sold: number }[]
  no_code: string[]; no_color: number; sizes_skipped: Record<string, number>
}

export function TikTokCatalogue() {
  const qc = useQueryClient()
  const [unsold, setUnsold] = useState(true)
  const read = useMutation({ mutationFn: () => post<Preview>('/production/sales/tiktok/catalogue/preview') })
  const write = useMutation({
    mutationFn: (id: string) => post<{ created: number }>(`/production/sales/tiktok/catalogue/${id}/confirm`, { include_unsold: unsold }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['production'] }) },
  })
  const seen = read.data
  const count = seen ? (unsold ? seen.new : seen.new_sold) : 0
  const skipped = Object.entries(seen?.sizes_skipped ?? {})
  return (
    <section className="space-y-3 rounded-xl border border-ink-100 p-3 text-sm" aria-label="Tạo biến thể từ TikTok">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Thêm vào danh mục sản xuất</h3>
          <p className="text-xs text-ink-500">Lấy mã, màu, size của sản phẩm đang bán. Không đổi biến thể đã có, không lấy tồn kho.</p>
        </div>
        <Button variant="secondary" loading={read.isPending} onClick={() => { write.reset(); read.mutate() }}>
          {seen ? 'Đọc lại' : 'Xem biến thể còn thiếu'}
        </Button>
      </div>
      {read.isPending && <p aria-live="polite">Đang đọc từng sản phẩm, có thể mất một phút…</p>}
      <ErrorBox error={read.error ?? write.error} />
      {seen && !write.data && (
        <>
          <p>{fmtNum(seen.products)} sản phẩm đang bán · thiếu <b>{fmtNum(seen.new)}</b> biến thể ({fmtNum(seen.new_sold)} đã từng bán) · đã có {fmtNum(seen.existing)}.</p>
          {seen.codes.length > 0 && (
            <div className="max-h-56 overflow-y-auto">
              <Table head={[{ label: 'Mã' }, { label: 'Biến thể thiếu', right: true }, { label: 'Đã từng bán', right: true }]}>
                {seen.codes.map((c) => <tr key={c.code}><Td>{c.code}</Td><Td right>{fmtNum(c.new)}</Td><Td right>{fmtNum(c.sold)}</Td></tr>)}
              </Table>
            </div>
          )}
          {seen.no_code.length > 0 && (
            <Notice tone="warning">
              <p><b>Chưa nhận ra mã</b> (chọn “Mã nội bộ” ở bảng sản phẩm rồi đọc lại):</p>
              <ul className="mt-1 list-disc pl-5">{seen.no_code.map((t, i) => <li key={i}>{t}</li>)}</ul>
            </Notice>
          )}
          {skipped.length > 0 && <p className="text-xs text-ink-500">Bỏ qua size ngoài S, M, L, XL: {skipped.map(([size, n]) => `${size} (${fmtNum(n)})`).join(', ')}.</p>}
          {seen.no_color > 0 && <p className="text-xs text-ink-500">Bỏ qua {fmtNum(seen.no_color)} SKU không rõ màu.</p>}
          {seen.new > 0 && (
            <>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={unsold} onChange={(e) => setUnsold(e.target.checked)} />
                <span>Tạo cả {fmtNum(seen.new - seen.new_sold)} biến thể chưa bán lần nào</span>
              </label>
              <Button loading={write.isPending} disabled={!count} onClick={() => write.mutate(seen.id)}>Tạo {fmtNum(count)} biến thể</Button>
            </>
          )}
        </>
      )}
      {write.data && <Notice tone="success">Đã tạo {fmtNum(write.data.created)} biến thể. Tồn kho còn trống: nhập từ file xưởng để có đề xuất đặt hàng.</Notice>}
    </section>
  )
}
