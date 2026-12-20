import { redirect } from 'next/navigation'

export default function WhatsAppImportRedirectPage() {
  redirect('/admin/gyms/bulk-import')
}
