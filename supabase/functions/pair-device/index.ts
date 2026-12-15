
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const authClient = createClient(supabaseUrl, anonKey);
const adminClient = createClient(supabaseUrl, serviceRoleKey);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function respond(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

async function hashValue(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  try {
    // 1. Verifikasi sesi pengguna
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return respond({ error: "Authentication required" }, 401);
    }

    const accessToken = authorization.slice(7).trim();

    const { data: authData, error: authError } =
      await authClient.auth.getUser(accessToken);

    if (authError || !authData.user) {
      return respond({ error: "Invalid user session" }, 401);
    }

    const userId = authData.user.id;

    // 2. Validasi input
    const body = await req.json();

    const deviceId = body.device_id;
    const pairingCode = body.pairing_code;
    const vehicleId = body.vehicle_id;

    if (
      typeof deviceId !== "string" ||
      typeof pairingCode !== "string" ||
      typeof vehicleId !== "string" ||
      pairingCode.length < 20 ||
      pairingCode.length > 128
    ) {
      return respond({ error: "Invalid pairing information" }, 400);
    }

    // 3. Pastikan kendaraan milik pengguna
    const { data: vehicle, error: vehicleError } =
      await adminClient
        .from("vehicles")
        .select("id")
        .eq("id", vehicleId)
        .eq("user_id", userId)
        .maybeSingle();

    if (vehicleError || !vehicle) {
      return respond({ error: "Vehicle ownership not verified" }, 403);
    }

    // 4. Cari perangkat yang siap dipasangkan
    const { data: device, error: deviceError } =
      await adminClient
        .from("devices")
        .select("id, pairing_secret_hash")
        .eq("device_id", deviceId)
        .eq("provisioning_status", "READY")
        .is("vehicle_id", null)
        .is("paired_at", null)
        .maybeSingle();

    if (deviceError || !device) {
      return respond({
        error: "Device not found or already paired",
      }, 404);
    }

    // 5. Verifikasi Pairing Code
    const receivedHash = await hashValue(pairingCode);

    if (receivedHash !== device.pairing_secret_hash) {
      return respond({ error: "Incorrect pairing code" }, 401);
    }

    // 6. Hubungkan perangkat dengan kendaraan
    const now = new Date().toISOString();

    const { data: updatedDevice, error: updateError } =
      await adminClient
        .from("devices")
        .update({
          vehicle_id: vehicleId,
          paired_at: now,
          provisioning_status: "PAIRED",
          device_token_hash: null,
          token_claimed_at: null,
        })
        .eq("id", device.id)
        .eq("provisioning_status", "READY")
        .is("vehicle_id", null)
        .is("paired_at", null)
        .select("id")
        .maybeSingle();

    if (updateError || !updatedDevice) {
      return respond({
        error: "Pairing failed or device was already paired",
      }, 409);
    }

    // 7. Pairing selesai, Device Token belum dibuat
    return respond({
      success: true,
      message: "Device paired successfully. Waiting for device token claim.",
      device_id: deviceId,
      vehicle_id: vehicleId,
      token_status: "NOT_CLAIMED",
    });

  } catch (error) {
    console.error("Pairing error:", error);
    return respond({ error: "Internal server error" }, 500);
  }
});
