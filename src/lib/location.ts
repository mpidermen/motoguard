import { supabase } from "./supabase";

// Sesuai tabel public.location_logs.
export type LocationLog = {
  id: number;
  vehicle_id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  speed: number | null;
  altitude: number | null;
  source: string | null;
  recorded_at: string;
};

const COLUMNS =
  "id, vehicle_id, latitude, longitude, accuracy, speed, altitude, source, recorded_at";

// Lokasi terakhir yang benar-benar tersimpan di backend (bukan lokasi palsu).
// RLS memastikan hanya kendaraan milik pengguna yang bisa dibaca.
export async function fetchLastLocation(vehicleId: string) {
  const { data, error } = await supabase
    .from("location_logs")
    .select(COLUMNS)
    .eq("vehicle_id", vehicleId)
    .order("recorded_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return { data: (data as LocationLog | null) ?? null, error };
}

export function secondsSince(iso: string): number {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.floor((Date.now() - ms) / 1000));
}

export function formatCoordinate(value: number): string {
  return value.toFixed(6);
}
