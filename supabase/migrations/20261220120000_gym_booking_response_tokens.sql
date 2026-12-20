-- Magic-link booking requests for gyms that confirm from WhatsApp.
-- Tokens are stored hashed. The plaintext is only placed in the gym message.

CREATE TABLE IF NOT EXISTS public.gym_booking_response_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  gym_id UUID NOT NULL REFERENCES public.gyms(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_plain TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ,
  response TEXT CHECK (response IS NULL OR response IN ('accepted', 'declined', 'suggested', 'expired')),
  suggestion TEXT,
  revoked_at TIMESTAMPTZ,
  whatsapp_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT TIMEZONE('utc'::text, NOW())
);

CREATE INDEX IF NOT EXISTS idx_gym_booking_response_tokens_booking_id
  ON public.gym_booking_response_tokens(booking_id);

CREATE INDEX IF NOT EXISTS idx_gym_booking_response_tokens_expires_at
  ON public.gym_booking_response_tokens(expires_at)
  WHERE responded_at IS NULL AND revoked_at IS NULL;

ALTER TABLE public.gym_booking_response_tokens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins manage gym booking response tokens" ON public.gym_booking_response_tokens;
CREATE POLICY "Admins manage gym booking response tokens"
  ON public.gym_booking_response_tokens
  FOR ALL
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

COMMENT ON TABLE public.gym_booking_response_tokens IS
  'Hashed magic links sent to a gym so they can accept, decline, or suggest changes for a booking without signing in.';
