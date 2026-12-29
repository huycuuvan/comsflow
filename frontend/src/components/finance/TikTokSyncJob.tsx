import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { RefreshCw } from 'lucide-react'
import { get, post } from '../../lib/api'
import { fmtDate, fmtNum } from '../../lib/format'
import { Button, ErrorBox, Notice, toast } from '../ui'

/** Background sync of TikTok data: the server reads day by day and keeps what it has read. */
export type SyncJob = {
  id: string; status: 'running' | 'done' | 'failed' | 'cancelled'; from: string; to: string
  total: number; done: number; failed: number
  errors: { day: string; kind: 'orders' | 'bills'; message: string }[]
}

const endpoint = '/pnl/tiktok/sync/job'
const queryKey = ['tiktok', 'sync-job']
const kinds = { orders: 'Đơn hàng', bills: 'Sao kê' }

function useSyncJob() {
  return useQuery({
    queryKey,
    queryFn: () => get<SyncJob | null>(endpoint),
    refetchInterval: (query) => query.state.data?.status === 'running' ? 2000 : false,
  })
}

export function SyncButton({ from, to, refresh = false, size = 'sm', label }:
  { from: string; to: string; refresh?: boolean; size?: 'sm' | 'md'; label?: string }) {
  const cache = useQueryClient()
  const job = useSyncJob()
  const start = useMutation({
    mutationFn: () => post<SyncJob>(endpoint, undefined, { date_from: from, date_to: to, refresh }),
    onSuccess: (made) => {
      cache.setQueryData(queryKey, made)
      if (made.total === 0) toast.success('Kỳ này đã có đủ dữ liệu, không cần lấy thêm.')
    },
    onError: (error) => toast.error(error.message),
  })
  return (
    <Button size={size} variant={refresh ? 'ghost' : 'secondary'} loading={start.isPending}
      disabled={job.data?.status === 'running'} onClick={() => start.mutate()}>
      <RefreshCw size={14} />{label ?? (refresh ? 'Tải lại toàn bộ kỳ' : 'Đồng bộ API')}
    </Button>
  )
}

/** Shows the running or unfinished job, and reloads the TikTok screens as days arrive. */
export function SyncProgress() {
  const cache = useQueryClient()
  const job = useSyncJob()
  const before = useRef<SyncJob['status'] | undefined>(undefined)
  const act = useMutation({
    mutationFn: (what: 'cancel' | 'resume') => post<SyncJob>(`${endpoint}/${what}`),
    onSuccess: (made) => cache.setQueryData(queryKey, made),
    onError: (error) => toast.error(error.message),
  })
  const status = job.data?.status

  useEffect(() => {
    if (before.current === 'running' && status && status !== 'running') {
      void cache.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'tiktok' && q.queryKey[1] !== 'sync-job' })
      if (status === 'done') toast.success('Đã đồng bộ xong dữ liệu TikTok.')
    }
    before.current = status
  }, [status, cache])

  if (job.error) return <ErrorBox error={job.error} onRetry={() => job.refetch()} />
  const d = job.data
  if (!d || d.status === 'done') return null
  const percent = d.total ? Math.floor((d.done / d.total) * 100) : 0
  const running = d.status === 'running'
  return (
    <Notice tone={d.status === 'failed' ? 'warning' : 'info'}>
      <div className="space-y-2" aria-live="polite">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>
            {running ? 'Đang đồng bộ' : d.status === 'failed' ? 'Đồng bộ chưa xong' : 'Đã huỷ đồng bộ'}
            {' '}{fmtDate(d.from)} → {fmtDate(d.to)} · {fmtNum(d.done)}/{fmtNum(d.total)} phần
          </b>
          <Button size="sm" variant="secondary" loading={act.isPending} onClick={() => act.mutate(running ? 'cancel' : 'resume')}>
            {running ? 'Huỷ' : 'Chạy tiếp'}
          </Button>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-label="Tiến độ đồng bộ"
          aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full bg-brand-600 transition-[width]" style={{ width: percent + '%' }} />
        </div>
        {running && <p className="text-xs">Máy chủ lấy từng ngày và lưu lại ngay. Có thể đóng trang, việc vẫn chạy.</p>}
        {d.failed > 0 && <p className="text-xs">{fmtNum(d.failed)} phần bị lỗi. Phần đã xong vẫn được giữ.</p>}
        {d.errors.map((e) => <p key={e.kind + e.day} className="break-words text-xs">{kinds[e.kind]} {fmtDate(e.day)}: {e.message}</p>)}
      </div>
    </Notice>
  )
}
