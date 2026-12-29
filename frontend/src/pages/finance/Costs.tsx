import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Download, FileSpreadsheet, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { ActionMenu, Badge, Button, Card, Empty, ErrorBox, Field, Modal, Notice, PageHeader, Spinner, Table, Tabs, Td, toastResult } from '../../components/ui'
import { StructureEditor } from '../../components/costs-structure-editor'
import {
  SAMPLE_MIU25, SAMPLE_MIU68, variantPrice, type CogsReport, type CogsTab, type PricePreview, type StructureDto,
  type StructureRow, type UnitCostRow,
} from '../../components/costs-model'
import CogsDashboard from '../../components/finance/CogsDashboard'
import { del, get, post, upload } from '../../lib/api'
import { CHANNEL_LABEL, fmtDate, fmtNum, fmtVnd } from '../../lib/format'
import { useKept } from '../../lib/kept'
import { usePeriod } from '../../context/PeriodContext'

interface EditorTarget { parent_code: string; name: string; structure: StructureDto | null; locked: boolean }
type Entry = 'file' | 'manual' | UnitCostRow

export default function CostsPage() {
  const qc = useQueryClient()
  const { from, to } = usePeriod()
  const [tab, setTab] = useKept<CogsTab>('CogsPage.tab', 'overview')
  const [selection, select] = useState('')
  const [entry, setEntry] = useState<Entry | null>(null)
  const report = useQuery({
    queryKey: ['costs', 'analysis', from, to], enabled: tab !== 'unit' && tab !== 'structure',
    queryFn: () => get<CogsReport>('/costs/analysis', { date_from: from, date_to: to }),
  })
  function open(t: CogsTab, code = '') {
    select(code)
    setTab(t)
  }
  function changed(msg: string) {
    setEntry(null)
    toastResult(msg)
    for (const k of ['costs', 'overview', 'pnl', 'alerts', 'tiktok', 'shopee', 'reports', 'planning', 'goals', 'expenses']) {
      void qc.invalidateQueries({ queryKey: [k] })
    }
  }
  return <>
    <PageHeader title="Giá vốn hàng hóa" subtitle="Theo dõi lãi gộp từng mã và kiểm tra cách tính giá vốn theo đơn vị bán."
      actions={<>
        <Button variant="secondary" onClick={() => setEntry('file')}><FileSpreadsheet size={16} />Nhập Excel</Button>
        <Button onClick={() => setEntry('manual')}><Plus size={16} />Thêm từng mã</Button>
      </>} />
    <div className="prd min-w-0 space-y-4">
      <div className="max-sm:[&_[role=tablist]]:flex-wrap max-sm:[&_[role=tab]]:flex-1 max-sm:[&_[role=tab]]:px-2 max-sm:[&_[role=tab]]:text-[13px]">
        <Tabs<CogsTab> value={tab} onChange={t => open(t)} label="Giá vốn hàng hóa" tabs={[
          ['overview', 'Tổng quan'], ['products', 'Phân tích sản phẩm'], ['unit', 'Bảng giá'],
          ['structure', 'Cấu trúc & Combo'], ['control', 'Kiểm soát'],
        ]} />
      </div>
      {tab === 'unit' ? <UnitCosts initial={selection} edit={setEntry} onChanged={changed} /> :
        tab === 'structure' ? <Card title="Cấu trúc sản phẩm & Combo"><Structures initial={selection} onChanged={changed} /></Card> : <>
          {report.isLoading && <Spinner />}
          <ErrorBox error={report.error} onRetry={() => report.refetch()} />
          {report.data?.notice && <Notice tone="warning">{report.data.notice}</Notice>}
          {report.data && <CogsDashboard key={from + to} data={report.data} tab={tab} open={open}
            edit={(code, structure) => open(structure ? 'structure' : 'unit', code)} />}
        </>}
    </div>
    {entry && <PriceEntry key={from + to} entry={entry} close={() => setEntry(null)} onChanged={msg => { changed(msg); open('unit') }} />}
  </>
}

function PriceEntry({ entry, close, onChanged }: { entry: Entry; close: () => void; onChanged: (msg: string) => void }) {
  const { from, to } = usePeriod()
  const existing = typeof entry === 'object' ? entry : null
  const excel = entry === 'file'
  const [key, setKey] = useState(existing?.key ?? '')
  const [price, setPrice] = useState(existing ? String(existing.cost) : '')
  const [note, setNote] = useState(existing?.note ?? '')
  const [file, setFile] = useState<File | null>(null)
  const [errorsOnly, setErrorsOnly] = useState(false)
  const [confirmed, confirm] = useState(false)
  const download = useMutation({
    mutationFn: () => get<{ file: string }>('/costs/template'),
    onSuccess: data => {
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(data.file), c => c.charCodeAt(0))],
        { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }))
      const a = document.createElement('a')
      a.href = url
      a.download = 'ComsNex-Gia-von.xlsx'
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
  })
  const preview = useMutation({
    mutationFn: async () => {
      const period = { date_from: from, date_to: to }
      if (!excel) return post<PricePreview>('/costs/preview', { key: key.trim(), cost: Number(price), note: note.trim() }, period)
      if (!file || !/\.xlsx$/i.test(file.name) || file.size > 4194304) throw new Error('Chọn file .xlsx tối đa 4 MB.')
      const form = new FormData()
      form.append('file', file)
      return upload<PricePreview>('/costs/import/preview?' + new URLSearchParams(period), form)
    },
  })
  const save = useMutation({
    mutationFn: () => post<{ saved: number }>('/costs/import/commit', { changes: preview.data?.changes }),
    onSuccess: r => onChanged('Đã lưu giá vốn cho ' + r.saved + ' mã.'),
  })
  function reset() {
    preview.reset()
    save.reset()
    setErrorsOnly(false)
    confirm(false)
  }
  const busy = preview.isPending || save.isPending
  const rows = preview.data?.changes ?? []
  const errors = rows.filter(r => r.error)
  const updated = rows.filter(r => !r.error && r.previous && (r.cost !== r.previous.cost || r.note !== r.previous.note))
  const added = rows.filter(r => !r.error && !r.previous)
  const count = updated.length + added.length
  const validPrice = /^[0-9]{1,9}$/.test(price) && Number(price) > 0 && Number(price) <= 100_000_000
  const canPreview = excel ? !!file : !!key.trim() && validPrice
  return <Modal open wide title={excel ? 'Nhập nhanh giá vốn từ Excel' : existing ? 'Sửa giá · ' + existing.key : 'Thêm giá vốn theo mã'}
    onClose={() => { if (!busy) close() }} footer={<>
      <Button variant="ghost" disabled={busy} onClick={close}>Đóng</Button>
      {preview.data && !errors.length && !save.error ?
        <Button disabled={!count || (!!updated.length && !confirmed)} loading={save.isPending} onClick={() => save.mutate()}>
          {count ? 'Xác nhận lưu ' + count + ' mã' : 'Không có thay đổi'}
        </Button> :
        <Button disabled={!canPreview || busy} loading={preview.isPending} onClick={() => { reset(); preview.mutate() }}>Xem trước</Button>}
    </>}>
    <div className="prd min-w-0 space-y-4 text-sm">
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {excel ? <>
          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-100 bg-teal-50/70 p-4">
            <div className="max-w-md">
              <b className="text-teal-900">1. Tải mẫu và điền giá một áo</b>
              <p className="mt-1 text-xs leading-5 text-ink-600">Mỗi mã một dòng. Điền số nguyên VND, không nhân số áo trong combo. Để trống ghi chú để giữ nội dung cũ.</p>
            </div>
            <Button variant="secondary" loading={download.isPending} onClick={() => download.mutate()}><Download size={16} />Tải file mẫu</Button>
          </section>
          <ErrorBox error={download.error} />
          <Field label="2. Chọn file đã điền" hint="Excel .xlsx · Tối đa 2.000 mã và 4 MB. Bấm Xem trước để kiểm tra từng dòng.">
            <input type="file" className="w-full min-w-0 cursor-pointer rounded-lg border border-dashed border-ink-300 p-3 file:mr-2 file:font-medium file:text-teal-700"
              accept=".xlsx" onChange={e => { reset(); setFile(e.target.files?.[0] ?? null) }} />
          </Field>
        </> : <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Mã sản phẩm *" hint="Ví dụ MIU88 hoặc MAN86"><input maxLength={100} disabled={!!existing} value={key} onChange={e => { reset(); setKey(e.target.value) }} /></Field>
            <Field label="Giá vốn một áo (₫) *" hint={validPrice ? fmtVnd(Number(price)) : 'Từ 1 đến 100.000.000 ₫'}
              error={price && !validPrice ? 'Chỉ nhập số nguyên, ví dụ 49000.' : undefined}>
              <input inputMode="numeric" value={price} onChange={e => { reset(); setPrice(e.target.value.trim()) }} />
            </Field>
          </div>
          <Field label="Ghi chú"><input value={note} maxLength={300} onChange={e => { reset(); setNote(e.target.value) }} /></Field>
        </>}
      </fieldset>
      <ErrorBox error={preview.error || save.error} />
      {preview.data && <>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>{added.length} mới · {updated.length} cập nhật · {errors.length} lỗi</b>
          {errors.length > 0 && <label className="flex items-center gap-2"><input type="checkbox" checked={errorsOnly} onChange={e => setErrorsOnly(e.target.checked)} />Chỉ hiện dòng lỗi</label>}
        </div>
        <Table paginate unit="dòng" pageParam="pricePage" head={[{ label: 'Dòng' }, { label: 'Mã / Ghi chú' }, { label: 'Giá cũ', right: true }, { label: 'Giá mới', right: true }, { label: 'Kết quả' }]}>
          {(errorsOnly ? errors : rows).map(r => <tr key={r.row}>
            <Td>{r.row}</Td><Td><b>{r.key || '—'}</b><p className="max-w-48 text-xs break-words whitespace-normal text-ink-500">{r.note}</p></Td>
            <Td right>{fmtVnd(r.previous?.cost)}</Td><Td right>{fmtVnd(r.cost)}</Td>
            <Td>{r.error ? <span className="text-rose-700">{r.error}</span> : <>
              <Badge tone={r.previous ? 'blue' : 'green'}>{!r.previous ? 'Thêm mới' : r.previous.cost === r.cost && r.previous.note === r.note ? 'Giữ nguyên' : 'Cập nhật'}</Badge>
              {r.structured && <p className="text-xs text-orange-700">Ưu tiên cấu trúc riêng</p>}
            </>}</Td>
          </tr>)}
        </Table>
        {errors.length ? <Notice tone="warning">Chưa lưu dòng nào. Hãy sửa các dòng lỗi {excel && 'và chọn lại file '}để tiếp tục.</Notice> :
          <div className="rounded-xl bg-ink-50 p-4 text-xs leading-5">
            <strong>Ảnh hưởng dự kiến · {fmtDate(from)} – {fmtDate(to)}</strong>
            {!preview.data.impact.length && <p>Không có thay đổi giá vốn trên các dòng bán trong kỳ.</p>}
            {preview.data.impact.map(i => <p key={i.channel}><b>{CHANNEL_LABEL[i.channel]}</b> · {i.count} dòng thay đổi
              {i.count > i.resolved && <> · Lãi gộp {i.delta > 0 ? '+' : ''}{fmtVnd(i.delta)} trên dòng đã có giá</>}
              {i.resolved > 0 && <> · Bổ sung {fmtVnd(i.newCost)} giá vốn cho {i.resolved} dòng trước đây chưa đủ giá</>}</p>)}
            <p className="mt-1 text-ink-600">Giá mới áp dụng khi tính lại TikTok và Shopee, kể cả kỳ cũ. Giữ nguyên đơn bán lẻ đã lưu, cấu trúc riêng và báo cáo đã lưu.</p>
          </div>}
        {!errors.length && updated.length > 0 && <label className="flex items-center gap-2 font-medium"><input type="checkbox" disabled={busy} checked={confirmed} onChange={e => confirm(e.target.checked)} />Tôi đồng ý cập nhật {updated.length} mã đã có</label>}
      </>}
    </div>
  </Modal>
}

function UnitCosts({ initial, edit, onChanged }: { initial: string; edit: (v: Entry) => void; onChanged: (msg: string) => void }) {
  const [search, setSearch] = useState(initial)
  const [filter, setFilter] = useState('all')
  const [confirmDel, setConfirmDel] = useState<UnitCostRow | null>(null)
  const q = useQuery({ queryKey: ['costs', 'unit'], queryFn: () => get<UnitCostRow[]>('/costs/unit') })
  const structs = useQuery({ queryKey: ['costs', 'structures'], queryFn: () => get<StructureRow[]>('/costs/structures') })
  const codes = new Set(structs.data?.map(s => s.parent_code.toUpperCase()))
  const rows = (q.data ?? []).filter(r => (r.key + ' ' + r.note).toLowerCase().includes(search.trim().toLowerCase()) &&
    (filter === 'all' || (filter === 'structured' ? codes.has(r.key.toUpperCase()) : !codes.has(r.key.toUpperCase()))))
  const remove = useMutation({
    mutationFn: (r: UnitCostRow) => del('/costs/unit/' + encodeURIComponent(r.key)),
    onSuccess: (_x, r) => { setConfirmDel(null); onChanged('Đã xóa giá vốn ' + r.key) },
  })
  return <Card title="Bảng giá từng mã" description="Giá của một áo. Số áo trong combo được tính tự động. Mã có cấu trúc riêng sẽ ưu tiên giá theo phân loại.">
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm">
        <input className="min-w-0 flex-1 basis-48" aria-label="Tìm mã giá vốn" placeholder="Tìm mã hoặc ghi chú…" value={search} onChange={e => setSearch(e.target.value)} />
        <select aria-label="Nguồn tính giá" value={filter} onChange={e => setFilter(e.target.value)}>
          <option value="all">Tất cả mã</option><option value="flat">Dùng giá đơn</option><option value="structured">Có cấu trúc riêng</option>
        </select>
      </div>
      {(q.isLoading || structs.isLoading) && <Spinner />}
      <ErrorBox error={q.error || structs.error} onRetry={() => { void q.refetch(); void structs.refetch() }} />
      {q.data && !rows.length && <Empty>{q.data.length ? 'Không có mã phù hợp.' : 'Chưa có giá đơn. Bấm Thêm từng mã hoặc Nhập Excel để bắt đầu.'}</Empty>}
      {rows.length > 0 && (
        <Table paginate unit="mã" head={[{ label: 'Mã / khóa' }, { label: 'Giá vốn một áo (₫)', right: true }, { label: 'Ghi chú' }, { label: 'Thao tác', right: true }]}>
          {rows.map((r) => (
            <tr key={r.key}>
              <Td className="font-medium"><button className="font-semibold text-teal-800" onClick={() => edit(r)}>{r.key} ↗</button>
                {codes.has(r.key.toUpperCase()) && <div className="text-xs text-orange-700">Ưu tiên cấu trúc</div>}</Td><Td right>{fmtNum(r.cost)}</Td><Td className="text-ink-500">{r.note || '—'}</Td>
              <Td right>
                <ActionMenu label={`Thao tác với giá ${r.key}`} actions={[
                  { label: 'Sửa giá', icon: Pencil, onSelect: () => edit(r) },
                  { label: 'Xóa giá', icon: Trash2, danger: true, onSelect: () => { remove.reset(); setConfirmDel(r) } },
                ]} />
              </Td>
            </tr>
          ))}
        </Table>
      )}

      <Modal
        open={!!confirmDel} title={`Xóa giá vốn ${confirmDel?.key ?? ''}`} onClose={() => setConfirmDel(null)}
        footer={<><Button variant="ghost" onClick={() => setConfirmDel(null)}>Giữ lại</Button><Button variant="danger" loading={remove.isPending} onClick={() => confirmDel && remove.mutate(confirmDel)}>Xóa</Button></>}
      >
        <div className="space-y-3 text-sm">
          <p>Sau khi xóa, các dòng TikTok/Shopee dùng mã này sẽ báo thiếu giá vốn. Đơn bán lẻ đã lưu không bị ảnh hưởng.</p>
          <ErrorBox error={remove.error} />
        </div>
      </Modal>
    </div>
  </Card>
}

// ---------------------------------------------------------------- structures

function Structures({ initial, onChanged }: { initial: string; onChanged: (msg: string) => void }) {
  const q = useQuery({ queryKey: ['costs', 'structures'], queryFn: () => get<StructureRow[]>('/costs/structures') })
  const [editor, setEditor] = useState<EditorTarget | null>(null)
  const [confirmDel, setConfirmDel] = useState<StructureRow | null>(null)
  const remove = useMutation({
    mutationFn: (r: StructureRow) => del(`/costs/structures/${encodeURIComponent(r.parent_code)}`),
    onSuccess: (_x, r) => { setConfirmDel(null); onChanged(`Đã xóa cấu trúc ${r.parent_code}.`) },
  })
  const [search, setSearch] = useState(initial)
  const rows = (q.data ?? []).filter(r => (r.parent_code + ' ' + r.name).toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-ink-700">
          Mỗi mã cha (MIU25, MIU68…) có danh sách phân loại bán: set, áo lẻ, quần lẻ, combo… Mỗi dòng hàng phải khớp <strong>đúng một</strong> phân loại, nếu không sẽ báo "cần kiểm tra" thay vì tự chọn giá.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setEditor({ parent_code: 'MIU25', name: 'Bộ MIU25', structure: SAMPLE_MIU25, locked: false })}><Sparkles className="h-4 w-4" />Tạo mẫu MIU25</Button>
          <Button variant="secondary" onClick={() => setEditor({ parent_code: 'MIU68', name: 'Áo MIU68', structure: SAMPLE_MIU68, locked: false })}><Sparkles className="h-4 w-4" />Tạo mẫu MIU68</Button>
          <Button onClick={() => setEditor({ parent_code: '', name: '', structure: null, locked: false })}><Plus className="h-4 w-4" />Thêm cấu trúc</Button>
        </div>
      </div>
      <p className="text-xs text-ink-500">Mẫu MIU25: áo 49.000, quần 66.000, set = áo + quần (115.000). Mẫu MIU68: cộc tay 34.000/áo, dài tay 40.000/áo (giá một áo, nhân số áo trong tên SKU), tên cũ dùng 34.000/áo. Mẫu chỉ điền sẵn vào form; chưa lưu cho tới khi bạn bấm "Lưu cấu trúc".</p>

      <input aria-label="Tìm cấu trúc" placeholder="Tìm mã cha hoặc tên…" value={search} onChange={e => setSearch(e.target.value)} />
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      {q.data && rows.length === 0 && <Empty>Chưa có cấu trúc phù hợp. Có thể thêm cấu trúc mới hoặc tạo từ mẫu.</Empty>}
      {rows.length > 0 && (
        <Table paginate unit="mã cha" pageParam="spage" head={[{ label: 'Mã cha' }, { label: 'Tên' }, { label: 'Phân loại' }, { label: 'Chính sách tên cũ' }, { label: 'Thao tác', right: true }]}>
          {rows.map((r) => (
            <tr key={r.parent_code}>
              <Td className="font-medium">{r.parent_code}</Td>
              <Td>{r.name || '—'}</Td>
              <Td>
                <details className="min-w-56" open={!!initial || rows.length === 1}>
                  <summary className="cursor-pointer font-semibold text-teal-800">{r.structure.variants.length} phân loại</summary>
                  <div className="ml-1 mt-2 border-l border-teal-200">
                    {r.structure.variants.map(v => <div key={v.key} className="relative flex justify-between gap-3 py-2 pl-4">
                      <span className="absolute top-4 left-0 w-3 border-t border-teal-200" />
                      <div>{v.name || v.key}<div className="text-xs text-ink-500">{v.components?.map(c => c.qty + ' × ' + c.key).join(' + ')}</div></div>
                      <b>{fmtVnd(variantPrice(r.structure, v.key))}{v.quantity_mode === 'sku-shirts' && ' / áo'}</b>
                    </div>)}
                  </div>
                </details>
              </Td>
              <Td>{r.structure.legacy_policy?.enabled ? <Badge tone="green">{fmtNum(r.structure.legacy_policy.price_per_shirt ?? 0)} ₫ / áo</Badge> : <span className="text-ink-500">Tắt</span>}</Td>
              <Td right>
                <ActionMenu label={`Thao tác với cấu trúc ${r.parent_code}`} actions={[
                  { label: 'Sửa cấu trúc', icon: Pencil, onSelect: () => setEditor({ parent_code: r.parent_code, name: r.name, structure: r.structure, locked: true }) },
                  { label: 'Xóa cấu trúc', icon: Trash2, danger: true, onSelect: () => { remove.reset(); setConfirmDel(r) } },
                ]} />
              </Td>
            </tr>
          ))}
        </Table>
      )}

      {editor && (
        <StructureEditor
          initial={editor} parentLocked={editor.locked} existingCodes={(q.data ?? []).map((r) => r.parent_code)} onClose={() => setEditor(null)}
          onSaved={() => { setEditor(null); onChanged('Đã lưu cấu trúc giá vốn.'); void q.refetch() }}
        />
      )}

      <Modal
        open={!!confirmDel} title={`Xóa cấu trúc ${confirmDel?.parent_code ?? ''}`} onClose={() => setConfirmDel(null)}
        footer={<><Button variant="ghost" onClick={() => setConfirmDel(null)}>Giữ lại</Button><Button variant="danger" loading={remove.isPending} onClick={() => confirmDel && remove.mutate(confirmDel)}>Xóa cấu trúc</Button></>}
      >
        <div className="space-y-3 text-sm">
          <p>Sau khi xóa, các dòng thuộc mã này quay về giá đơn (nếu có) hoặc báo thiếu giá vốn. Đơn bán lẻ đã lưu giữ nguyên giá đã lưu.</p>
          <ErrorBox error={remove.error} />
        </div>
      </Modal>
    </div>
  )
}
