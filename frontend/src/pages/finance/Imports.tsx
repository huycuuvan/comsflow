import { Link } from 'react-router-dom'
import ConnectionSettings from '../../components/finance/ConnectionSettings'
import ImportCoverage from '../../components/imports-coverage'
import ImportHistory from '../../components/imports-history'
import ImportWizard from '../../components/imports-wizard'
import { PageHeader } from '../../components/ui'

export default function Imports() {
  return <>
    <PageHeader title="Kết nối API & nhập file" subtitle="Quản lý shop của từng kênh, nhập file TikTok, Shopee, ADS, payout và sao kê."
      actions={<Link to="/finance/settings" className="text-sm font-semibold text-brand-700 hover:underline">Thiết lập tài chính →</Link>} />
    <div className="space-y-6">
      <ConnectionSettings />
      <ImportWizard />
      <ImportCoverage />
      <ImportHistory />
    </div>
  </>
}
