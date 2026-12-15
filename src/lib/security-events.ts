import type { ComponentProps } from "react";
import type { Ionicons } from "@expo/vector-icons";

// Tipe dan metadata kejadian keamanan (tabel public.security_events).
// event_type dikirim oleh firmware ESP32 lewat device-api.

export type IconName = ComponentProps<typeof Ionicons>["name"];

export type SecurityEventRow = {
  id: number;
  vehicle_id: string;
  event_type: string;
  security_state: string;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
};

export const EVENT_COLUMNS =
  "id, vehicle_id, event_type, security_state, description, latitude, longitude, created_at";

// Tabel security_events TIDAK punya kolom urgensi, jadi urgensi ditentukan
// di aplikasi berdasarkan event_type.
export type Urgency = "danger" | "warning" | "info" | "safe";

export type EventCategory = "security" | "status" | "device";

export const URGENCY_STYLE: Record<
  Urgency,
  { label: string; color: string; bg: string }
> = {
  danger: { label: "Bahaya", color: "#DC3E42", bg: "#FDECEC" },
  warning: { label: "Waspada", color: "#C97A12", bg: "#FFF4E0" },
  info: { label: "Info", color: "#2B6BE6", bg: "#EAF1FF" },
  safe: { label: "Aman", color: "#159962", bg: "#E8F8F0" },
};

export const URGENCY_STYLE_DARK: Record<
  Urgency,
  { label: string; color: string; bg: string }
> = {
  danger: { label: "Bahaya", color: "#F87171", bg: "rgba(248, 113, 113, 0.16)" },
  warning: { label: "Waspada", color: "#FBBF24", bg: "rgba(251, 191, 36, 0.16)" },
  info: { label: "Info", color: "#60A5FA", bg: "rgba(96, 165, 250, 0.16)" },
  safe: { label: "Aman", color: "#34D399", bg: "rgba(52, 211, 153, 0.15)" },
};

export function getUrgencyStyle(urgency: Urgency, isDark: boolean) {
  return isDark ? URGENCY_STYLE_DARK[urgency] : URGENCY_STYLE[urgency];
}

export type EventMeta = {
  label: string;
  fallbackDescription: string;
  urgency: Urgency;
  icon: IconName;
  category: EventCategory;
  categoryLabel: string;
};

const EVENT_META: Record<string, EventMeta> = {
  SECURITY_ARMED: {
    label: "Keamanan diaktifkan",
    fallbackDescription: "Sistem keamanan motor diaktifkan (ARM).",
    urgency: "safe",
    icon: "shield-checkmark-outline",
    category: "status",
    categoryLabel: "Perubahan Status",
  },
  SECURITY_DISARMED: {
    label: "Keamanan dinonaktifkan",
    fallbackDescription: "Sistem keamanan motor dinonaktifkan (DISARM).",
    urgency: "info",
    icon: "lock-open-outline",
    category: "status",
    categoryLabel: "Perubahan Status",
  },
  THEFT_DETECTED: {
    label: "Dugaan pencurian",
    fallbackDescription: "Perangkat mendeteksi motor berpindah tanpa izin.",
    urgency: "danger",
    icon: "warning-outline",
    category: "security",
    categoryLabel: "Notifikasi Keamanan",
  },
  SUSPICIOUS_POSITION: {
    label: "Posisi motor mencurigakan",
    fallbackDescription: "Perubahan posisi atau kemiringan motor terdeteksi.",
    urgency: "warning",
    icon: "alert-circle-outline",
    category: "security",
    categoryLabel: "Notifikasi Keamanan",
  },
  GPS_STANDBY: {
    label: "Verifikasi GPS dimulai",
    fallbackDescription:
      "Kemiringan bertahan lama; GPS dan getaran mulai diverifikasi.",
    urgency: "warning",
    icon: "navigate-outline",
    category: "device",
    categoryLabel: "Aktivitas Perangkat",
  },
  GPS_BASELINE_UNAVAILABLE: {
    label: "Titik awal GPS belum ada",
    fallbackDescription:
      "Perpindahan belum bisa diverifikasi karena belum ada titik awal GPS.",
    urgency: "warning",
    icon: "locate-outline",
    category: "device",
    categoryLabel: "Aktivitas Perangkat",
  },
  VERIFICATION_TIMEOUT: {
    label: "Verifikasi tidak terbukti",
    fallbackDescription:
      "Tidak ada perpindahan GPS dan getaran yang terbukti; perangkat tetap memantau.",
    urgency: "info",
    icon: "hourglass-outline",
    category: "device",
    categoryLabel: "Aktivitas Perangkat",
  },
  SUSPICION_CLEARED: {
    label: "Kecurigaan dibatalkan",
    fallbackDescription: "Kondisi motor kembali normal.",
    urgency: "safe",
    icon: "checkmark-circle-outline",
    category: "status",
    categoryLabel: "Perubahan Status",
  },
};

function humanize(eventType: string): string {
  const text = eventType.replace(/_/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// Jenis kejadian yang belum dikenal tetap ditampilkan apa adanya.
export function getEventMeta(eventType: string): EventMeta {
  return (
    EVENT_META[eventType] ?? {
      label: humanize(eventType),
      fallbackDescription: "Kejadian keamanan dari perangkat.",
      urgency: "info",
      icon: "time-outline",
      category: "device",
      categoryLabel: "Aktivitas Perangkat",
    }
  );
}

export function describeSecurityState(state: string): string {
  switch (state) {
    case "ARMED":
      return "Aktif (ARM)";
    case "DISARMED":
      return "Nonaktif (DISARM)";
    case "SUSPECT":
      return "Mencurigakan";
    case "GPS_STANDBY":
      return "Verifikasi GPS";
    case "TRACKING":
      return "Pelacakan";
    default:
      return state;
  }
}

// Filter jenis kejadian untuk tab Riwayat.
export type EventFilterKey = "all" | "theft" | "suspicious" | "arm";

export const EVENT_FILTERS: {
  key: EventFilterKey;
  label: string;
  types: string[] | null;
}[] = [
  { key: "all", label: "Semua", types: null },
  { key: "theft", label: "Pencurian", types: ["THEFT_DETECTED"] },
  {
    key: "suspicious",
    label: "Mencurigakan",
    types: [
      "SUSPICIOUS_POSITION",
      "GPS_STANDBY",
      "GPS_BASELINE_UNAVAILABLE",
      "VERIFICATION_TIMEOUT",
      "SUSPICION_CLEARED",
    ],
  },
  {
    key: "arm",
    label: "ARM / DISARM",
    types: ["SECURITY_ARMED", "SECURITY_DISARMED"],
  },
];

// ---------- waktu ----------
export function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function dayLabel(iso: string): string {
  const date = new Date(iso);
  const diffDays = Math.round(
    (startOfDay(new Date()) - startOfDay(date)) / 86400000
  );

  if (diffDays === 0) return "Hari ini";
  if (diffDays === 1) return "Kemarin";

  return date.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

export function openStreetMapUrl(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=18/${lat}/${lng}`;
}
