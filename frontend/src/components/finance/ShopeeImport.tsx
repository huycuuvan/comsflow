import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { FileUp, UploadCloud, X } from 'lucide-react'
import { get, post, upload } from '../../lib/api'
import { usePeriodState } from '../../context/PeriodContext'
import { fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { Button, Drawer, ErrorBox, Notice, Spinner } from '../ui'

type Preview = {
  kind: string; filename: string; stage_id: string; rows: number; duplicate_of?: string
  summary: { from: string; to: string; spend?: number; orders?: number; canceled?: number; returned?: number; review?: number; gross?: number; fees?: number }
  warnings: string[]; overlaps: {from: string; to: string}[]
}
type History = { id: string; channel: string; label: string; period_start: string; period_end: string; rows_total: number; created_at: string }
const dates = (a: string, b: string) => a === b ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`

export default function ShopeeImport() {
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<Preview[]>([])
  const [error, setError] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const [replace, setReplace] = useState(false)
  const [message, setMessage] = useState('')
  const qc = useQueryClient()
  const { set } = usePeriodState()
  const history = useQuery({ queryKey: ['imports', 'shopee'], enabled: open, queryFn: () => get<{ imports: History[] }>('/imports') })
  const past = history.data?.imports.filter(h => h.channel === 'shopee')
  const needConfirm = files.some(p => !p.duplicate_of && p.overlaps.length)
  const mismatch = files.length === 2 && (files[0].summary.from !== files[1].summary.from || files[0].summary.to !== files[1].summary.to)

  async function inspect(list: File[]) {
    if (busy || !list.length) return
    setError(null)
    setMessage('')
    setReplace(false)
    setBusy(true)
    try {
      if (list.length > 2) throw new Error('Mỗi lần chọn tối đa một file đơn hàng và một file quảng cáo.')
      const staged = [...files]
      for (const file of list) {
        const form = new FormData()
        form.set('kind', 'shopee_auto')
        form.set('file', file)
        const data = await upload<Preview>('/imports/preview', form)
        if (staged.some(p => p.kind === data.kind)) throw new Error('Đã có file cùng loại trong bản xem trước. Bỏ file cũ trước khi chọn lại.')
        staged.push(data)
        setFiles([...staged])
      }
    } catch (err) { setError(err) } finally { setBusy(false) }
  }

  async function commit() {
    setBusy(true)
    setError(null)
    const saved: Preview[] = []
    try {
      for (const p of files) {
        await post('/imports/commit', { stage_id: p.stage_id, replace_overlaps: replace })
        saved.push(p)
        setFiles(curr => curr.filter(f => f !== p))
        setMessage(`Đã nhập ${saved.map(f => f.kind === 'shopee_orders' ? 'đơn hàng' : 'quảng cáo').join(' và ')}.`)
      }
      setOpen(false)
    } catch (err) { setError(err) } finally {
      if (saved.length) {
        const { from, to } = (saved.find(f => f.kind === 'shopee_orders') ?? saved[0]).summary
        set({ from, to })
        for (const key of ['shopee', 'imports', 'overview', 'alerts', 'planning', 'finance', 'coverage']) {
          void qc.invalidateQueries({ queryKey: [key] })
        }
      }
      setBusy(false)
      setReplace(false)
    }
  }

  return <>
    <Button onClick={() => { setOpen(true); setMessage('') }}><FileUp size={17} />Nhập dữ liệu Shopee</Button>
    <Drawer open={open} onClose={() => { if (!busy) setOpen(false) }} title="Nhập dữ liệu Shopee" subtitle="Chọn file · Kiểm tra · Xác nhận">
      <div className="space-y-4 text-sm">
        <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-teal-300 bg-teal-50/60 px-4 py-7 text-center focus-within:ring-2"
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void inspect(Array.from(e.dataTransfer.files)) }}>
          <UploadCloud className="text-teal-700" size={30} />
          <b>Kéo thả hoặc bấm để chọn file</b>
          <span className="text-xs text-ink-600">Order.all (.xlsx) · Dịch vụ Hiển thị (.csv)<br />Có thể nhập riêng từng file.</span>
          <input type="file" className="sr-only" multiple disabled={busy} accept=".xlsx,.xls,.csv" onChange={e => { void inspect(Array.from(e.target.files ?? [])); e.target.value = '' }} />
        </label>
        {busy && <Spinner />}
        {message && <Notice tone="success">{message}</Notice>}
        <ErrorBox error={error} />
        {files.map(p => {
          const s = p.summary
          return <div className="space-y-2 rounded-xl border border-ink-100 p-4" key={p.stage_id}>
            <div className="flex items-start justify-between gap-2"><b className="break-all">{p.filename}</b>
              <button aria-label="Bỏ file" disabled={busy} onClick={() => { setFiles(files.filter(f => f !== p)); setReplace(false); setError(null) }}><X size={18} /></button></div>
            <p className="text-teal-800">{dates(s.from, s.to)} · {fmtNum(p.rows)} dòng</p>
            {s.orders != null ? <>
              <p>{s.orders} đơn · {s.canceled} hủy · {s.returned} có hàng hoàn · {s.review} cần đối chiếu</p>
              <p>Trước dự phòng {fmtVnd(s.gross)} · Phí sàn {fmtVnd(s.fees)}</p>
              <p className="text-xs text-ink-500">Dòng trùng mã đơn và sản phẩm sẽ được cập nhật theo file mới.</p>
            </> : <p>Quảng cáo trước thuế <b>{fmtVnd(s.spend)}</b></p>}
            {p.duplicate_of && <Notice tone="warning">File này đã nhập. Bỏ file trùng để tiếp tục.</Notice>}
            {p.warnings.map(w => <Notice key={w} tone="warning">{w}</Notice>)}
            {!p.duplicate_of && p.overlaps.map(o => <Notice key={o.from + o.to} tone="warning">Toàn bộ kỳ quảng cáo {dates(o.from, o.to)} sẽ được thay thế, kể cả ngày nằm ngoài file mới.</Notice>)}
          </div>
        })}
        {mismatch && <Notice tone="warning">Hai kỳ khác nhau. Báo cáo mở theo ngày đặt hàng và chỉ trừ quảng cáo khi đủ kỳ.</Notice>}
        {needConfirm && <label className="flex items-center gap-2"><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} />Thay thế các kỳ quảng cáo đã nêu</label>}
        {files.length > 0 && <Button loading={busy} disabled={files.some(f => f.duplicate_of) || (needConfirm && !replace)} onClick={commit}>Xác nhận nhập</Button>}
        <h3 className="border-t border-ink-100 pt-4 font-semibold">Lịch sử nhập Shopee</h3>
        {history.isLoading && <Spinner />}<ErrorBox error={history.error} onRetry={() => history.refetch()} />
        {past?.length === 0 && <p>Chưa có lần nhập nào.</p>}
        {past?.map(h => <div key={h.id} className="flex flex-wrap justify-between gap-1 text-xs">
          <span>{h.label} · {fmtNum(h.rows_total)} dòng<br />Nhập ngày {fmtDate(h.created_at.slice(0, 10))}</span>
          {h.period_start && <button className="font-semibold text-teal-700 underline" onClick={() => { set({ from: h.period_start, to: h.period_end }); setOpen(false) }}>{dates(h.period_start, h.period_end)}</button>}
        </div>)}
      </div>
    </Drawer>
  </>
}
