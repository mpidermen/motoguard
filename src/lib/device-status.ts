// Tipe dan helper status perangkat ESP32 serta pelacakan GPS (dipakai Dashboard dan Peta).
import type { LocationLog } from "./location";
import { secondsSince } from "./location";

export type LatestCommand = {
  id: string;
  command_type:
    | "ARM"
    | "DISARM"
    | "ENABLE_MANUAL_TRACKING"
    | "DISABLE_MANUAL_TRACKING"
    | string;
  status: "PENDING" | "DELIVERED" | "COMPLETED" | "FAILED" | "EXPIRED" | string;
  created_at: string;
};

export type DeviceStatus = {
  paired: boolean;
  status: string;
  device_id: string | null;
  firmware_version?: string | null;
  last_seen_at: string | null;
  // Field di bawah dikirim oleh device-status versi terbaru.
  seconds_since_last_seen?: number | null;
  is_online?: boolean;
  online_threshold_seconds?: number;
  manual_tracking_enabled?: boolean;
  manual_tracking_updated_at?: string | null;
  gps_has_fix?: boolean | null;
  gps_updated_at?: string | null;
  latest_command: LatestCommand | null;
  latest_security_command?: LatestCommand | null;
  latest_tracking_command?: LatestCommand | null;
};

const FALLBACK_THRESHOLD_SECONDS = 90;
const RECENT_GPS_FIX_SECONDS = 45;

export function formatSecondsAgo(seconds: number): string {
  if (seconds < 5) return "baru saja";
  if (seconds < 60) return `${seconds} detik lalu`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} menit lalu`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} jam lalu`;
  return `${Math.floor(seconds / 86400)} hari lalu`;
}

export type DeviceStatusPresentation = {
  kind: "checking" | "error" | "unpaired" | "revoked" | "online" | "offline";
  label: string;
  color: string; // untuk latar gelap (kartu kendaraan)
  lightColor: string; // untuk latar terang (kartu informasi)
  lastSeenText: string | null;
};

const GREEN = { dark: "#34D399", light: "#159962" };
const RED = { dark: "#F87171", light: "#DC3E42" };
const AMBER = { dark: "#FBBF24", light: "#C97A12" };
const GREY = { dark: "#9FB2D0", light: "#7D8A9E" };

export function deviceStatusPresentation(input: {
  loading: boolean;
  status: DeviceStatus | null;
  hasError: boolean;
}): DeviceStatusPresentation {
  const { loading, status, hasError } = input;

  if (loading) {
    return {
      kind: "checking",
      label: "Memeriksa...",
      color: AMBER.dark,
      lightColor: AMBER.light,
      lastSeenText: null,
    };
  }

  // Gagal menghubungi server: status online/offline TIDAK bisa dibuktikan,
  // jadi jangan menebak.
  if (hasError) {
    return {
      kind: "error",
      label: "Tidak dapat memeriksa",
      color: GREY.dark,
      lightColor: GREY.light,
      lastSeenText: "Periksa koneksi internet HP kamu.",
    };
  }

  if (!status || !status.paired) {
    const revoked = status?.status === "REVOKED";
    return {
      kind: revoked ? "revoked" : "unpaired",
      label: revoked ? "Perangkat Dinonaktifkan" : "Belum dipasangkan",
      color: AMBER.dark,
      lightColor: AMBER.light,
      lastSeenText: null,
    };
  }

  // Perangkat sudah dipasangkan. Tentukan online/offline.
  let seconds: number | null =
    typeof status.seconds_since_last_seen === "number"
      ? status.seconds_since_last_seen
      : null;

  // Cadangan jika Edge Function lama belum di-deploy ulang: hitung dari jam HP.
  if (seconds === null && status.last_seen_at) {
    const ms = Date.parse(status.last_seen_at);
    if (Number.isFinite(ms)) {
      seconds = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    }
  }

  const threshold =
    status.online_threshold_seconds ?? FALLBACK_THRESHOLD_SECONDS;

  const online =
    typeof status.is_online === "boolean"
      ? status.is_online
      : seconds !== null && seconds <= threshold;

  if (seconds === null) {
    return {
      kind: "offline",
      label: "Offline",
      color: RED.dark,
      lightColor: RED.light,
      lastSeenText: "Belum pernah terhubung ke server",
    };
  }

  return {
    kind: online ? "online" : "offline",
    label: online ? "Online" : "Offline",
    color: online ? GREEN.dark : RED.dark,
    lightColor: online ? GREEN.light : RED.light,
    lastSeenText: `Terakhir aktif ${formatSecondsAgo(seconds)}`,
  };
}

export type GpsStatusKind =
  | "active"
  | "searching"
  | "security_active"
  | "security_searching"
  | "pending_enable"
  | "pending_disable"
  | "offline"
  | "unpaired"
  | "inactive";

export type GpsPresentation = {
  kind: GpsStatusKind;
  label: string;
  description: string;
  tone: "success" | "info" | "warning" | "danger" | "muted";
  manualEnabled: boolean;
  securityNeedsGps: boolean;
  trackingPending: boolean;
};

export function deriveGpsPresentation(input: {
  deviceStatus: DeviceStatus | null;
  deviceKind: DeviceStatusPresentation["kind"];
  securityState: string | null;
  lastLocation: LocationLog | null;
}): GpsPresentation {
  const { deviceStatus, deviceKind, securityState, lastLocation } = input;

  const manualEnabled = deviceStatus?.manual_tracking_enabled === true;
  const securityNeedsGps =
    securityState !== null && securityState !== "DISARMED";
  const trackingCmd = deviceStatus?.latest_tracking_command ?? null;
  const trackingPending =
    trackingCmd?.status === "PENDING" || trackingCmd?.status === "DELIVERED";

  const hasFreshLocation =
    lastLocation !== null &&
    secondsSince(lastLocation.recorded_at) <= RECENT_GPS_FIX_SECONDS;

  const hasFix = deviceStatus?.gps_has_fix === true || hasFreshLocation;

  if (!deviceStatus?.paired || deviceKind === "unpaired" || deviceKind === "revoked") {
    return {
      kind: "unpaired",
      label: "Belum Terpasang",
      description: "Hubungkan perangkat ESP32 terlebih dahulu untuk melacak GPS.",
      tone: "warning",
      manualEnabled: false,
      securityNeedsGps,
      trackingPending: false,
    };
  }

  if (trackingPending && trackingCmd) {
    const enabling = trackingCmd.command_type === "ENABLE_MANUAL_TRACKING";
    return {
      kind: enabling ? "pending_enable" : "pending_disable",
      label: enabling ? "Mengaktifkan GPS..." : "Menonaktifkan GPS...",
      description: enabling
        ? "Perintah pelacakan manual dikirim ke ESP32. Menunggu konfirmasi perangkat."
        : "Perintah hentikan pelacakan manual dikirim ke ESP32. Menunggu konfirmasi.",
      tone: "warning",
      manualEnabled,
      securityNeedsGps,
      trackingPending: true,
    };
  }

  if (deviceKind === "offline") {
    return {
      kind: "offline",
      label: manualEnabled ? "GPS Aktif (Offline)" : "Perangkat Offline",
      description: manualEnabled
        ? "Pelacakan manual aktif, tetapi ESP32 sedang offline. Lokasi terakhir tetap ditampilkan."
        : "ESP32 sedang offline. Lokasi terakhir yang tersimpan tetap ditampilkan.",
      tone: "danger",
      manualEnabled,
      securityNeedsGps,
      trackingPending: false,
    };
  }

  if (manualEnabled) {
    if (hasFix) {
      return {
        kind: "active",
        label: "GPS Aktif",
        description: securityNeedsGps
          ? "Pelacakan manual & sistem keamanan sedang mengirim koordinat secara berkala."
          : "ESP32 aktif mengirim koordinat GPS secara berkala.",
        tone: "success",
        manualEnabled: true,
        securityNeedsGps,
        trackingPending: false,
      };
    }

    return {
      kind: "searching",
      label: "Mencari Lokasi",
      description:
        "Pelacakan GPS aktif. ESP32 sedang menunggu sinyal satelit GPS yang akurat.",
      tone: "warning",
      manualEnabled: true,
      securityNeedsGps,
      trackingPending: false,
    };
  }

  if (securityNeedsGps) {
    if (hasFix) {
      return {
        kind: "security_active",
        label: "GPS Aktif (Keamanan)",
        description:
          "GPS manual nonaktif, tetapi GPS tetap aktif karena sistem keamanan sedang menyala.",
        tone: "info",
        manualEnabled: false,
        securityNeedsGps: true,
        trackingPending: false,
      };
    }

    return {
      kind: "security_searching",
      label: "Mencari Lokasi (Keamanan)",
      description:
        "Sistem keamanan aktif dan sedang mencari sinyal satelit GPS.",
      tone: "warning",
      manualEnabled: false,
      securityNeedsGps: true,
      trackingPending: false,
    };
  }

  return {
    kind: "inactive",
    label: "GPS Nonaktif",
    description:
      "Pelacakan GPS manual nonaktif. Lokasi terakhir tetap tersimpan dan dapat dilihat di peta.",
    tone: "muted",
    manualEnabled: false,
    securityNeedsGps: false,
    trackingPending: false,
  };
}
