-- Events table and first events. Run in the Neon SQL Editor.
-- Times are stored in UTC. Windows run 8:00 AM to midnight Eastern.
CREATE TABLE IF NOT EXISTS events (
  id serial PRIMARY KEY,
  name text NOT NULL,
  starts_at timestamp,
  window_start timestamp NOT NULL,
  window_end timestamp NOT NULL
);

INSERT INTO events (name, starts_at, window_start, window_end) VALUES
  ('Usher & Chris Brown: The R&B Tour', NULL,                  '2026-12-03 13:00', '2026-12-04 05:00'),
  ('Usher & Chris Brown: The R&B Tour', NULL,                  '2026-12-05 13:00', '2026-12-06 05:00'),
  ('Dolphins vs Bears',                 '2026-12-13 18:00',    '2026-12-13 13:00', '2026-12-14 01:00'),
  ('Dolphins vs Chargers',              '2026-12-27 18:00',    '2026-12-27 13:00', '2026-12-28 01:00'),
  ('Dolphins vs Bills',                 '2027-01-03 18:00',    '2027-01-03 13:00', '2027-01-04 01:00');
