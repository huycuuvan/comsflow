import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ArrowLeft, ChartColumn, ChevronDown, LayoutDashboard, Settings, Wallet, type LucideIcon } from 'lucide-react'

type Item = { label: string; path?: string; icon?: LucideIcon; children?: Item[] }
const page = (label: string, path: string): Item => ({ label, path: '/finance' + path })
const channel = (label: string, path: string): Item => ({
  label, children: [page('Báo cáo nhanh', path), page('Đơn hàng', path + '?report=orders'), page('Chi phí', path + '?report=costs'),
    ...(path === '/tiktok' ? [page('Hoàn / Hủy', path + '?report=returns')] : [])],
})
const menu: Item[] = [
  { label: 'Tổng quan', icon: LayoutDashboard, children: [
    page('Tổng quan tài chính', ''), page('Kế hoạch & mục tiêu', '/cashbook'), page('So sánh kênh', '?report=compare'),
  ] },
  { label: 'Báo cáo P&L', icon: ChartColumn, children: [
    channel('TikTok Shop', '/tiktok'), channel('Shopee', '/shopee'), page('Bán lẻ', '/retail'),
  ] },
  { label: 'Quản trị chi phí', icon: Wallet, children: [
    page('Chi phí vận hành', '/expenses'), page('Giá vốn hàng hóa', '/costs'), page('Đối soát quyết toán', '/reconcile'),
  ] },
  { label: 'Cài đặt & kiểm soát', icon: Settings, children: [
    page('Kết nối API', '/imports'), page('Cảnh báo tài chính', '/alerts'), page('Thiết lập tài chính', '/settings'),
  ] },
]
const contains = (node: Item, path: string): boolean => node.path === path || !!node.children?.some((child) => contains(child, path))

function Branch({ item, path, close }: { item: Item; path: string; close: () => void }) {
  const active = contains(item, path)
  const Icon = item.icon
  const key = 'finance.nav.' + item.label
  const [expanded, setExpanded] = useState(() => {
    try { return active || (sessionStorage.getItem(key) ?? String(!!Icon)) === 'true' }
    catch { return active || !!Icon }
  })
  // The same row styles as the sidebar of the other modules.
  const row = 'flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition'
  if (item.path) return (
    <Link to={item.path} onClick={close} aria-current={active ? 'page' : undefined}
      className={row + (active ? ' bg-brand-50 font-semibold text-brand-700' : ' font-medium text-ink-700 hover:bg-muted hover:text-ink-900')}>
      <span aria-hidden className={active ? 'text-brand-600' : 'text-ink-300'}>•</span>{item.label}
    </Link>
  )
  return (
    <div>
      <button type="button" aria-expanded={expanded} onClick={() => {
        setExpanded(!expanded)
        try { sessionStorage.setItem(key, String(!expanded)) } catch { /* Bộ nhớ bị khóa */ }
      }} className={row + ' font-semibold hover:bg-muted ' + (active ? 'text-brand-700' : 'text-ink-900')}>
        {Icon && <Icon size={16} className={active ? 'text-brand-700' : 'text-ink-500'} />} {item.label}
        <ChevronDown size={14} className={'ml-auto text-ink-300 ' + (expanded ? '' : '-rotate-90')} />
      </button>
      {expanded && <div className="ml-3 border-l border-ink-100 pl-1.5">
        {item.children?.map((child) => <Branch key={child.label} item={child} path={path} close={close} />)}
      </div>}
    </div>
  )
}

export default function FinanceSidebar({ onClose }: { onClose: () => void }) {
  const { pathname, search } = useLocation()
  const report = new URLSearchParams(search).get('report')
  const requested = pathname + (report ? '?report=' + report : '')
  const path = menu.some((item) => contains(item, requested)) ? requested : pathname
  return (
    <div className="space-y-2">
      <Link to="/" onClick={onClose} className="flex min-h-10 items-center gap-2.5 rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13px] font-semibold text-ink-700 transition hover:bg-subtle"><ArrowLeft size={16} aria-hidden /> Tất cả phân hệ</Link>
      <div className="border-b border-ink-100 px-2 pb-3 pt-1 text-lg font-bold text-ink-900">Tài chính <span className="text-brand-600">/</span> P&amp;L</div>
      {menu.map((item) => <Branch key={item.label + path} item={item} path={path} close={onClose} />)}
    </div>
  )
}
