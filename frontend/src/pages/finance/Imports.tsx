import { Link } from 'react-router-dom'
import ConnectionSettings from '../../components/finance/ConnectionSettings'
import { PageHeader } from '../../components/ui'

export default function Imports() {
  return <>
    <PageHeader title="Kết nối API" subtitle="Kiểm tra nguồn dữ liệu và quản lý shop của từng kênh."
      actions={<Link to="/finance/settings" className="text-sm font-semibold text-brand-700 hover:underline">Thiết lập tài chính →</Link>} />
    <ConnectionSettings />
  </>
}
