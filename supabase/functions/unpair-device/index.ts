
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;

const authClient = createClient(supabaseUrl, anonKey, {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
  },
});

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

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  try {
    // 1. Ambil dan validasi access token.
    const authorization = req.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return respond({ error: "Authentication required" }, 401);
    }

    const accessToken = authorization.slice(7).trim();

    if (!accessToken) {
      return respond({ error: "Invalid access token" }, 401);
    }

    // 2. Verifikasi identitas pengguna.
    const { data: authData, error: authError } =
      await authClient.auth.getUser(accessToken);

    if (authError || !authData.user) {
      return respond({ error: "Invalid user session" }, 401);
    }

    // 3. Validasi body.
    let body: Record<string, unknown>;

    try {
      body = await req.json();
    } catch {
      return respond({ error: "Invalid JSON body" }, 400);
    }

    const vehicleId = body.vehicle_id;

    if (
      typeof vehicleId !== "string" ||
      !UUID_REGEX.test(vehicleId)
    ) {
      return respond({ error: "Invalid vehicle_id" }, 400);
    }

    // 4. Buat client dengan JWT pengguna.
    // Penting: RPC harus menerima JWT pengguna agar auth.uid()
    // di PostgreSQL berisi ID pengguna yang benar.
    const userClient = createClient(supabaseUrl, anonKey, {
      global: {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    // 5. Jalankan RPC UNPAIR.
    const { data, error } = await userClient.rpc(
      "unpair_or_archive_vehicle",
      {
        p_vehicle_id: vehicleId,
        p_action: "UNPAIR",
      },
    );

    if (error) {
      console.error("Unpair RPC error:", error.message);

      const message = error.message || "";

      if (
        message.includes("not found") ||
        message.includes("not owned") ||
        message.includes("not belong") ||
        message.includes("archived")
      ) {
        return respond({ error: message }, 404);
      }

      if (
        message.includes("not paired") ||
        message.includes("already") ||
        message.includes("heartbeat") ||
        message.includes("DISARMED") ||
        message.includes("pending") ||
        message.includes("tracking") ||
        message.includes("command")
      ) {
        return respond({ error: message }, 409);
      }

      if (message.includes("autentikasi")) {
        return respond({ error: "User belum terautentikasi" }, 401);
      }

      return respond({
        error: "Unpair failed",
        detail: message,
      }, 400);
    }

    // 6. Berhasil.
    return respond({
      success: true,
      message: "Device unpaired successfully",
      vehicle_id: vehicleId,
      result: data,
    });

  } catch (error) {
    console.error("Unpair error:", error);

    return respond({
      error: "Internal server error",
    }, 500);
  }
});
