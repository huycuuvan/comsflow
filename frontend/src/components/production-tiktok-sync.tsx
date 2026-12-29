// The sales figures of the shops that count as sales. Days synced in Finance are written by themselves; this window can
// also write them again, or read recent orders straight from TikTok after showing what would change.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { get, post } from '../lib/api'
import { fmtDate, fmtNum } from '../lib/format'
import { fmtDateTime } from './production-model'
import { Button, ConfirmDialog, Empty, ErrorBox, Field, Modal, Notice, Spinner } from './ui'

interface Status {
  shops: { shop_id: string; name: string; synced_at: string | null }[]
  written: { shop_id: string; name: string; lines: number }[]
  days: number; gap: boolean; saved_days: number
}
interface Preview {
  id: string; since: string; until: string; shops: { name: string; orders: number; lines: number }[]
  new: number; changed: number; same: number; summary: Record<'single' | 'combo' | 'unknown' | 'excluded', number>
  unknown: { name: string; qty: number }[]; warnings: string[]; quota_left: string | null
}
interface Done { new: number; changed: number; same: number; forecast: { count: number; created: number } | null; forecastError: string }

export function TikTokSyncModal({ mode, onClose, onForecast }: { mode: '2' | '7'; onClose: () => void; onForecast: () => void }) {
  const qc = useQueryClient()
  const [days, setDays] = useState('')
  const [toForecast, setToForecast] = useState(true)
  const [undo, setUndo] = useState<Status['written'][number] | null>(null)
  const status = useQuery({ queryKey: ['production', 'tiktok-sync'], queryFn: () => get<Status>('/production/sales/tiktok/sync') })
  const s = status.data
  const chosen = days || String(s?.days ?? 14)
  const read = useMutation({ mutationFn: () => post<Preview>('/production/sales/tiktok/sync/preview', { days: Number(chosen) }) })
  // The orders are written either way: a failed forecast update says so instead of failing the whole step.
  const thenForecast = async (res: Pick<Done, 'new' | 'changed' | 'same'>): Promise<Done> => {
    if (!toForecast) return { ...res, forecast: null, forecastError: '' }
    try {
      return { ...res, forecast: await post<NonNullable<Done['forecast']>>('/production/sales/sync', { mode, keys: null }), forecastError: '' }
    } catch (e) {
      return { ...res, forecast: null, forecastError: e instanceof Error ? e.message : 'Lỗi không rõ.' }
    }
  }
  const reload = () => { void qc.invalidateQueries({ queryKey: ['production'] }) }
  const write = useMutation({
    mutationFn: async (id: string) => thenForecast(await post<Done>(`/production/sales/tiktok/sync/${id}/confirm`, {})),
    onSuccess: reload,
  })
  const fromSaved = useMutation({
    mutationFn: async () => thenForecast(await post<Done>('/production/sales/tiktok/sync/saved', {})),
    onSuccess: reload,
  })
  const remove = useMutation({
    mutationFn: (shopId: string) => post<{ removed: number }>('/production/sales/tiktok/sync/undo', { shop_id: shopId }),
    onSuccess: () => { setUndo(null); read.reset(); write.reset(); fromSaved.reset(); reload() },
  })
  const seen = read.data
  const done = write.data ?? fromSaved.data
  const options = [...new Set([3, 7, 14, 31, s?.days ?? 14])].sort((a, b) => a - b)
  const forecastChoice = (
    <label className="flex items-start gap-2">
      <input type="checkbox" className="mt-1" checked={toForecast} onChange={(e) => setToForecast(e.target.checked)} />
      <span>Cập nhật luôn tốc độ bán ({mode === '2' ? 'TB 2 ngày' : 'TB 7 ngày làm TB chuẩn'}) vào Đề xuất gối hàng. SKU mới được thêm vào danh mục, chưa có tồn; không tự tạo lệnh.</span>
    </label>
  )

  return (
    <Modal open wide title="Đồng bộ đơn TikTok vào số bán" onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Đóng</Button>
        {seen && !done && <Button loading={write.isPending} onClick={() => write.mutate(seen.id)}>Ghi vào số bán</Button>}
      </>}>
      <div className="space-y-3 text-sm">
        {status.isLoading && <Spinner />}
        <ErrorBox error={status.error} onRetry={() => status.refetch()} />
        {s && s.shops.length === 0 && <Empty>Chưa shop nào được tính số bán. Owner/Admin bật “Tính số bán” ở <Link className="font-semibold text-brand-700 underline" to="/master/shops">Kênh bán / Shop / Sàn</Link>.</Empty>}
        {s && s.shops.length > 0 && (
          <>
            <ul className="space-y-1">
              {s.shops.map((x) => <li key={x.shop_id}><b>{x.name}</b> · {x.synced_at ? `đồng bộ lần cuối ${fmtDateTime(x.synced_at)}` : 'chưa đồng bộ lần nào'}</li>)}
            </ul>
            {s.gap && <Notice tone="warning">Lần đồng bộ trước đã hơn 31 ngày. Khoảng ở giữa phải bù bằng file xuất đơn hàng.</Notice>}
            <section className="space-y-2 rounded-xl border border-ink-100 p-3">
              <p>Ngày nào đồng bộ ở <Link className="font-semibold text-brand-700 underline" to="/finance/tiktok">Tài chính → TikTok Shop</Link> thì số bán ngày đó <b>tự cập nhật</b>.</p>
              {s.saved_days > 0 && (
                <>
                  {!seen && forecastChoice}
                  <Button variant="secondary" loading={fromSaved.isPending} onClick={() => { write.reset(); read.reset(); fromSaved.mutate() }}>
                    Ghi lại {fmtNum(s.saved_days)} ngày đã đồng bộ
                  </Button>
                </>
              )}
            </section>
            <p className="text-xs text-ink-500">Cần số mới hơn lần đồng bộ gần nhất thì đọc thẳng từ TikTok:</p>
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Đọc đơn tạo trong"><select value={chosen} onChange={(e) => { setDays(e.target.value); read.reset(); write.reset(); fromSaved.reset() }}>{options.map((n) => <option key={n} value={n}>{n} ngày</option>)}</select></Field>
              <Button variant={seen ? 'secondary' : 'primary'} loading={read.isPending} onClick={() => { write.reset(); fromSaved.reset(); read.mutate() }}>Đọc đơn</Button>
            </div>
          </>
        )}
        <ErrorBox error={read.error ?? write.error ?? fromSaved.error} />

        {seen && !done && (
          <section className="space-y-3">
            <p className="font-semibold">{fmtDate(seen.since)} – {fmtDate(seen.until)} · {seen.shops.map((x) => `${x.name}: ${fmtNum(x.orders)} đơn`).join(' · ')}</p>
            <p>Ghi mới <b>{fmtNum(seen.new)}</b> dòng · cập nhật <b>{fmtNum(seen.changed)}</b> · không đổi {fmtNum(seen.same)}.</p>
            <p>Sản phẩm lẻ <b>{fmtNum(seen.summary.single)}</b> · combo {fmtNum(seen.summary.combo)} · chưa rõ {fmtNum(seen.summary.unknown)} · đã hủy/chưa trả tiền {fmtNum(seen.summary.excluded)}. Chỉ sản phẩm lẻ vào gối hàng.</p>
            {seen.warnings.map((w) => <Notice key={w} tone="warning">{w}</Notice>)}
            {seen.unknown.length > 0 && (
              <Notice tone="warning">
                <p><b>Chưa đọc được mã</b> (ghép ở “Xem TikTok Shop” → tab Sản phẩm rồi đọc lại):</p>
                <ul className="mt-1 list-disc pl-5">{seen.unknown.map((u) => <li key={u.name}>{u.name} · {fmtNum(u.qty)} sp</li>)}</ul>
              </Notice>
            )}
            {forecastChoice}
            {seen.quota_left != null && <p className="text-xs text-ink-500">Hạn mức TikToday còn lại: {seen.quota_left} lượt.</p>}
          </section>
        )}

        {done && (
          <>
            <Notice tone="success">
              Đã ghi: {fmtNum(done.new)} dòng mới, {fmtNum(done.changed)} dòng cập nhật.
              {done.forecast && ` Đã cập nhật tốc độ bán của ${fmtNum(done.forecast.count)} SKU (${fmtNum(done.forecast.created)} SKU mới).`}
              {done.forecast && <> <button type="button" className="font-semibold underline" onClick={onForecast}>Mở Đề xuất gối hàng</button></>}
            </Notice>
            {done.forecastError && <Notice tone="warning">Chưa cập nhật được Đề xuất gối hàng: {done.forecastError}</Notice>}
          </>
        )}

        {s && s.written.length > 0 && (
          <details>
            <summary className="cursor-pointer text-ink-500">Gỡ số đã đồng bộ</summary>
            <ul className="mt-2 space-y-1">
              {s.written.map((w) => (
                <li key={w.shop_id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{w.name} · {fmtNum(w.lines)} dòng đang được tính</span>
                  <Button size="sm" variant="secondary" onClick={() => { remove.reset(); setUndo(w) }}>Gỡ</Button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
      {undo && (
        <ConfirmDialog title="Gỡ số đã đồng bộ?" confirmLabel="Gỡ" loading={remove.isPending} error={remove.error} onClose={() => setUndo(null)} onConfirm={() => remove.mutate(undo.shop_id)}>
          {fmtNum(undo.lines)} dòng của <strong>{undo.name}</strong> sẽ không còn được tính (vẫn lưu trong lịch sử). Số nhập từ file giữ nguyên. Tốc độ bán đã chuyển sang Đề xuất gối hàng không tự đổi lại, cần chuyển lại.
        </ConfirmDialog>
      )}
    </Modal>
  )
}
