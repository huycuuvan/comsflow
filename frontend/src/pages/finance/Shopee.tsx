import ThresholdNotices from '../../components/finance/ThresholdNotices'
import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { ErrorBox, PageHeader, Spinner } from '../../components/ui'
import ShopeeSettingsCard from '../../components/shopee-settings'
import ShopeeDashboard from '../../components/finance/ShopeeDashboard'
import ShopeeImport from '../../components/finance/ShopeeImport'
import type { Report } from '../../components/finance/ShopeeTypes'
import { usePeriod } from '../../context/PeriodContext'
import { get } from '../../lib/api'

export default function Shopee() {
  const requested = useSearchParams()[0].get('report')
  const view = requested === 'orders' || requested === 'costs' ? requested : 'summary'
  const title = view === 'orders' ? 'Đơn hàng' : view === 'costs' ? 'Chi phí' : 'Báo cáo nhanh'
  const { from, to } = usePeriod()
  const q = useQuery({ queryKey: ['shopee', 'analysis', from, to], queryFn: () => get<Report>('/pnl/shopee/analysis', { date_from: from, date_to: to }) })
  return (
    <>
      <PageHeader title={title + ' · Shopee'} subtitle="Theo ngày đặt hàng · Đơn vị VND" actions={<ShopeeImport />} />
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error} onRetry={() => q.refetch()} />
      <ThresholdNotices channel="shopee" />
      {q.data && <ShopeeDashboard key={from + to + view} view={view} data={q.data} />}
      <details className="mt-5"><summary className="cursor-pointer text-sm font-medium">Giả định tính toán Shopee</summary><ShopeeSettingsCard /></details>
    </>
  )
}
