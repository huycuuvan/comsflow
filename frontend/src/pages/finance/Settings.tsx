import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowUpRight, BellRing, Cable, CircleAlert, Settings2, ShieldCheck, Store } from 'lucide-react'
import { useState } from 'react'
import { Badge, Button, Card, ErrorBox, Field, Notice, PageHeader, Spinner, Tabs } from '../../components/ui'
import AlertSettings from '../../components/finance/AlertSettings'
import ConnectionSettings from '../../components/finance/ConnectionSettings'
import FormulaSettings from '../../components/finance/FormulaSettings'
import SettingsHistory from '../../components/finance/SettingsHistory'
import type { AllSettings, Checks, FileLog, Listing } from '../../components/finance/FinanceSettings'
import { useAuth } from '../../context/AuthContext'
import { usePeriod } from '../../context/PeriodContext'
import { get, post } from '../../lib/api'

const ROLES: [string, string, boolean][] = [
  ['admin', 'Admin (quản trị)', true], ['owner', 'Owner (chủ sở hữu)', true], ['manager', 'Manager', false], ['accountant', 'Accountant', false], ['viewer', 'Viewer', false],
]

const panels = [
  ['shops', 'Kết nối & shop'], ['formula', 'Công thức'], ['alerts', 'Ngưỡng cảnh báo'],
  ['access', 'Tài khoản'], ['history', 'Lịch sử'],
] as const
type Panel = typeof panels[number][0]

export default function SettingsPage() {
  const { me, workspace } = useAuth()
  const { from, to } = usePeriod()
  const [search, setSearch] = useSearchParams()
  const tab = panels.find(([key]) => key === search.get('panel'))?.[0] ?? 'shops'
  function open(key: Panel) {
    const next = new URLSearchParams(search)
    next.set('panel', key)
    setSearch(next)
  }
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => get<AllSettings>('/settings') })
  const alerts = useQuery({ queryKey: ['alerts', 'settings', from, to], queryFn: () =>
    get<Checks>('/settings/finance/alerts', { date_from: from, date_to: to }) })
  const links = useQuery({ queryKey: ['tiktok-shops'], queryFn: () => get<Listing>('/tiktok-shop/shops') })
  const files = useQuery({ queryKey: ['imports', 'shopee'], queryFn: () => get<FileLog>('/imports') })
  const listed = links.data?.shops.filter(s => s.linked)
  const missing: string[] = []
  if (links.data && !links.data.ready) missing.push('Chưa cấu hình TikToday')
  if (listed && !listed.some(s => s.enabled)) missing.push('Chưa có shop TikTok bật đọc')
  if (files.data) {
    if (!files.data.imports.some(f => f.kind === 'shopee_orders')) missing.push('Thiếu file đơn Shopee')
    if (!files.data.imports.some(f => f.kind === 'shopee_ads')) missing.push('Thiếu file quảng cáo Shopee')
  }
  const rules = alerts.data && Object.values(alerts.data.rules)
  const enabled = rules?.filter(r => r.enabled).length
  const hits = alerts.data?.results.filter(r => r.triggered).length
  const incomplete = alerts.data?.results.filter(r => {
    const rule = alerts.data?.rules[r.metric]
    return r.reason && rule?.enabled && rule.channels.includes(r.channel)
  }).length
  const access = workspace?.role === 'owner' ? 'Chủ sở hữu' : workspace?.role === 'admin' ? 'Quản trị viên' : workspace?.role
  const cards = [
    { label: 'Shop TikTok đã liên kết', value: listed?.length, text: listed ? listed.filter(s => s.enabled).length + ' shop bật đọc' : 'Chờ dữ liệu', Icon: Store, target: 'shops' },
    { label: 'Nguồn cần bổ sung', value: files.data && links.data ? missing.length : null, text: 'TikTok và Shopee', Icon: Cable, target: 'shops' },
    { label: 'Quy tắc đang bật', value: enabled == null ? null : enabled + ' / 6', text: 'Ngưỡng đã lưu', Icon: Settings2, target: 'alerts' },
    { label: 'Cảnh báo theo ngưỡng', value: hits, text: incomplete ? incomplete + ' lượt chưa đủ dữ liệu' : 'Trong kỳ đang xem', Icon: BellRing, target: 'alerts' },
  ] as const
  return <>
    <PageHeader title="Thiết lập tài chính" subtitle="Quản lý nguồn dữ liệu, cách tính báo cáo và các ngưỡng cần theo dõi."
      actions={<Link className="inline-flex items-center gap-1 rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm font-medium text-brand-700 hover:border-brand-300" to="/finance/alerts">
        Tất cả cảnh báo <ArrowUpRight size={16} /></Link>} />
    <div className="prd min-w-0 space-y-5" key={workspace?.id}>
      <section className="relative isolate overflow-hidden rounded-2xl bg-linear-to-br from-[#102f34] via-[#164d4e] to-[#0b756a] p-4 text-white shadow-sm sm:p-5">
        <div aria-hidden className="absolute -top-44 -right-20 -z-10 size-96 rounded-full border-[42px] border-white/5 ring-[42px] ring-white/5" />
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-sm"><span className="size-2 shrink-0 rounded-full bg-orange-400" />
            <b className="break-words">{workspace?.name}</b><span className="text-teal-100">/ Tài chính</span>
          </div>
          <button className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-xs text-teal-50" onClick={() => open('access')}>
            <ShieldCheck size={15} />{access}<ArrowUpRight size={13} />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4 lg:gap-3">
          {cards.map(({ label, value, text, Icon, target }) => <button key={label} onClick={() => open(target)}
            className="flex min-w-0 flex-col justify-between rounded-xl border border-white/10 bg-white/8 p-3 text-left transition hover:bg-white/15 sm:p-4">
            <span className="flex w-full items-start justify-between gap-1 text-xs font-medium text-teal-50">{label}<Icon size={16} className="shrink-0 text-orange-200" /></span>
            <strong className="my-1 text-2xl tracking-tight">{value ?? '—'}</strong>
            <span className="text-xs text-teal-100">{text}</span>
          </button>)}
        </div>
      </section>
      <div className="max-sm:[&_[role=tablist]]:flex-wrap max-sm:[&_[role=tab]]:flex-1 max-sm:[&_[role=tab]]:px-2 max-sm:[&_[role=tab]]:text-[13px]">
        <Tabs<Panel> label="Thiết lập tài chính" value={tab} onChange={open} tabs={panels.map(([id, label]) => [id, label])} />
      </div>
      {tab === 'shops' && <>
        {!!missing.length && <div className="flex items-start gap-2 rounded-xl border border-orange-100 bg-orange-50 px-4 py-3 text-sm text-orange-900">
          <CircleAlert size={18} className="mt-0.5 shrink-0" /><span>{missing.join(' · ')}</span>
        </div>}
        <ConnectionSettings />
      </>}
      <div hidden={tab !== 'formula'}>
        {settings.isLoading && <Spinner />}<ErrorBox error={settings.error} onRetry={() => settings.refetch()} />
        {settings.data && <FormulaSettings data={settings.data} />}
      </div>
      <div hidden={tab !== 'alerts'}>
        {alerts.isLoading && <Spinner />}<ErrorBox error={alerts.error} onRetry={() => alerts.refetch()} />
        <AlertSettings data={alerts.data} from={from} to={to} />
      </div>
      {tab === 'access' && <div className="space-y-4">
        <Card title="Quyền truy cập hiện tại" description="Quyền được quản lý trên hệ thống tài khoản chung.">
          <div className="flex flex-wrap items-center gap-4">
            <div className="mr-auto min-w-0 break-all"><b>{me?.full_name || me?.email}</b><p className="text-xs text-ink-500">{workspace?.name}</p></div>
            <Badge tone="green">{access}</Badge>
            <Link className="text-sm font-semibold text-brand-700" to="/master/accounts">Quản lý tài khoản ↗</Link>
          </div>
        </Card>
        <Members />
      </div>}
      {tab === 'history' && <SettingsHistory />}
    </div>
  </>
}

function Members() {
  const { workspace } = useAuth()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('admin')
  const add = useMutation({
    mutationFn: () => post(`/auth/workspaces/${workspace?.id}/members`, { email: email.trim(), role }),
    onSuccess: () => setEmail(''),
  })
  const canManage = workspace?.role === 'owner' || workspace?.role === 'admin'
  const chosen = ROLES.find((r) => r[0] === role)

  return (
    <Card title="Thành viên">
      <div className="space-y-4">
        <Notice tone="info">
          Chỉ <strong>Owner</strong> và <strong>Admin</strong> được dùng module Tài chính (mọi dữ liệu và thiết lập trong trang này). Manager, Accountant và Viewer có thể là thành viên của workspace nhưng không xem được tài chính. Người được thêm phải có sẵn tài khoản ComsFlow; nếu chưa, hãy nhờ họ đăng ký trước.
        </Notice>
        {workspace && <p className="text-sm text-ink-700">Workspace hiện tại: <strong>{workspace.name}</strong> (vai trò của bạn: {workspace.role}).</p>}
        {!canManage && workspace && <Notice tone="warning">Chỉ Owner/Admin mới thêm hoặc đổi vai trò thành viên.</Notice>}
        <form className="grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); if (email.trim() && workspace) { add.reset(); add.mutate() } }}>
          <Field label="Email thành viên"><input type="email" required value={email} onChange={(e) => { add.reset(); setEmail(e.target.value) }} autoComplete="off" /></Field>
          <Field label="Vai trò"><select value={role} onChange={(e) => setRole(e.target.value)}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
          <Button type="submit" loading={add.isPending} disabled={!workspace || !email.trim()}>Thêm / đổi vai trò</Button>
        </form>
        {chosen && !chosen[2] && <p className="text-xs text-amber-800">Vai trò này không có quyền dùng module Tài chính.</p>}
        <p className="text-xs text-ink-500">Nếu email đã là thành viên, vai trò của họ sẽ được cập nhật.</p>
        <ErrorBox error={add.error} />
        {add.isSuccess && <Notice tone="success">Đã cập nhật thành viên.</Notice>}
      </div>
    </Card>
  )
}
