
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(supabaseUrl, serviceRoleKey);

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

function generateDeviceToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  try {
    const contentLength = Number(req.headers.get("content-length") || 0);

    if (contentLength > 4096) {
      return respond({ error: "Request too large" }, 413);
    }

    const body = await req.json();

    const deviceId = body.device_id;
    const bootstrapSecret = body.bootstrap_secret;

    if (
      typeof deviceId !== "string" ||
      typeof bootstrapSecret !== "string" ||
      deviceId.length < 1 ||
      deviceId.length > 100 ||
      bootstrapSecret.length < 20 ||
      bootstrapSecret.length > 128
    ) {
      return respond({ error: "Invalid device credentials" }, 400);
    }

    // Cari perangkat berdasarkan Device ID.
    const { data: device, error: deviceError } = await admin
      .from("devices")
      .select(`
        id,
        bootstrap_secret_hash,
        provisioning_status,
        vehicle_id,
        paired_at,
        token_claimed_at,
        device_token_hash
      `)
      .eq("device_id", deviceId)
      .maybeSingle();

    if (deviceError) {
      console.error("Device lookup error:", deviceError.message);
      return respond({ error: "Failed to verify device" }, 500);
    }

    if (!device) {
      return respond({ error: "Device not found" }, 404);
    }

    // Pastikan perangkat sudah dipasangkan melalui APK.
    if (
      device.provisioning_status !== "PAIRED" ||
      !device.vehicle_id ||
      !device.paired_at
    ) {
      return respond({ error: "Device has not been paired" }, 403);
    }

    // Verifikasi Bootstrap Secret.
    const receivedHash = await hashValue(bootstrapSecret);

    if (receivedHash !== device.bootstrap_secret_hash) {
      return respond({ error: "Invalid bootstrap secret" }, 401);
    }

    // Token hanya boleh diminta satu kali.
    if (device.token_claimed_at || device.device_token_hash) {
      return respond({ error: "Device token has already been claimed" }, 409);
    }

    // Buat Device Token baru.
    const deviceToken = generateDeviceToken();
    const tokenHash = await hashValue(deviceToken);
    const now = new Date().toISOString();

    // Klaim secara kondisional agar hanya satu request yang berhasil.
    const { data: updatedDevice, error: updateError } = await admin
      .from("devices")
      .update({
        device_token_hash: tokenHash,
        token_claimed_at: now,
      })
      .eq("id", device.id)
      .eq("provisioning_status", "PAIRED")
      .is("token_claimed_at", null)
      .is("device_token_hash", null)
      .select("id")
      .maybeSingle();

    if (updateError) {
      console.error("Token claim error:", updateError.message);
      return respond({ error: "Failed to claim device token" }, 500);
    }

    if (!updatedDevice) {
      return respond({
        error: "Device token has already been claimed",
      }, 409);
    }

    // Token asli hanya dikirim satu kali.
    return respond({
      success: true,
      message: "Device token claimed successfully",
      device_id: deviceId,
      device_token: deviceToken,
    });

  } catch (error) {
    console.error("Claim token error:", error);
    return respond({ error: "Internal server error" }, 500);
  }
});
