import { isClaimSetupPending } from '@/lib/admin/claim-setup-pending'
import { isStripeConnected } from '@/lib/admin/platform-stage'

export type FulfillmentGym = {
  owner_id?: string | null
  is_pre_listed?: boolean | null
  owner?: {
    role?: string | null
    placeholder_account?: boolean | null
    claim_password_set?: boolean | null
  } | null
  payout_rail?: string | null
  wise_payout_ready?: boolean | null
  stripe_account_id?: string | null
  stripe_connect_verified?: boolean | null
}

export const AWAITING_GYM_STATUS = 'pending_confirmation'

/** Match the orphan-gyms workflow; payout readiness alone doesn't make a gym unclaimed. */
export function needsManualGymContact(gym: FulfillmentGym): boolean {
  return !gym.owner_id ||
    gym.owner?.role === 'admin' ||
    isClaimSetupPending(gym.owner) ||
    (!gym.owner && gym.is_pre_listed === true)
}

export function hasConfiguredGymPayout(gym: FulfillmentGym): boolean {
  return gym.payout_rail === 'wise' ? gym.wise_payout_ready === true : isStripeConnected(gym)
}

export function needsGymConfirmation(gym: FulfillmentGym, gymConfirmedAt?: string | null): boolean {
  return needsManualGymContact(gym) && !gymConfirmedAt
}

export function canRecordGymConfirmation(status: string, stripeStatus?: string | null): boolean {
  return status === 'paid' || status === 'completed' ||
    (['confirmed', 'pending', AWAITING_GYM_STATUS].includes(status) && stripeStatus === 'requires_capture')
}

const CLOSED_BOOKING_STATUSES = new Set([
  'cancelled',
  'declined',
  'cancelled_by_gym',
  'cancelled_by_traveller',
  'no_show',
  'refunded',
  'disputed',
  'completed',
])

/** Contacting the gym is independent of whether the card hold can still be captured. */
export function canContactGymForBooking(status: string, gymConfirmedAt?: string | null): boolean {
  return !gymConfirmedAt && !CLOSED_BOOKING_STATUSES.has(status)
}

/** Only use unambiguous international numbers; Thai mobile/landline numbers commonly have a local 0 prefix. */
export function gymWhatsAppNumber(phone?: string | null, country?: string | null): string | null {
  let number = phone?.trim().replace(/[\s().-]/g, '') ?? ''
  if (number.startsWith('+')) number = number.slice(1)
  else if (number.startsWith('00')) number = number.slice(2)
  else if (/^(thailand|th|tha)$/i.test(country?.trim() ?? '')) {
    if (/^0\d{8,9}$/.test(number)) number = `66${number.slice(1)}`
    else if (!/^66\d{8,9}$/.test(number)) return null
  } else return null
  return /^[1-9]\d{6,14}$/.test(number) ? number : null
}

function oneLine(value?: string | null): string {
  return value?.trim().replace(/\s+/g, ' ') ?? ''
}

export function buildGymBookingMessage(input: {
  gymName: string
  guestName?: string | null
  startDate: string
  endDate: string
  packageName?: string | null
  variantName?: string | null
  discipline?: string | null
  trainingTier?: string | null
  responseUrl?: string | null
}): string {
  const packageDetails = [input.packageName, input.variantName].map(oneLine).filter(Boolean).join(' — ')
  const training = [
    oneLine(input.discipline),
    input.trainingTier === 'once_daily' ? 'once daily' :
      input.trainingTier === 'twice_daily' ? 'twice daily' : '',
  ].filter(Boolean).join(', ')

  return [
    `Hi ${oneLine(input.gymName)}! I’m with CombatStay and would like to book for ${oneLine(input.guestName) || 'a guest'}.`,
    input.startDate === input.endDate ? `Date: ${input.startDate}` : `Dates: ${input.startDate} to ${input.endDate}`,
    ...(packageDetails ? [`Package: ${packageDetails}`] : []),
    ...(training ? [`Training: ${training}`] : []),
    '',
    input.responseUrl
      ? `Please accept, decline, or suggest other dates here: ${input.responseUrl}`
      : 'Could you confirm availability and your total price for these dates? If you have space, please let me know how to reserve and pay. Thanks!',
  ].join('\n')
}

/** Gross up a gym's quote so the gym still receives its full rate after the fee is deducted. */
export function guestPriceForGymQuote(quote: number, feeRate: number): number | null {
  if (!Number.isFinite(quote) || quote <= 0 || !Number.isFinite(feeRate) || feeRate < 0 || feeRate >= 1) {
    return null
  }
  const quoteCents = Math.round(quote * 100)
  if (!Number.isSafeInteger(quoteCents) || quoteCents <= 0) return null
  // Both the stored total and platform fee are rounded to two decimals at checkout.
  const totalCents = Math.ceil(quoteCents / (1 - feeRate) - 1e-8)
  return Number.isSafeInteger(totalCents) ? totalCents / 100 : null
}
