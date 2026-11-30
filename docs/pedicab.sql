-- Pedicab add-on: the price (in cents) a driver agreed to pay for a pedicab
-- ride with this booking. NULL means no pedicab. Safe to run more than once.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS pedicab_price integer;
