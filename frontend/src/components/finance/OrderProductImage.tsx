import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ImagePlus, Loader2, PackageOpen, ZoomIn } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { get, upload } from '../../lib/api'
import type { Profile } from '../production-model'
import { useAuthImage, useLookups } from '../production-parts'
import { Button, ErrorBox, Modal } from '../ui'

type PhotoProps = { code: string; name?: string; image?: string; compact?: boolean }
type Draft = { file: File | null; version: number }

function PhotoEditor({ profile, code, close }: { profile?: Profile; code: string; close: () => void }) {
  const qc = useQueryClient()
  const permissions = useLookups()
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const preview = useRef<HTMLImageElement>(null)
  useEffect(() => {
    if (!draft?.file || !preview.current) return
    const url = URL.createObjectURL(draft.file)
    preview.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [draft])
  const save = useMutation({
    meta: { success: 'Đã cập nhật ảnh sản phẩm.' },
    mutationFn: (change: Draft) => {
      const form = new FormData()
      form.append('product_code', code)
      form.append('version', String(change.version))
      if (change.file) form.append('image', change.file)
      else form.append('remove_image', 'true')
      return upload('/production/profiles', form)
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['production', 'profiles'] })
      close()
    },
  })
  if (permissions.isLoading) return <p>Đang kiểm tra quyền cập nhật ảnh…</p>
  if (permissions.error) return <ErrorBox error={permissions.error} />
  if (!permissions.data?.permissions.plan) return <p>Bạn chỉ có quyền xem ảnh.</p>
  if (!code) return <p>Để thêm ảnh, hãy liên kết sản phẩm với mã nội bộ trong <Link className="text-teal-700 underline" to="/production/analysis">TikTok Shop → Sản phẩm</Link>.</p>
  if (!profile) return <p>Hãy thêm mã {code} vào <Link className="text-teal-700 underline" to="/production/products">SKU &amp; ảnh</Link> trước khi tải ảnh lên.</p>

  function choose(file: File, version: number) {
    setReady(false)
    setDraft(null)
    save.reset()
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError('Chọn ảnh JPG, PNG hoặc WebP tối đa 2 MB.')
      return
    }
    setError('')
    setDraft({ file, version })
  }
  return <div className="space-y-3 border-t border-ink-100 pt-4">
    <p>Ảnh chung của <b>{code}</b> dùng cho Tài chính và Sản xuất. Ảnh trên TikTok và ảnh riêng từng màu vẫn giữ nguyên.</p>
    <ErrorBox error={save.error} />
    {error && <p className="text-danger" role="alert">{error}</p>}
    {draft ? <>
      {draft.file ? <div>
        <p className="mb-2 font-semibold text-teal-800">Xem trước ảnh mới</p>
        <img ref={preview} className="mx-auto max-h-56 max-w-full rounded-lg object-contain" alt="Ảnh chờ lưu"
          onLoad={() => setReady(true)} onError={() => { setDraft(null); setError('Không đọc được ảnh. Hãy chọn tệp khác.') }} />
      </div> : <p className="font-medium text-danger">Gỡ ảnh chung của {code}? Báo cáo sẽ dùng ảnh TikTok nếu có.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={save.isPending} onClick={() => { setDraft(null); save.reset() }}>Hủy</Button>
        <Button variant={draft.file ? 'primary' : 'danger'} disabled={!!draft.file && !ready} loading={save.isPending}
          onClick={() => save.mutate(draft)}>{draft.file ? 'Lưu ảnh' : 'Xác nhận gỡ'}</Button>
      </div>
    </> : <>
      <input ref={input} hidden type="file" accept="image/jpeg,image/png,image/webp" aria-label="Chọn ảnh sản phẩm"
        onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) choose(file, profile.version) }} />
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => input.current?.click()}><ImagePlus size={16} />{profile.image_url ? 'Đổi ảnh' : 'Tải ảnh lên'}</Button>
        {profile.image_url && <Button variant="secondary" onClick={() => { setError(''); setDraft({ file: null, version: profile.version }) }}>Gỡ ảnh</Button>}
        <span className="text-xs text-ink-500">JPG, PNG, WebP · Tối đa 2 MB</span>
      </div>
    </>}
  </div>
}

export default function OrderProductImage({ code, name, image, compact }: PhotoProps) {
  const { workspace, me } = useAuth()
  const qc = useQueryClient()
  // The period report only has internal codes. Reuse photos seen in the order list, without another TikToday call.
  const photoKey = ['tiktok', 'order-photo', workspace?.id, me?.id, code]
  const seen = useQuery<string>({ queryKey: photoKey, queryFn: skipToken })
  useEffect(() => {
    if (code && image?.startsWith('https://')) {
      qc.setQueryData(['tiktok', 'order-photo', workspace?.id, me?.id, code], image)
    }
  }, [qc, code, image, workspace?.id, me?.id])
  const canRead = !!workspace?.can.modules?.production?.read
  const profiles = useQuery({
    queryKey: ['production', 'profiles', workspace?.id, me?.id], queryFn: () => get<Profile[]>('/production/profiles'),
    enabled: canRead && !!code, staleTime: 30_000,
    select: rows => rows.find(p => p.product_code === code),
  })
  const profile = canRead && code ? profiles.data : undefined
  return <Photo key={profile?.image_url ?? ''} profile={profile} canRead={canRead}
    pending={profiles.isLoading} error={canRead && code ? profiles.error : null}
    code={code} name={name} image={image || seen.data} compact={compact} />
}

function Photo({ profile, canRead, pending, error, code, name, image, compact }: PhotoProps & {
  profile?: Profile; canRead: boolean; pending: boolean; error: unknown
}) {
  const [open, setOpen] = useState(false)
  const [failed, setFailed] = useState<string[]>([])
  // Authenticated requests are reserved for internal photos. TikTok URLs go directly to the browser.
  const local = useAuthImage(profile?.image_url)
  const photo = useQuery({ queryKey: ['production', 'image', profile?.image_url], queryFn: skipToken })
  const loading = pending || (!!profile?.image_url && !local && !photo.error)
  const manual = local && !failed.includes(local) ? local : null
  const remote = image?.startsWith('https://') && !failed.includes(image) ? image : null
  const src = loading ? null : manual || remote
  const label = code || name || 'sản phẩm'
  const action = (src ? 'Phóng to ảnh ' : 'Ảnh sản phẩm ') + label
  const source = loading ? 'Đang tải ảnh…' : manual ? 'Ảnh đã tải lên' : remote ? 'Ảnh từ TikTok Shop' : 'Chưa có ảnh'
  const fail = () => { if (src) setFailed(prev => [...prev, src]) }
  return <div className="shrink-0" onClick={e => e.stopPropagation()}>
    <button type="button" title={action} aria-label={action} onClick={() => setOpen(true)}
      className={'group relative grid place-items-center overflow-hidden rounded-xl border border-teal-100 bg-teal-50 text-teal-700 hover:border-teal-500 ' + (compact ? 'size-10' : 'size-12 sm:size-14')}>
      {src ? <>
        <img loading="lazy" referrerPolicy="no-referrer" className="absolute inset-0 size-full object-cover" alt="" src={src} onError={fail} />
        <ZoomIn size={20} className="relative rounded-full bg-white/90 p-0.5 opacity-0 group-hover:opacity-100 group-focus:opacity-100" />
      </> : loading ? <Loader2 size={18} className="animate-spin" /> : <PackageOpen size={21} />}
    </button>
    {open && <Modal open wide title={'Ảnh sản phẩm · ' + label} subtitle={code ? name || profile?.name : undefined} onClose={() => setOpen(false)}>
      <div className="space-y-4 text-sm text-ink-600">
        <figure className="rounded-xl bg-ink-50 p-3 text-center">
          {src && <img className="mx-auto mb-3 max-h-[52vh] max-w-full rounded-lg object-contain" alt={label} src={src} referrerPolicy="no-referrer" onError={fail} />}
          <figcaption>{source}</figcaption>
        </figure>
        {failed.length > 0 && <p role="alert">Không tải được {manual || !profile?.image_url ? 'ảnh TikTok' : 'ảnh đã lưu'}. <button className="underline" onClick={() => setFailed([])}>Thử lại</button></p>}
        <ErrorBox error={error || photo.error} />
        {canRead && !pending && !error && <PhotoEditor code={code} profile={profile} close={() => setOpen(false)} />}
      </div>
    </Modal>}
  </div>
}
