
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const admin = createClient(supabaseUrl, serviceRoleKey);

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
    // Batasi ukuran request.
    const contentLength = Number(req.headers.get("content-length") || 0);

    if (contentLength > 4096) {
      return respond({ error: "Request too large" }, 413);
    }

    // Parse request.
    let body: Record<string, unknown>;

    try {
      body = await req.json();
    } catch {
      return respond({ error: "Invalid JSON body" }, 400);
    }

    const deviceId = body.device_id;
    const bootstrapSecret = body.bootstrap_secret;

    if (
      typeof deviceId !== "string" ||
      deviceId.length < 1 ||
      deviceId.length > 100 ||
      typeof bootstrapSecret !== "string" ||
      bootstrapSecret.length < 20 ||
      bootstrapSecret.length > 128
    ) {
      return respond({ error: "Invalid device credentials" }, 400);
    }

    // Hash bootstrap secret.
    const bootstrapHash = await hashValue(bootstrapSecret);

    // Buat token baru. Token asli tidak disimpan di database.
    const deviceToken = generateDeviceToken();
    const tokenHash = await hashValue(deviceToken);

    // Claim dilakukan atomik di PostgreSQL.
    const { data, error } = await admin.rpc(
      "claim_device_token_atomic",
      {
        p_device_id: deviceId,
        p_bootstrap_hash: bootstrapHash,
        p_token_hash: tokenHash,
      },
    );

    if (error) {
      console.error("Atomic token claim error:", error.message);

      const message = error.message || "";

      if (message.includes("already been claimed")) {
        return respond({
          error: "Device token has already been claimed",
        }, 409);
      }

      if (message.includes("Invalid bootstrap secret")) {
        return respond({ error: "Invalid bootstrap secret" }, 401);
      }

      if (
        message.includes("not paired") ||
        message.includes("archived") ||
        message.includes("not ready")
      ) {
        return respond({ error: message }, 403);
      }

      return respond({ error: "Failed to claim device token" }, 400);
    }

    // Token plaintext hanya dikembalikan sekali.
    return respond({
      success: true,
      message: "Device token claimed successfully",
      device_id: deviceId,
      device_token: deviceToken,
      result: data,
    });
  } catch (error) {
    console.error("Claim token error:", error);
    return respond({ error: "Internal server error" }, 500);
  }
});
