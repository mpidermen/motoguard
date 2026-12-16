
import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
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

async function hashToken(token: string): Promise<string> {
  const bytes = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function validOptionalNumber(
  value: unknown,
  min: number,
  max: number,
): boolean {
  return (
    value === undefined ||
    value === null ||
    (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value >= min &&
      value <= max
    )
  );
}

function validCoordinates(
  latitude: unknown,
  longitude: unknown,
): boolean {
  return (
    typeof latitude === "number" &&
    typeof longitude === "number" &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  try {
    // 1. Validasi ukuran request
    const contentLength = Number(
      req.headers.get("content-length") ?? "0",
    );

    if (contentLength > 16384) {
      return respond({ error: "Request too large" }, 413);
    }

    // 2. Validasi authorization
    const authorization = req.headers.get("Authorization");

    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7).trim()
      : "";

    if (!token || token.length > 512) {
      return respond({ error: "Invalid device token" }, 401);
    }

    // 3. Baca JSON
    const rawBody = await req.text();

    if (new TextEncoder().encode(rawBody).length > 16384) {
      return respond({ error: "Request too large" }, 413);
    }

    const body = JSON.parse(rawBody);

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ error: "Invalid request body" }, 400);
    }

    const deviceId = body.device_id;
    const action = body.action;

    if (
      typeof deviceId !== "string" ||
      deviceId.length < 1 ||
      deviceId.length > 100 ||
      typeof action !== "string"
    ) {
      return respond({ error: "Invalid request body" }, 400);
    }

    const allowedActions = [
      "heartbeat",
      "location",
      "security_event",
      "get_commands",
      "ack_command",
    ];

    if (!allowedActions.includes(action)) {
      return respond({ error: "Unknown action" }, 400);
    }

    // 4. Cari perangkat
    const { data: device, error: deviceError } = await supabase
      .from("devices")
      .select(
        "id, vehicle_id, device_token_hash, provisioning_status, paired_at, manual_tracking_enabled",
      )
      .eq("device_id", deviceId)
      .maybeSingle();

    if (
      deviceError ||
      !device ||
      !device.device_token_hash ||
      device.provisioning_status !== "PAIRED" ||
      !device.vehicle_id ||
      !device.paired_at
    ) {
      return respond({ error: "Invalid device credentials" }, 401);
    }

    // 5. Verifikasi Device Token
    const receivedHash = await hashToken(token);

    if (receivedHash !== device.device_token_hash) {
      return respond({ error: "Invalid device credentials" }, 401);
    }

    const now = new Date().toISOString();

    // 6. Heartbeat sekaligus validasi ulang token di database
    const heartbeatParams = {
      p_device_id: device.id,
      p_expected_token_hash: receivedHash,

      p_firmware_version:
        action === "heartbeat" &&
        typeof body.firmware_version === "string" &&
        body.firmware_version.length > 0 &&
        body.firmware_version.length <= 50
          ? body.firmware_version
          : null,

      p_gps_fix:
        action === "heartbeat" &&
        typeof body.gps_fix === "boolean"
          ? body.gps_fix
          : null,

      p_manual_tracking:
        action === "heartbeat" &&
        typeof body.manual_tracking === "boolean"
          ? body.manual_tracking
          : null,
    };

    const { error: heartbeatError } = await supabase.rpc(
      "record_device_heartbeat",
      heartbeatParams,
    );

    if (heartbeatError) {
      console.error("Heartbeat RPC error:", heartbeatError.message);

      return respond(
        { error: "Device is no longer paired or credentials changed" },
        409,
      );
    }

    // 7. HEARTBEAT
    if (action === "heartbeat") {
      return respond({
        success: true,
        message: "Device is online",
      });
    }

    // 8. SEND GPS LOCATION
    if (action === "location") {
      const { latitude, longitude } = body;

      if (!validCoordinates(latitude, longitude)) {
        return respond({ error: "Invalid GPS coordinates" }, 400);
      }

      if (
        !validOptionalNumber(body.accuracy, 0, 10000) ||
        !validOptionalNumber(body.speed, 0, 1000) ||
        !validOptionalNumber(body.altitude, -1000, 10000)
      ) {
        return respond({ error: "Invalid GPS data" }, 400);
      }

      let recordedAt = now;

      if (body.recorded_at !== undefined) {
        if (
          typeof body.recorded_at !== "string" ||
          !Number.isFinite(Date.parse(body.recorded_at))
        ) {
          return respond({ error: "Invalid recorded_at" }, 400);
        }

        recordedAt = new Date(body.recorded_at).toISOString();
      }

      const source = body.source === "manual" ? "manual" : "gps";

      const { error } = await supabase.rpc(
        "record_device_location",
        {
          p_device_id: device.id,
          p_expected_token_hash: receivedHash,
          p_latitude: latitude,
          p_longitude: longitude,
          p_accuracy: body.accuracy ?? null,
          p_speed: body.speed ?? null,
          p_altitude: body.altitude ?? null,
          p_source: source,
          p_recorded_at: recordedAt,
        },
      );

      if (error) {
        console.error("Location RPC error:", error.message);

        return respond(
          { error: "Location rejected or device credentials changed" },
          409,
        );
      }

      return respond({
        success: true,
        message: "Location saved",
      });
    }

    // 9. SEND SECURITY EVENT
    if (action === "security_event") {
      const allowedStates = [
        "DISARMED",
        "ARMED",
        "SUSPECT",
        "GPS_STANDBY",
        "TRACKING",
      ];

      if (
        typeof body.event_type !== "string" ||
        body.event_type.length < 1 ||
        body.event_type.length > 80 ||
        !allowedStates.includes(body.security_state)
      ) {
        return respond({ error: "Invalid security event" }, 400);
      }

      if (
        body.description !== undefined &&
        body.description !== null &&
        (
          typeof body.description !== "string" ||
          body.description.length > 500
        )
      ) {
        return respond({ error: "Invalid event description" }, 400);
      }

      const hasLatitude =
        body.latitude !== undefined && body.latitude !== null;

      const hasLongitude =
        body.longitude !== undefined && body.longitude !== null;

      if (hasLatitude !== hasLongitude) {
        return respond({ error: "Incomplete event coordinates" }, 400);
      }

      if (
        hasLatitude &&
        !validCoordinates(body.latitude, body.longitude)
      ) {
        return respond({ error: "Invalid event coordinates" }, 400);
      }

      const { error } = await supabase.rpc(
        "record_device_security_event",
        {
          p_device_id: device.id,
          p_expected_token_hash: receivedHash,
          p_event_type: body.event_type,
          p_security_state: body.security_state,
          p_description: body.description ?? null,
          p_latitude: body.latitude ?? null,
          p_longitude: body.longitude ?? null,
        },
      );

      if (error) {
        console.error("Security event RPC error:", error.message);

        return respond(
          { error: "Security event rejected or credentials changed" },
          409,
        );
      }

      return respond({
        success: true,
        message: "Event saved",
      });
    }

    // 10. GET PENDING COMMANDS
    if (action === "get_commands") {
      const { data: commands, error } = await supabase.rpc(
        "claim_device_commands",
        {
          p_device_id: device.id,
          p_expected_token_hash: receivedHash,
        },
      );

      if (error) {
        console.error("Get commands error:", error.message);

        return respond(
          { error: "Command request rejected or credentials changed" },
          409,
        );
      }

      return respond({
        success: true,
        commands: commands ?? [],
      });
    }

    // 11. ACKNOWLEDGE COMMAND RESULT
    if (action === "ack_command") {
      const commandId = body.command_id;
      const success = body.success;

      if (
        typeof commandId !== "string" ||
        commandId.length < 1 ||
        commandId.length > 100 ||
        typeof success !== "boolean"
      ) {
        return respond({ error: "Invalid command result" }, 400);
      }

      const { data, error } = await supabase.rpc(
        "ack_device_command",
        {
          p_device_id: device.id,
          p_command_id: commandId,
          p_success: success,
          p_expected_token_hash: receivedHash,
        },
      );

      if (error) {
        console.error("ACK RPC error:", error.message);

        return respond(
          { error: "Command acknowledgement rejected" },
          409,
        );
      }

      if (data?.expired) {
        return respond(
          {
            success: false,
            message: "Command has expired",
          },
          409,
        );
      }

      return respond({
        success: true,
        message: "Command result saved",
        command: data,
      });
    }

    return respond({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("Device API error:", error);
    return respond({ error: "Invalid request or server error" }, 400);
  }
});
