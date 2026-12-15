import { createClient } from "npm:@supabase/supabase-js@2";

// ESP32 mengirim heartbeat tiap 30 detik dan polling perintah tiap 5 detik.
// Semua request terautentikasi dari perangkat memperbarui devices.last_seen_at
// (lihat device-api). Ambang 90 detik = 3x interval heartbeat.
const ONLINE_THRESHOLD_SECONDS = 90;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });

  try {
    const authHeader = req.headers.get("Authorization");

    if (!authHeader) {
      return json({ error: "Unauthorized" }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authClient = createClient(supabaseUrl, anonKey, {
      global: {
        headers: { Authorization: authHeader },
      },
    });

    const {
      data: { user },
      error: authError,
    } = await authClient.auth.getUser();

    if (authError || !user) {
      return json({ error: "Session tidak valid" }, 401);
    }

    const body = await req.json();
    const vehicleId = body.vehicle_id;

    if (
      typeof vehicleId !== "string" ||
      vehicleId.length < 1 ||
      vehicleId.length > 100
    ) {
      return json({ error: "vehicle_id tidak valid" }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey);

    // Pastikan kendaraan milik pengguna yang login.
    const { data: vehicle, error: vehicleError } = await admin
      .from("vehicles")
      .select("id")
      .eq("id", vehicleId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (vehicleError) {
      return json({ error: vehicleError.message }, 500);
    }

    if (!vehicle) {
      return json({ error: "Kendaraan tidak ditemukan" }, 404);
    }

    const { data: device, error: deviceError } = await admin
      .from("devices")
      .select(
        "id, device_id, provisioning_status, last_seen_at, firmware_version, manual_tracking_enabled, manual_tracking_updated_at, gps_has_fix, gps_updated_at",
      )
      .eq("vehicle_id", vehicleId)
      .maybeSingle();

    if (deviceError) {
      return json({ error: deviceError.message }, 500);
    }

    // Kendaraan belum punya perangkat: jawaban normal, bukan error.
    if (!device) {
      return json({
        paired: false,
        status: "NOT_PAIRED",
        device_id: null,
        firmware_version: null,
        last_seen_at: null,
        seconds_since_last_seen: null,
        is_online: false,
        online_threshold_seconds: ONLINE_THRESHOLD_SECONDS,
        manual_tracking_enabled: false,
        manual_tracking_updated_at: null,
        gps_has_fix: null,
        gps_updated_at: null,
        latest_command: null,
        latest_security_command: null,
        latest_tracking_command: null,
      });
    }

    const [latestRes, securityCmdRes, trackingCmdRes] = await Promise.all([
      admin
        .from("device_commands")
        .select("id, command_type, status, created_at")
        .eq("device_ref", device.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("device_commands")
        .select("id, command_type, status, created_at")
        .eq("device_ref", device.id)
        .in("command_type", ["ARM", "DISARM"])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("device_commands")
        .select("id, command_type, status, created_at")
        .eq("device_ref", device.id)
        .in("command_type", [
          "ENABLE_MANUAL_TRACKING",
          "DISABLE_MANUAL_TRACKING",
        ])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    if (latestRes.error) {
      return json({ error: latestRes.error.message }, 500);
    }
    if (securityCmdRes.error) {
      return json({ error: securityCmdRes.error.message }, 500);
    }
    if (trackingCmdRes.error) {
      return json({ error: trackingCmdRes.error.message }, 500);
    }

    const paired = device.provisioning_status === "PAIRED";

    // Online/offline dihitung memakai jam SERVER, bukan jam HP, supaya
    // tidak terpengaruh jam HP yang salah.
    let secondsSinceLastSeen: number | null = null;

    if (device.last_seen_at) {
      const lastSeenMs = Date.parse(device.last_seen_at);

      if (Number.isFinite(lastSeenMs)) {
        secondsSinceLastSeen = Math.max(
          0,
          Math.floor((Date.now() - lastSeenMs) / 1000),
        );
      }
    }

    const isOnline = paired &&
      secondsSinceLastSeen !== null &&
      secondsSinceLastSeen <= ONLINE_THRESHOLD_SECONDS;

    return json({
      paired,
      status: device.provisioning_status,
      device_id: device.device_id,
      firmware_version: device.firmware_version,
      last_seen_at: device.last_seen_at,
      seconds_since_last_seen: secondsSinceLastSeen,
      is_online: isOnline,
      online_threshold_seconds: ONLINE_THRESHOLD_SECONDS,
      manual_tracking_enabled: device.manual_tracking_enabled ?? false,
      manual_tracking_updated_at: device.manual_tracking_updated_at ?? null,
      gps_has_fix: device.gps_has_fix ?? null,
      gps_updated_at: device.gps_updated_at ?? null,
      latest_command: latestRes.data,
      latest_security_command: securityCmdRes.data,
      latest_tracking_command: trackingCmdRes.data,
    });
  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : "Terjadi kesalahan",
    }, 500);
  }
});
