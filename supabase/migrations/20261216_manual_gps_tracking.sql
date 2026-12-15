-- Migrasi: Dukungan status pelacakan GPS manual dan status fix GPS pada tabel devices.
-- Aman dijalankan berulang kali (idempotent) dan kompatibel dengan skema MotoGuard saat ini.
--
-- Catatan:
-- - public.device_commands & public.create_device_command sudah mendukung
--   'ENABLE_MANUAL_TRACKING' dan 'DISABLE_MANUAL_TRACKING'.
-- - public.location_logs.source sudah mendukung 'gps' dan 'manual'.
-- - Kolom baru ini hanya menyimpan status pelacakan manual perangkat secara independen
--   dari status keamanan (security_events.security_state).

ALTER TABLE public.devices
  ADD COLUMN IF NOT EXISTS manual_tracking_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS manual_tracking_updated_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS gps_has_fix boolean,
  ADD COLUMN IF NOT EXISTS gps_updated_at timestamp with time zone;

COMMENT ON COLUMN public.devices.manual_tracking_enabled IS
  'Status pelacakan GPS manual yang sedang aktif di ESP32 (independen dari status ARM/DISARM).';

COMMENT ON COLUMN public.devices.manual_tracking_updated_at IS
  'Waktu terakhir status pelacakan GPS manual diperbarui oleh perangkat.';

COMMENT ON COLUMN public.devices.gps_has_fix IS
  'Apakah modul GPS perangkat saat ini memiliki sinyal fix yang valid.';

COMMENT ON COLUMN public.devices.gps_updated_at IS
  'Waktu terakhir status fix GPS atau koordinat diterima dari perangkat.';
