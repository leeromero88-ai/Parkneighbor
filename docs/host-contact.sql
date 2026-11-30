-- Host contact: a phone number and optional arrival instructions per listing.
-- Shown only to drivers with a confirmed booking. NULL = host left no contact.
-- Safe to run more than once.
ALTER TABLE listings ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE listings ADD COLUMN IF NOT EXISTS arrival_instructions text;
