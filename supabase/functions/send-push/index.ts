import { createClient } from "npm:@supabase/supabase-js@2";

// Dipanggil oleh trigger database (pg_net) setiap ada notifikasi baru.
// Mengirim push ke semua HP pemilik kendaraan lewat Expo Push Service.
//
// Deploy TANPA verifikasi JWT (dipanggil dari database, bukan dari aplikasi):
//   supabase functions deploy send-push --no-verify-jwt
// Keamanan: header x-webhook-secret harus sama dengan secret PUSH_WEBHOOK_SECRET.

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100; // batas Expo per permintaan

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const webhookSecret = Deno.env.get("PUSH_WEBHOOK_SECRET");
const expoAccessToken = Deno.env.get("EXPO_ACCESS_TOKEN"); // opsional

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// Pembandingan rahasia dengan waktu konstan.
function safeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  let diff = x.length ^ y.length;
  const length = Math.max(x.length, y.length);
  for (let i = 0; i < length; i++) {
    diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  }
  return diff === 0;
}

type ExpoTicket = {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
};

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  if (!webhookSecret) {
    console.error("PUSH_WEBHOOK_SECRET belum diatur");
    return json({ error: "Server belum dikonfigurasi" }, 500);
  }

  const received = req.headers.get("x-webhook-secret") ?? "";
  if (!safeEqual(received, webhookSecret)) {
    return json({ error: "Unauthorized" }, 401);
  }

  let notificationId: unknown;
  try {
    const body = await req.json();
    notificationId = body?.notification_id;
  } catch {
    return json({ error: "Body tidak valid" }, 400);
  }

  if (typeof notificationId !== "string" || !UUID_REGEX.test(notificationId)) {
    return json({ error: "notification_id tidak valid" }, 400);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: notification, error: notificationError } = await admin
    .from("notifications")
    .select("id, user_id, vehicle_id, event_id, event_type, title, body")
    .eq("id", notificationId)
    .maybeSingle();

  if (notificationError) {
    console.error("Gagal membaca notifikasi:", notificationError.message);
    return json({ error: "Gagal membaca notifikasi" }, 500);
  }

  if (!notification) {
    return json({ error: "Notifikasi tidak ditemukan" }, 404);
  }

  const { data: tokens, error: tokensError } = await admin
    .from("push_tokens")
    .select("expo_push_token")
    .eq("user_id", notification.user_id);

  if (tokensError) {
    console.error("Gagal membaca push token:", tokensError.message);
    return json({ error: "Gagal membaca push token" }, 500);
  }

  if (!tokens || tokens.length === 0) {
    return json({ success: true, sent: 0, reason: "Pengguna belum punya push token" });
  }

  const messages = tokens.map((row) => ({
    to: row.expo_push_token,
    title: notification.title,
    body: notification.body,
    sound: "default",
    priority: "high",
    channelId: "security-alerts",
    ttl: 86400, // jika HP sedang offline, simpan sampai 24 jam
    data: {
      notification_id: notification.id,
      event_id: notification.event_id,
      vehicle_id: notification.vehicle_id,
      event_type: notification.event_type,
    },
  }));

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };
  if (expoAccessToken) headers.Authorization = `Bearer ${expoAccessToken}`;

  let sent = 0;
  const invalidTokens: string[] = [];
  let failedBatches = 0;

  for (let i = 0; i < messages.length; i += EXPO_BATCH_SIZE) {
    const batch = messages.slice(i, i + EXPO_BATCH_SIZE);

    try {
      const response = await fetch(EXPO_PUSH_URL, {
        method: "POST",
        headers,
        body: JSON.stringify(batch),
      });

      if (!response.ok) {
        failedBatches++;
        console.error("Expo Push menolak permintaan:", response.status);
        continue;
      }

      const result = await response.json();
      const tickets: ExpoTicket[] = Array.isArray(result?.data) ? result.data : [];

      tickets.forEach((ticket, index) => {
        if (ticket.status === "ok") {
          sent++;
        } else {
          console.error("Tiket push error:", ticket.message);
          if (ticket.details?.error === "DeviceNotRegistered") {
            invalidTokens.push(batch[index].to);
          }
        }
      });
    } catch (error) {
      failedBatches++;
      console.error("Gagal menghubungi Expo Push:", error);
    }
  }

  // Bersihkan token yang sudah tidak valid (aplikasi dihapus/izin dicabut).
  if (invalidTokens.length > 0) {
    const { error } = await admin
      .from("push_tokens")
      .delete()
      .in("expo_push_token", invalidTokens);

    if (error) console.error("Gagal menghapus token tidak valid:", error.message);
  }

  return json({
    success: failedBatches === 0,
    sent,
    total: messages.length,
    removed_invalid_tokens: invalidTokens.length,
    failed_batches: failedBatches,
  });
});