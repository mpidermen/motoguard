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

    // 6. Perbarui waktu komunikasi perangkat
    const { error: heartbeatError } = await supabase
      .from("devices")
      .update({
        last_seen_at: now,
      })
      .eq("id", device.id);

    if (heartbeatError) {
      console.error("Heartbeat update error:", heartbeatError.message);
      return respond({ error: "Failed to update device status" }, 500);
    }

    // 7. HEARTBEAT (juga menerima sinkronisasi opsional status GPS & tracking manual)
    if (action === "heartbeat") {
      const deviceUpdates: Record<string, unknown> = {};

      if (typeof body.gps_fix === "boolean") {
        deviceUpdates.gps_has_fix = body.gps_fix;
        if (body.gps_fix) {
          deviceUpdates.gps_updated_at = now;
        }
      }

      if (
        typeof body.firmware_version === "string" &&
        body.firmware_version.length > 0 &&
        body.firmware_version.length <= 50
      ) {
        deviceUpdates.firmware_version = body.firmware_version;
      }

      if (typeof body.manual_tracking === "boolean") {
        // Jangan timpa bila masih ada perintah manual tracking yang belum selesai diproses.
        const { data: pendingTrackingCmd } = await supabase
          .from("device_commands")
          .select("id")
          .eq("device_ref", device.id)
          .in("command_type", ["ENABLE_MANUAL_TRACKING", "DISABLE_MANUAL_TRACKING"])
          .in("status", ["PENDING", "DELIVERED"])
          .or(`expires_at.is.null,expires_at.gt.${now}`)
          .limit(1)
          .maybeSingle();

        if (!pendingTrackingCmd && device.manual_tracking_enabled !== body.manual_tracking) {
          deviceUpdates.manual_tracking_enabled = body.manual_tracking;
          deviceUpdates.manual_tracking_updated_at = now;
        }
      }

      if (Object.keys(deviceUpdates).length > 0) {
        const { error: syncError } = await supabase
          .from("devices")
          .update(deviceUpdates)
          .eq("id", device.id);

        if (syncError) {
          console.error("Heartbeat sync error:", syncError.message);
        }
      }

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

      // Kompatibel dengan firmware lama (tanpa field source) maupun firmware baru ('gps' | 'manual').
      const source = body.source === "manual" ? "manual" : "gps";

      const { error } = await supabase
        .from("location_logs")
        .insert({
          vehicle_id: device.vehicle_id,
          latitude,
          longitude,
          accuracy: body.accuracy ?? null,
          speed: body.speed ?? null,
          altitude: body.altitude ?? null,
          source,
          recorded_at: recordedAt,
        });

      if (error) {
        console.error("Location insert error:", error.message);
        return respond({ error: "Failed to save location" }, 500);
      }

      await supabase
        .from("devices")
        .update({
          gps_has_fix: true,
          gps_updated_at: recordedAt,
        })
        .eq("id", device.id);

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

      const hasLatitude = body.latitude !== undefined &&
        body.latitude !== null;

      const hasLongitude = body.longitude !== undefined &&
        body.longitude !== null;

      if (hasLatitude !== hasLongitude) {
        return respond({ error: "Incomplete event coordinates" }, 400);
      }

      if (
        hasLatitude &&
        !validCoordinates(body.latitude, body.longitude)
      ) {
        return respond({ error: "Invalid event coordinates" }, 400);
      }

      const { error } = await supabase
        .from("security_events")
        .insert({
          vehicle_id: device.vehicle_id,
          event_type: body.event_type,
          security_state: body.security_state,
          description: body.description ?? null,
          latitude: body.latitude ?? null,
          longitude: body.longitude ?? null,
        });

      if (error) {
        console.error("Security event error:", error.message);
        return respond({ error: "Failed to save event" }, 500);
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
        },
      );

      if (error) {
        console.error("Get commands error:", error.message);
        return respond({ error: "Failed to get commands" }, 500);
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
        typeof success !== "boolean"
      ) {
        return respond({ error: "Invalid command result" }, 400);
      }

      // Tandai EXPIRED jika perintah sudah melewati masa berlaku
      const { error: expireError } = await supabase
        .from("device_commands")
        .update({
          status: "EXPIRED",
        })
        .eq("id", commandId)
        .eq("device_ref", device.id)
        .eq("status", "DELIVERED")
        .not("expires_at", "is", null)
        .lte("expires_at", now);

      if (expireError) {
        console.error("Command expiration error:", expireError.message);
        return respond({ error: "Failed to check command expiration" }, 500);
      }

      // Simpan hasil perintah yang belum kedaluwarsa
      const { data, error } = await supabase
        .from("device_commands")
        .update({
          status: success ? "COMPLETED" : "FAILED",
          acknowledged_at: now,
          executed_at: success ? now : null,
        })
        .eq("id", commandId)
        .eq("device_ref", device.id)
        .eq("status", "DELIVERED")
        .or(`expires_at.is.null,expires_at.gt.${now}`)
        .select("id, command_type")
        .maybeSingle();

      if (error) {
        console.error("ACK error:", error.message);
        return respond({ error: "Failed to save command result" }, 500);
      }

      if (!data) {
        return respond(
          { error: "Command not found, expired, or already processed" },
          404,
        );
      }

      // Perbarui status pelacakan manual di devices secara independen dari keamanan.
      if (
        success &&
        (data.command_type === "ENABLE_MANUAL_TRACKING" ||
          data.command_type === "DISABLE_MANUAL_TRACKING")
      ) {
        const { error: trackUpdateError } = await supabase
          .from("devices")
          .update({
            manual_tracking_enabled: data.command_type === "ENABLE_MANUAL_TRACKING",
            manual_tracking_updated_at: now,
          })
          .eq("id", device.id);

        if (trackUpdateError) {
          console.error("Manual tracking update error:", trackUpdateError.message);
        }
      }

      return respond({
        success: true,
        message: "Command result saved",
      });
    }

    return respond({ error: "Unknown action" }, 400);
  } catch (error) {
    console.error("Device API error:", error);
    return respond({ error: "Invalid request or server error" }, 400);
  }
});
