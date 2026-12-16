
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const authClient = createClient(supabaseUrl, anonKey);
const adminClient = createClient(supabaseUrl, serviceRoleKey);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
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
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function randomCode(byteLength: number): string {
  const bytes = crypto.getRandomValues(
    new Uint8Array(byteLength),
  );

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
    // 1. Verifikasi sesi pengguna.
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return respond({ error: "Authentication required" }, 401);
    }

    const accessToken = authorization.slice(7).trim();

    if (!accessToken) {
      return respond({ error: "Invalid access token" }, 401);
    }

    const { data: authData, error: authError } =
      await authClient.auth.getUser(accessToken);

    if (authError || !authData.user) {
      return respond({ error: "Invalid user session" }, 401);
    }

    const userId = authData.user.id;

    // 2. Pastikan pengguna merupakan administrator.
    const { data: admin, error: adminError } = await adminClient
      .from("app_admins")
      .select("user_id")
      .eq("user_id", userId)
      .maybeSingle();

    if (adminError) {
      console.error("Admin lookup error:", adminError.message);
      return respond({ error: "Failed to verify administrator" }, 500);
    }

    if (!admin) {
      return respond({ error: "Administrator access required" }, 403);
    }

    // 3. Buat identitas dan rahasia perangkat.
    const deviceId = `MG-${crypto.randomUUID()}`;

    const pairingCode = randomCode(32);
    const bootstrapSecret = randomCode(32);

    const pairingHash = await hashValue(pairingCode);
    const bootstrapHash = await hashValue(bootstrapSecret);

    // 4. Masa berlaku pairing code: 24 jam.
    const provisioningExpiresAt = new Date(
      Date.now() + 24 * 60 * 60 * 1000,
    ).toISOString();

    // 5. Simpan hash saja ke database.
    const { error: insertError } = await adminClient
      .from("devices")
      .insert({
        vehicle_id: null,
        device_id: deviceId,
        pairing_secret_hash: pairingHash,
        bootstrap_secret_hash: bootstrapHash,
        token_claimed_at: null,
        device_token_hash: null,
        paired_at: null,
        provisioning_status: "READY",
        provisioning_expires_at: provisioningExpiresAt,
        manual_tracking_enabled: false,
        manual_tracking_updated_at: null,
        gps_has_fix: null,
        gps_updated_at: null,
      });

    if (insertError) {
      console.error("Provisioning insert error:", insertError.message);
      return respond({ error: "Failed to provision device" }, 500);
    }

    // 6. Plaintext hanya dikirim sekali ke administrator.
    return respond({
      success: true,
      message: "Device provisioned successfully",
      device_id: deviceId,
      pairing_code: pairingCode,
      bootstrap_secret: bootstrapSecret,
      provisioning_expires_at: provisioningExpiresAt,
    });
  } catch (error) {
    console.error("Provisioning error:", error);
    return respond({ error: "Internal server error" }, 500);
  }
});
