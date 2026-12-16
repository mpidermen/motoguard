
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  try {
    // 1. Autentikasi pengguna.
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

    // 2. Validasi body.
    let body: Record<string, unknown>;

    try {
      body = await req.json();
    } catch {
      return respond({ error: "Invalid JSON body" }, 400);
    }

    const deviceId = body.device_id;
    const pairingCode = body.pairing_code;
    const vehicleId = body.vehicle_id;

    if (
      typeof deviceId !== "string" ||
      deviceId.length < 1 ||
      deviceId.length > 100 ||
      typeof pairingCode !== "string" ||
      pairingCode.length < 20 ||
      pairingCode.length > 128 ||
      typeof vehicleId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(vehicleId)
    ) {
      return respond({ error: "Invalid pairing information" }, 400);
    }

    // 3. Hash pairing code.
    const pairingHash = await hashValue(pairingCode);

    // 4. Pairing dilakukan atomik oleh PostgreSQL.
    const { data, error } = await adminClient.rpc(
      "pair_device_atomic",
      {
        p_device_id: deviceId,
        p_vehicle_id: vehicleId,
        p_user_id: userId,
        p_pairing_secret_hash: pairingHash,
      },
    );

    if (error) {
      console.error("Atomic pairing error:", error.message);

      const message = error.message || "";

      if (
        message.includes("not found") ||
        message.includes("not owned") ||
        message.includes("archived")
      ) {
        return respond({ error: message }, 404);
      }

      if (
        message.includes("expired") ||
        message.includes("not available") ||
        message.includes("already")
      ) {
        return respond({ error: message }, 409);
      }

      if (message.includes("Invalid pairing code")) {
        return respond({ error: "Incorrect pairing code" }, 401);
      }

      return respond({ error: "Pairing failed" }, 400);
    }

    return respond({
      success: true,
      message: "Device paired successfully. Waiting for device token claim.",
      device_id: deviceId,
      vehicle_id: vehicleId,
      token_status: "NOT_CLAIMED",
      result: data,
    });
  } catch (error) {
    console.error("Pairing error:", error);
    return respond({ error: "Internal server error" }, 500);
  }
});
