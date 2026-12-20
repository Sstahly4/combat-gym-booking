'use client'

import { useState, useEffect, useCallback } from 'react'
import { Calendar, User, Mail, Phone, MapPin, CreditCard, Package, Building2, FileText, CheckCircle2, AlertCircle, RefreshCw, X } from 'lucide-react'
import * as Dialog from '@radix-ui/react-dialog'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { BookingFulfillmentPanel, type AdminBookingDetails } from '@/components/admin/booking-fulfillment-panel'
import { bookingStatusDisplayLabel } from '@/lib/bookings/booking-lifecycle'
import { toCanonicalBookingStatus } from '@/lib/bookings/status-normalization'
import { useViewerMoneyFormatter } from '@/lib/hooks/use-viewer-money'

interface BookingDetailsModalProps {
  bookingId: string | null
  isOpen: boolean
  onClose: () => void
  onRefresh?: () => void
}

export function BookingDetailsModal({ bookingId, isOpen, onClose, onRefresh }: BookingDetailsModalProps) {
  const { formatPrimary, recordedNote } = useViewerMoneyFormatter()
  const [booking, setBooking] = useState<AdminBookingDetails | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [recordingManualPaid, setRecordingManualPaid] = useState(false)

  const fetchBookingDetails = useCallback(async (inBackground = false) => {
    if (!bookingId) return

    if (!inBackground) setLoading(true)
    setError(null)

    try {
      const url = `/api/admin/bookings/${encodeURIComponent(bookingId)}/fulfillment`
      const response = await fetch(url, {
        cache: 'no-store', // Ensure we get fresh data
        headers: {
          'Cache-Control': 'no-cache',
        }
      })
      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to fetch booking details')
      }

      setBooking(data)
    } catch (err: any) {
      console.error('Error fetching booking details:', err)
      setError(err.message || 'Failed to load booking details')
    } finally {
      setLoading(false)
    }
  }, [bookingId])

  useEffect(() => {
    if (isOpen && bookingId) {
      void fetchBookingDetails()
    } else {
      setBooking(null)
      setError(null)
    }
  }, [isOpen, bookingId, fetchBookingDetails])

  const formatDate = (dateString: string | null) => {
    if (!dateString) return 'N/A'
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    })
  }

  const formatDateTime = (dateString: string | null) => {
    if (!dateString) return 'N/A'
    return new Date(dateString).toLocaleString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })
  }

  const getStatusBadge = (status: string) => {
    const canonicalStatus = toCanonicalBookingStatus(status)
    const statusConfig: Record<string, { label: string; className: string }> = {
      pending: { label: 'Pending', className: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
      confirmed: { label: 'Confirmed', className: 'bg-green-100 text-green-800 border-green-200' },
      paid: { label: 'Paid', className: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
      declined: { label: 'Declined', className: 'bg-red-100 text-red-800 border-red-200' },
      completed: { label: 'Completed', className: 'bg-green-100 text-green-800 border-green-200' },
      cancelled: { label: 'Cancelled', className: 'bg-red-100 text-red-800 border-red-200' }
    }

    const config = statusConfig[canonicalStatus] || { label: canonicalStatus, className: 'bg-gray-100 text-gray-800 border-gray-200' }
    const label =
      status !== canonicalStatus ? bookingStatusDisplayLabel(status) : config.label
    return <Badge className={config.className}>{label}</Badge>
  }

  const handleCapturePayment = async () => {
    if (!bookingId || !booking) return

    setCapturing(true)
    try {
      const response = await fetch(`/api/bookings/${bookingId}/capture`, {
        method: 'POST',
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to capture payment')
      }

      // Refresh booking details
      await fetchBookingDetails()
      // Refresh the booking list in admin dashboard
      if (onRefresh) onRefresh()
      alert('Payment captured successfully! Confirmation email has been sent to the guest.')
    } catch (err: any) {
      console.error('Error capturing payment:', err)
      alert(`Failed to capture payment: ${err.message}`)
    } finally {
      setCapturing(false)
    }
  }

  const handleResendConfirmationEmail = async () => {
    if (!bookingId || !booking) return

    setSendingEmail(true)
    try {
      const response = await fetch(`/api/bookings/${bookingId}/resend-confirmation`, {
        method: 'POST',
      })

      const data = await response.json()

      if (!response.ok) {
        throw new Error(data.error || 'Failed to send email')
      }

      alert('Confirmation email has been resent to the guest.')
    } catch (err: any) {
      console.error('Error resending email:', err)
      alert(`Failed to resend email: ${err.message}`)
    } finally {
      setSendingEmail(false)
    }
  }

  const handleAcceptRequest = async () => {
    if (!bookingId || !booking) return
    setAccepting(true)
    try {
      const response = await fetch(`/api/bookings/${bookingId}/accept-request`, { method: 'POST' })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to accept booking')
      }
      alert('Request accepted. The guest will be emailed a link to complete payment (when Stripe is available for this gym).')
      await fetchBookingDetails(true)
      if (onRefresh) onRefresh()
    } catch (err: any) {
      console.error('Error accepting booking:', err)
      alert(`Failed to accept: ${err.message}`)
    } finally {
      setAccepting(false)
    }
  }

  const handleDeclineRequest = async () => {
    if (!bookingId || !booking) return
    if (!window.confirm('Decline this booking request? The guest will be notified.')) return
    setDeclining(true)
    try {
      const response = await fetch(`/api/bookings/${bookingId}/decline-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to decline booking')
      }
      await fetchBookingDetails(true)
      if (onRefresh) onRefresh()
    } catch (err: any) {
      console.error('Error declining booking:', err)
      alert(`Failed to decline: ${err.message}`)
    } finally {
      setDeclining(false)
    }
  }

  const handleRecordManualPayment = async () => {
    if (!bookingId || !booking) return
    if (
      !window.confirm(
        'Mark this booking as paid without Stripe? Use when payment was collected offline (bank transfer, cash, etc.) or the gym is not on Connect yet. The guest will receive the booking confirmation email if we have their address.'
      )
    ) {
      return
    }
    setRecordingManualPaid(true)
    try {
      const response = await fetch(`/api/admin/bookings/${bookingId}/record-manual-payment`, {
        method: 'POST',
      })
      const data = await response.json()
      if (!response.ok) {
        throw new Error(data.error || 'Failed to record manual payment')
      }
      alert(
        data.already_paid
          ? 'Booking was already marked paid.'
          : `Booking marked paid.${data.email_sent ? ' Confirmation email sent to guest.' : ' No confirmation email (missing guest email or send failed).'}`
      )
      await fetchBookingDetails(true)
      if (onRefresh) onRefresh()
    } catch (err: any) {
      console.error('Error recording manual payment:', err)
      alert(`Failed: ${err.message}`)
    } finally {
      setRecordingManualPaid(false)
    }
  }

  const handleSyncStripe = async () => {
    if (!bookingId || !booking) return

    setSyncing(true)
    try {
      const response = await fetch(`/api/bookings/${bookingId}/sync-stripe`, {
        method: 'POST',
      })

      const data = await response.json()

      if (!response.ok) {
        console.error('Sync error response:', data)
        throw new Error(data.error || 'Failed to sync with Stripe')
      }

      console.log('Sync response:', data)
      
      if (data.already_confirmed) {
        alert('Booking is already paid. Status is in sync with Stripe.')
        // Still refresh to ensure UI is up to date
        await fetchBookingDetails(true)
        // Force refresh with delay to ensure DB is updated
        setTimeout(() => {
          if (onRefresh) onRefresh()
        }, 500)
      } else if (data.synced || data.status_updated) {
        console.log('✅ Sync successful, status should be updated to paid')
        alert(`✅ Booking status synced! ${data.email_sent ? 'Confirmation email sent.' : 'Email not sent (no guest email).'}`)
        // Force refresh booking details immediately
        await fetchBookingDetails(true)
        // Refresh the booking list in admin dashboard with delay to ensure DB is updated
        setTimeout(() => {
          if (onRefresh) {
            console.log('Refreshing booking list...')
            onRefresh()
            // Also refresh modal data again after list refresh
            setTimeout(() => {
              console.log('Refreshing modal data again...')
              fetchBookingDetails(true)
            }, 500)
          }
        }, 1000)
      } else {
        console.log('❌ Sync failed:', data)
        alert(`Payment not captured in Stripe yet. Status: ${data.stripe_status}${data.message ? ` - ${data.message}` : ''}`)
        // Still refresh to show current status
        await fetchBookingDetails(true)
        if (onRefresh) onRefresh()
      }
    } catch (err: any) {
      console.error('Error syncing with Stripe:', err)
      alert(`Failed to sync with Stripe: ${err.message}`)
      // Always refresh UI even on error to reflect current DB/Stripe state
      await fetchBookingDetails(true)
      if (onRefresh) {
        setTimeout(() => {
          onRefresh()
        }, 500)
      }
    } finally {
      setSyncing(false)
    }
  }

  if (!isOpen) return null
  const actionBusy = accepting || declining || recordingManualPaid || capturing || syncing
  const isManualGym = booking?.fulfillment.manualGym === true
  const awaitingManualGym = isManualGym && !booking?.gym_confirmed_at

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => { if (!open) onClose() }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[101] max-h-[90svh] w-[calc(100%_-_2rem)] max-w-4xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg bg-white p-4 shadow-lg sm:p-6">
        <header className="relative mb-4 pr-10">
          <Dialog.Title className="flex flex-wrap items-center justify-between gap-2 text-xl font-semibold sm:text-2xl">
            <span>Booking Details</span>
            {booking && booking.booking_reference && (
              <span className="text-lg font-mono text-gray-600">#{booking.booking_reference}</span>
            )}
          </Dialog.Title>
          <Dialog.Description className="sr-only">Booking status, gym contact, guest details and payment actions.</Dialog.Description>
          <Dialog.Close asChild>
            <Button type="button" aria-label="Close booking details" size="icon" variant="ghost" className="absolute -right-2 -top-2">
              <X className="h-5 w-5" aria-hidden />
            </Button>
          </Dialog.Close>
        </header>

        {loading && (
          <div className="py-12 text-center">
            <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-gray-900 mx-auto"></div>
            <p className="mt-4 text-gray-600">Loading booking details...</p>
          </div>
        )}

        {error && (
          <div className="py-12 text-center">
            <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
            <p className="text-red-600">{error}</p>
            <Button onClick={() => fetchBookingDetails()} className="mt-4">Retry</Button>
          </div>
        )}

        {booking && !loading && !error && (
          <div className="space-y-6">
            <BookingFulfillmentPanel booking={booking} disabled={actionBusy}
              onUpdated={() => {
                void fetchBookingDetails(true)
                onRefresh?.()
              }} />
            {/* Booking Status */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center justify-between">
                  <span>Booking Status</span>
                  {awaitingManualGym && booking.fulfillment.canConfirmGym
                    ? <Badge className="border-amber-200 bg-amber-100 text-amber-900">Awaiting gym</Badge>
                    : getStatusBadge(booking.status)}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-gray-600">Created:</span>
                    <div className="font-medium">{formatDateTime(booking.created_at)}</div>
                  </div>
                  {booking.updated_at && (
                    <div>
                      <span className="text-gray-600">Last Updated:</span>
                      <div className="font-medium">{formatDateTime(booking.updated_at)}</div>
                    </div>
                  )}
                </div>
                {booking.booking_reference && (
                  <div className="pt-2 border-t">
                    <span className="text-gray-600">Reference:</span>
                    <div className="font-mono font-medium">{booking.booking_reference}</div>
                  </div>
                )}
                {booking.booking_pin && (
                  <div>
                    <span className="text-gray-600">PIN:</span>
                    <div className="font-mono font-medium">{booking.booking_pin}</div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Gym Information */}
            {booking.gym && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Building2 className="w-5 h-5" />
                    Gym Information
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  <div>
                    <span className="text-gray-600">Name:</span>
                    <div className="font-semibold text-lg">{booking.gym.name}</div>
                  </div>
                  {booking.gym.address && (
                    <div className="flex items-start gap-2">
                      <MapPin className="w-4 h-4 text-gray-500 mt-1 flex-shrink-0" />
                      <div>
                        <span className="text-gray-600">Address:</span>
                        <div className="text-sm">{booking.gym.address}</div>
                      </div>
                    </div>
                  )}
                  {(booking.gym.city || booking.gym.country) && (
                    <div>
                      <span className="text-gray-600">Location:</span>
                      <div className="text-sm">
                        {booking.gym.city}{booking.gym.city && booking.gym.country ? ', ' : ''}{booking.gym.country}
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Package & Variant */}
            {(booking.package || booking.variant) && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Package className="w-5 h-5" />
                    Package Details
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {booking.package && (
                    <div>
                      <span className="text-gray-600">Package:</span>
                      <div className="font-semibold">{booking.package.name}</div>
                      {booking.package.description && (
                        <div className="text-sm text-gray-600 mt-1">{booking.package.description}</div>
                      )}
                    </div>
                  )}
                  {booking.variant && (
                    <div className="pt-2 border-t">
                      <span className="text-gray-600">Accommodation Variant:</span>
                      <div className="font-semibold">{booking.variant.name}</div>
                      {booking.variant.description && (
                        <div className="text-sm text-gray-600 mt-1">{booking.variant.description}</div>
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Dates & Duration */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Calendar className="w-5 h-5" />
                  Dates & Duration
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-gray-600">Check-in:</span>
                    <div className="font-medium">{formatDate(booking.start_date)}</div>
                  </div>
                  <div>
                    <span className="text-gray-600">Check-out:</span>
                    <div className="font-medium">{formatDate(booking.end_date)}</div>
                  </div>
                </div>
                {booking.start_date && booking.end_date && (
                  <div className="pt-2 border-t">
                    <span className="text-gray-600">Duration:</span>
                    <div className="font-medium">
                      {Math.ceil((new Date(booking.end_date).getTime() - new Date(booking.start_date).getTime()) / (1000 * 60 * 60 * 24))} nights
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Guest Information */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <User className="w-5 h-5" />
                  Guest Information
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {booking.guest_name && (
                  <div className="flex items-center gap-2">
                    <User className="w-4 h-4 text-gray-500" />
                    <div>
                      <span className="text-gray-600">Name:</span>
                      <div className="font-medium">{booking.guest_name}</div>
                    </div>
                  </div>
                )}
                {booking.guest_email && (
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-gray-500" />
                    <div>
                      <span className="text-gray-600">Email:</span>
                      <div className="font-medium">{booking.guest_email}</div>
                    </div>
                  </div>
                )}
                {booking.guest_phone && (
                  <div className="flex items-center gap-2">
                    <Phone className="w-4 h-4 text-gray-500" />
                    <div>
                      <span className="text-gray-600">Phone:</span>
                      <div className="font-medium">{booking.guest_phone}</div>
                    </div>
                  </div>
                )}
                {booking.user_id && (
                  <div className="pt-2 border-t">
                    <span className="text-gray-600">User ID:</span>
                    <div className="font-mono text-sm">{booking.user_id}</div>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Training Details */}
            {(booking.discipline || booking.experience_level || booking.notes) && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <FileText className="w-5 h-5" />
                    Training Details
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {booking.discipline && (
                    <div>
                      <span className="text-gray-600">Discipline:</span>
                      <div className="font-medium">{booking.discipline}</div>
                    </div>
                  )}
                  {booking.experience_level && (
                    <div>
                      <span className="text-gray-600">Experience Level:</span>
                      <div className="font-medium">{booking.experience_level}</div>
                    </div>
                  )}
                  {booking.notes && (
                    <div>
                      <span className="text-gray-600">Notes:</span>
                      <div className="text-sm mt-1 whitespace-pre-wrap">{booking.notes}</div>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* Payment Information */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <CreditCard className="w-5 h-5" />
                  Payment Information
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {(() => {
                  const bookingCanonical = toCanonicalBookingStatus(booking.status)
                  const adminActionBusy = actionBusy
                  const showManualPaid =
                    (booking.status === 'pending' || booking.status === 'confirmed') &&
                    !booking.stripe_payment_intent_id

                  return (
                    <>
                <div className="grid grid-cols-2 gap-4">
                  {(() => {
                    const cur = booking.gym?.currency
                    const totalNote = recordedNote(booking.total_price, cur)
                    const feeNote =
                      booking.platform_fee != null && booking.platform_fee > 0
                        ? recordedNote(booking.platform_fee, cur)
                        : null
                    return (
                      <>
                        <div>
                          <span className="text-gray-600">Total price</span>
                          <div className="font-semibold text-lg">{formatPrimary(booking.total_price, cur)}</div>
                          {totalNote ? <p className="mt-0.5 text-xs text-gray-500">{totalNote}</p> : null}
                        </div>
                        {booking.platform_fee != null && booking.platform_fee > 0 ? (
                          <div>
                            <span className="text-gray-600">Platform fee</span>
                            <div className="font-medium">{formatPrimary(booking.platform_fee, cur)}</div>
                            {feeNote ? <p className="mt-0.5 text-xs text-gray-500">{feeNote}</p> : null}
                          </div>
                        ) : null}
                      </>
                    )
                  })()}
                </div>
                {booking.stripe_payment_intent_id && (
                  <div className="pt-2 border-t">
                    <span className="text-gray-600">Stripe Payment Intent:</span>
                    <div className="font-mono text-sm break-all">{booking.stripe_payment_intent_id}</div>
                  </div>
                )}
                {(bookingCanonical === 'pending' || bookingCanonical === 'confirmed') && (
                  <div className="pt-4 border-t space-y-3">
                    {bookingCanonical === 'pending' && !isManualGym && (
                      <>
                        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                          <Button
                            onClick={handleAcceptRequest}
                            className="w-full bg-[#003580] hover:bg-[#003580]/90 sm:flex-1"
                            disabled={adminActionBusy}
                          >
                            {accepting ? (
                              <>
                                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                                Accepting…
                              </>
                            ) : (
                              <>
                                <CheckCircle2 className="w-4 h-4 mr-2" />
                                Accept request
                              </>
                            )}
                          </Button>
                          <Button
                            onClick={handleDeclineRequest}
                            variant="destructive"
                            className="w-full sm:flex-1"
                            disabled={adminActionBusy}
                          >
                            {declining ? (
                              <>
                                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                                Declining…
                              </>
                            ) : (
                              'Decline request'
                            )}
                          </Button>
                        </div>
                        <p className="text-xs text-gray-500">
                          Same as the gym owner dashboard: accept sends the guest a link to pay by card when the gym
                          is on Stripe Connect.
                        </p>
                      </>
                    )}

                    {showManualPaid && (
                      <div className="rounded-md border border-amber-100 bg-amber-50/60 px-3 py-3 space-y-2">
                        <p className="text-xs font-medium text-amber-950">Offline / not in Stripe yet</p>
                        <p className="text-xs text-amber-900/90">
                          Use this only after the gym has confirmed and guest payment was collected outside CombatStay.
                          It marks the guest payment as received, not a transfer to the gym.
                        </p>
                        <Button
                          onClick={handleRecordManualPayment}
                          variant="outline"
                          className="w-full border-amber-200 bg-white hover:bg-amber-50"
                          disabled={adminActionBusy}
                        >
                          {recordingManualPaid ? (
                            <>
                              <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                              Recording…
                            </>
                          ) : (
                            'Record offline payment (mark paid)'
                          )}
                        </Button>
                      </div>
                    )}

                    {booking.stripe_payment_intent_id && bookingCanonical === 'confirmed' && !awaitingManualGym && (
                      <Button
                        onClick={handleCapturePayment}
                        className="w-full bg-[#003580] hover:bg-[#003580]/90"
                        disabled={adminActionBusy}
                      >
                        {capturing ? (
                          <>
                            <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                            Capturing Payment...
                          </>
                        ) : (
                          <>
                            <CreditCard className="w-4 h-4 mr-2" />
                            Capture Payment & Confirm Booking
                          </>
                        )}
                      </Button>
                    )}
                    {booking.stripe_payment_intent_id && !awaitingManualGym ? <>
                    <Button
                      onClick={handleSyncStripe}
                      variant="outline"
                      className="w-full"
                      disabled={adminActionBusy}
                    >
                      {syncing ? (
                        <>
                          <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                          Syncing...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="w-4 h-4 mr-2" />
                          Sync with Stripe (if already captured)
                        </>
                      )}
                    </Button>
                    <p className="text-xs text-gray-500 text-center">
                      Sync checks Stripe for a captured charge on this booking&apos;s PaymentIntent and updates the
                      database. Use it when you captured manually in the Stripe Dashboard.
                    </p>
                    </> : null}
                  </div>
                )}
                {(bookingCanonical === 'paid' || bookingCanonical === 'completed') && booking.guest_email && (
                  <div className="pt-4 border-t">
                    <Button
                      onClick={handleResendConfirmationEmail}
                      variant="outline"
                      className="w-full"
                      disabled={sendingEmail || adminActionBusy}
                    >
                      {sendingEmail ? (
                        <>
                          <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                          Sending...
                        </>
                      ) : (
                        <>
                          <Mail className="w-4 h-4 mr-2" />
                          Resend Confirmation Email
                        </>
                      )}
                    </Button>
                    <p className="text-xs text-gray-500 mt-2 text-center">
                      Resend the booking confirmed email to the guest
                    </p>
                  </div>
                )}
                    </>
                  )
                })()}
              </CardContent>
            </Card>

            {/* Additional Information */}
            <Card>
              <CardHeader>
                <CardTitle>Additional Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {booking.id && (
                  <div>
                    <span className="text-gray-600">Booking ID:</span>
                    <div className="font-mono text-xs">{booking.id}</div>
                  </div>
                )}
                {booking.gym_id && (
                  <div>
                    <span className="text-gray-600">Gym ID:</span>
                    <div className="font-mono text-xs">{booking.gym_id}</div>
                  </div>
                )}
                {booking.package_id && (
                  <div>
                    <span className="text-gray-600">Package ID:</span>
                    <div className="font-mono text-xs">{booking.package_id}</div>
                  </div>
                )}
                {booking.package_variant_id && (
                  <div>
                    <span className="text-gray-600">Variant ID:</span>
                    <div className="font-mono text-xs">{booking.package_variant_id}</div>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        <div className="flex justify-end pt-4 border-t">
          <Dialog.Close asChild><Button variant="outline">Close</Button></Dialog.Close>
        </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
