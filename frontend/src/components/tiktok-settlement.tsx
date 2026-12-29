// Settlement of the linked TikTok Shop for the period, from what has been synced: opening it calls no API.
import { useMutation, useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { get } from '../lib/api'
import { fmtDate, fmtNum, fmtStamp } from '../lib/format'
import { Badge, Button, Empty, ErrorBox, Modal, Notice, Spinner, Stat, Table, Td } from './ui'
import { NoTikTokShop } from './tiktok-shops'

interface Money { revenue: number; fee: number; shipping: number; adjustment: number; settlement: number }
interface Statement extends Money { id: string; date: string; status: string }
interface Shop {
  id: string; name: string; statements: Statement[]; missing_days: number; days: number; synced_at: string | null
  pending: { count: number; settlement: number }
}
interface Result { shops: Shop[]; from: string; to: string }
interface Transaction extends Money { type: string; order_id: string; date: string; seller_discount: number; fees: { name: string; amount: number }[] }
interface Detail { transactions: Transaction[]; complete: boolean }

const TYPE: Record<string, string> = { ORDER: 'Đơn hàng', GMV_PAYMENT_FOR_ADS: 'Trừ tiền quảng cáo' }
const STATUS: Record<string, string> = { SETTLED: 'Đã quyết toán', PAID: 'Đã trả', PROCESSING: 'Đang xử lý', FAILED: 'Lỗi', ACCUMULATING: 'Đang cộng dồn' }
const sum = (rows: Statement[], key: keyof Money) => rows.reduce((n, r) => n + r[key], 0)

function Lines({ rows }: { rows: Transaction[] }) {
  return (
    <ul className="space-y-2">
      {rows.map((t, i) => (
        <li key={i}>
          <div className="font-semibold">{TYPE[t.type] ?? t.type}{t.order_id && ` · ${t.order_id}`} <span className="font-normal text-ink-500">({fmtDate(t.date)})</span></div>
          <div className="text-ink-700">
            Doanh thu {fmtNum(t.revenue)}{t.seller_discount ? ` (đã trừ shop giảm ${fmtNum(Math.abs(t.seller_discount))})` : ''}
            {t.fees.map((f) => ` · ${f.name} ${fmtNum(f.amount)}`).join('')}
            {t.shipping ? ` · Vận chuyển ${fmtNum(t.shipping)}` : ''}{t.adjustment ? ` · Điều chỉnh ${fmtNum(t.adjustment)}` : ''}
            {' · '}<b>Thực nhận {fmtNum(t.settlement)}</b>
          </div>
        </li>
      ))}
    </ul>
  )
}

export function TikTokSettlementModal({ from, to, onClose }: { from: string; to: string; onClose: () => void }) {
  const [open, setOpen] = useState('')
  const [details, setDetails] = useState<Record<string, Detail>>({})
  const load = useQuery({ queryKey: ['tiktok-settlement', from, to], queryFn: () => get<Result>('/pnl/tiktok/sync/statements', { date_from: from, date_to: to }) })
  const detail = useMutation({
    mutationFn: (v: { shop: string; statement: string }) =>
      get<Detail>(`/pnl/tiktok/costs/statements/${v.statement}`, { shop_id: v.shop, detail: true }),
    onSuccess: (r, v) => setDetails((d) => ({ ...d, [v.statement]: r })),
  })
  const toggle = (shop: string, statement: string) => {
    const next = open === statement ? '' : statement
    setOpen(next)
    detail.reset()
    if (next && !details[next]) detail.mutate({ shop, statement })
  }
  const data = load.data
  return (
    <Modal open wide title="Quyết toán TikTok Shop" onClose={onClose} footer={<Button variant="secondary" onClick={onClose}>Đóng</Button>}>
      <div className="space-y-3 text-sm">
        <Notice tone="info">Số đã đồng bộ từ TikTok Shop qua TikToday (bên thứ ba), {fmtDate(from)} → {fmtDate(to)}, đơn vị đồng. Chưa phải bằng chứng tiền đã vào ngân hàng.</Notice>
        {load.isLoading && <Spinner />}
        <ErrorBox error={load.error} onRetry={() => load.refetch()} />
        {data && data.shops.length === 0 && <NoTikTokShop />}
        {data?.shops.map((s) => (
          <section key={s.id} className="space-y-3">
            <h3 className="font-semibold">{s.name} · {fmtNum(s.statements.length)} sao kê</h3>
            {s.missing_days > 0 && <Notice tone="warning">Còn {fmtNum(s.missing_days)}/{fmtNum(s.days)} ngày chưa đồng bộ, các tổng dưới đây chưa đủ kỳ. Vào TikTok Shop, bấm Đồng bộ API.</Notice>}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Stat label="Doanh thu" value={fmtNum(sum(s.statements, 'revenue'))} />
              <Stat label="Phí sàn" value={fmtNum(sum(s.statements, 'fee'))} />
              <Stat label="Điều chỉnh" value={fmtNum(sum(s.statements, 'adjustment'))} />
              <Stat label="Thực nhận" value={fmtNum(sum(s.statements, 'settlement'))} />
            </div>
            <p className="text-ink-500">Đơn đặt trong kỳ còn chờ quyết toán: {s.pending.count ? `${fmtNum(s.pending.count)} giao dịch, ước tính nhận ${fmtNum(s.pending.settlement)}` : 'không có khoản nào'}{s.synced_at ? ` (theo lần đồng bộ cũ nhất trong kỳ: ${fmtStamp(s.synced_at)})` : ''}.</p>
            {s.statements.length === 0 ? <Empty>Chưa có sao kê đã đồng bộ trong kỳ.</Empty> : (
              <Table head={[{ label: 'Ngày' }, { label: 'Doanh thu', right: true }, { label: 'Phí sàn', right: true }, { label: 'Ship, điều chỉnh', right: true }, { label: 'Thực nhận', right: true }]}>
                {s.statements.map((st) => (
                  <Fragment key={st.id}>
                    <tr>
                      <Td>{fmtDate(st.date)}
                        <div className="flex flex-wrap items-center gap-1"><Badge tone={st.status === 'FAILED' ? 'amber' : 'green'}>{STATUS[st.status] ?? st.status}</Badge>
                          <Button size="sm" variant="ghost" aria-expanded={open === st.id} onClick={() => toggle(s.id, st.id)}>{open === st.id ? 'Thu gọn' : 'Chi tiết'}</Button></div>
                      </Td>
                      <Td right>{fmtNum(st.revenue)}</Td><Td right>{fmtNum(st.fee)}</Td><Td right>{fmtNum(st.shipping + st.adjustment)}</Td>
                      <Td right className="font-semibold">{fmtNum(st.settlement)}</Td>
                    </tr>
                    {open === st.id && (
                      <tr className="bg-ink-50"><td colSpan={5} className="whitespace-normal px-4 py-3">
                        {detail.isPending && <span className="text-ink-500">Đang lấy…</span>}
                        <ErrorBox error={detail.error} />
                        {details[st.id] && <Lines rows={details[st.id].transactions} />}
                        {details[st.id] && !details[st.id].complete && <p className="mt-2 text-ink-500">Chỉ hiển thị 100 giao dịch đầu.</p>}
                        {details[st.id] && <p className="mt-2 text-ink-500">Khoản tạm ứng tiền không hiện trong danh sách này.</p>}
                      </td></tr>
                    )}
                  </Fragment>
                ))}
              </Table>
            )}
          </section>
        ))}
      </div>
    </Modal>
  )
}
