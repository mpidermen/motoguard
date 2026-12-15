


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "public"."claim_device_commands"("p_device_id" "uuid") RETURNS TABLE("id" "uuid", "command_type" "text", "payload" "jsonb", "created_at" timestamp with time zone, "expires_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    -- 1. Tandai perintah yang sudah kedaluwarsa
    UPDATE public.device_commands AS dc
    SET status = 'EXPIRED'
    WHERE dc.device_ref = p_device_id
      AND dc.status IN ('PENDING', 'DELIVERED')
      AND dc.expires_at IS NOT NULL
      AND dc.expires_at <= NOW();

    -- 2. Tandai FAILED jika sudah mencapai 5 percobaan
    -- dan lease pengiriman sebelumnya sudah habis
    UPDATE public.device_commands AS dc
    SET status = 'FAILED'
    WHERE dc.device_ref = p_device_id
      AND dc.status = 'DELIVERED'
      AND dc.claimed_at <= NOW() - INTERVAL '60 seconds'
      AND dc.delivery_attempts >= 5;

    -- 3. Kembalikan ke PENDING jika lease habis
    -- agar bisa dicoba dikirim kembali
    UPDATE public.device_commands AS dc
    SET
        status = 'PENDING',
        claimed_at = NULL
    WHERE dc.device_ref = p_device_id
      AND dc.status = 'DELIVERED'
      AND dc.claimed_at <= NOW() - INTERVAL '60 seconds'
      AND dc.delivery_attempts < 5;

    -- 4. Ambil perintah PENDING dan tandai DELIVERED
    RETURN QUERY
    UPDATE public.device_commands AS dc
    SET
        status = 'DELIVERED',
        claimed_at = NOW(),
        delivery_attempts = dc.delivery_attempts + 1
    WHERE dc.id IN (
        SELECT c.id
        FROM public.device_commands AS c
        WHERE c.device_ref = p_device_id
          AND c.status = 'PENDING'
          AND (
              c.expires_at IS NULL
              OR c.expires_at > NOW()
          )
        ORDER BY c.created_at ASC
        FOR UPDATE SKIP LOCKED
    )
    RETURNING
        dc.id,
        dc.command_type,
        dc.payload,
        dc.created_at,
        dc.expires_at;
END;
$$;


ALTER FUNCTION "public"."claim_device_commands"("p_device_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."cleanup_old_security_events"() RETURNS integer
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_deleted integer;
begin
  delete from public.security_events e
  where e.created_at < now() - interval '30 days'
    and exists (
      select 1
      from public.security_events n
      where n.vehicle_id = e.vehicle_id
        and (n.created_at, n.id) > (e.created_at, e.id)
    );

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;


ALTER FUNCTION "public"."cleanup_old_security_events"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."create_device_command"("p_vehicle_id" "uuid", "p_command_type" "text", "p_expires_in_seconds" integer DEFAULT 60) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_device_id UUID;
    v_command_id UUID;
    v_user_id UUID;
BEGIN
    v_user_id := auth.uid();

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_command_type NOT IN (
        'ARM',
        'DISARM',
        'ENABLE_MANUAL_TRACKING',
        'DISABLE_MANUAL_TRACKING'
    ) THEN
        RAISE EXCEPTION 'Invalid command type';
    END IF;

    IF p_expires_in_seconds IS NULL
       OR p_expires_in_seconds < 1
       OR p_expires_in_seconds > 3600 THEN
        RAISE EXCEPTION 'Invalid expiration time';
    END IF;

    SELECT d.id
    INTO v_device_id
    FROM public.devices d
    JOIN public.vehicles v ON v.id = d.vehicle_id
    WHERE v.id = p_vehicle_id
      AND v.user_id = v_user_id
      AND d.paired_at IS NOT NULL
      AND d.device_token_hash IS NOT NULL;

    IF v_device_id IS NULL THEN
        RAISE EXCEPTION 'Vehicle not found or device not paired';
    END IF;

    INSERT INTO public.device_commands (
        device_ref,
        created_by,
        command_type,
        payload,
        status,
        expires_at
    )
    VALUES (
        v_device_id,
        v_user_id,
        p_command_type,
        '{}'::JSONB,
        'PENDING',
        NOW() + make_interval(secs => p_expires_in_seconds)
    )
    RETURNING id INTO v_command_id;

    RETURN v_command_id;
END;
$$;


ALTER FUNCTION "public"."create_device_command"("p_vehicle_id" "uuid", "p_command_type" "text", "p_expires_in_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    INSERT INTO public.profiles (id, full_name)
    VALUES (
        NEW.id,
        NEW.raw_user_meta_data ->> 'full_name'
    );

    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."has_newer_security_event"("p_vehicle_id" "uuid", "p_created_at" timestamp with time zone, "p_id" bigint) RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select exists (
    select 1
    from public.security_events n
    where n.vehicle_id = p_vehicle_id
      and (n.created_at, n.id) > (p_created_at, p_id)
      -- hanya menjawab untuk kendaraan milik pemanggil (mencegah kebocoran info)
      and exists (
        select 1
        from public.vehicles v
        where v.id = p_vehicle_id
          and v.user_id = (select auth.uid())
      )
  );
$$;


ALTER FUNCTION "public"."has_newer_security_event"("p_vehicle_id" "uuid", "p_created_at" timestamp with time zone, "p_id" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."notify_on_security_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_user     uuid;
  v_name     text;
  v_title    text;
  v_default  text;
  v_notif_id uuid;
  v_secret   text;
begin
  -- BLOK 1: membuat baris notifikasi (daftar notifikasi di aplikasi).
  -- Dipisah dari pengiriman push: jika push gagal, notifikasi tetap tersimpan.
  begin
    select v.user_id, v.name
      into v_user, v_name
    from public.vehicles v
    where v.id = new.vehicle_id;

    if v_user is null then
      return new;
    end if;

    -- Jenis kejadian yang memicu notifikasi. Ubah daftar ini jika ingin
    -- menambah/mengurangi jenis notifikasi (jenis lain diabaikan).
    case new.event_type
      when 'THEFT_DETECTED' then
        v_title   := 'Dugaan pencurian: ' || v_name;
        v_default := 'Perangkat mendeteksi motor berpindah tanpa izin.';
      when 'SUSPICIOUS_POSITION' then
        v_title   := 'Posisi motor mencurigakan: ' || v_name;
        v_default := 'Perubahan posisi atau kemiringan motor terdeteksi.';
      when 'GPS_STANDBY' then
        v_title   := 'Verifikasi GPS dimulai: ' || v_name;
        v_default := 'Kemiringan bertahan lama; GPS dan getaran mulai diverifikasi.';
      when 'VERIFICATION_TIMEOUT' then
        v_title   := 'Verifikasi tidak terbukti: ' || v_name;
        v_default := 'Tidak ada perpindahan yang terbukti; perangkat tetap memantau.';
      when 'SECURITY_ARMED' then
        v_title   := 'Keamanan diaktifkan: ' || v_name;
        v_default := 'Sistem keamanan motor diaktifkan.';
      when 'SECURITY_DISARMED' then
        v_title   := 'Keamanan dinonaktifkan: ' || v_name;
        v_default := 'Sistem keamanan motor dinonaktifkan.';
      else
        return new;
    end case;

    insert into public.notifications
      (user_id, vehicle_id, event_id, event_type, title, body)
    values
      (v_user, new.vehicle_id, new.id, new.event_type, v_title,
       coalesce(nullif(new.description, ''), v_default))
    on conflict (event_id) do nothing
    returning id into v_notif_id;
  exception when others then
    -- Jangan pernah menggagalkan insert kejadian dari ESP32.
    raise warning 'notify_on_security_event (buat notifikasi) gagal: %', sqlerrm;
    return new;
  end;

  if v_notif_id is null then
    return new;
  end if;

  -- BLOK 2: kirim push lewat Edge Function send-push (asinkron via pg_net).
  -- Rahasia webhook disimpan di Supabase Vault (lihat langkah setup).
  begin
    select ds.decrypted_secret
      into v_secret
    from vault.decrypted_secrets ds
    where ds.name = 'push_webhook_secret'
    limit 1;

    if v_secret is not null then
      perform net.http_post(
        url := 'https://eemkflbbvsgcnrgguzqj.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-webhook-secret', v_secret
        ),
        body := jsonb_build_object('notification_id', v_notif_id),
        timeout_milliseconds := 5000
      );
    end if;
  exception when others then
    raise warning 'notify_on_security_event (kirim push) gagal: %', sqlerrm;
  end;

  return new;
end;
$$;


ALTER FUNCTION "public"."notify_on_security_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."owns_device"("p_device_id" "uuid") RETURNS boolean
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.devices d
        JOIN public.vehicles v
            ON v.id = d.vehicle_id
        WHERE d.id = p_device_id
          AND v.user_id = (SELECT auth.uid())
    );
$$;


ALTER FUNCTION "public"."owns_device"("p_device_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."register_push_token"("p_token" "text", "p_platform" "text" DEFAULT NULL::"text", "p_device_name" "text" DEFAULT NULL::"text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare
  v_user uuid := (select auth.uid());
begin
  if v_user is null then
    raise exception 'Tidak terautentikasi';
  end if;

  if p_token is null
     or length(p_token) > 200
     or p_token !~ '^Expo(nent)?PushToken\[.+\]$' then
    raise exception 'Format push token tidak valid';
  end if;

  insert into public.push_tokens (user_id, expo_push_token, platform, device_name)
  values (v_user, p_token, left(p_platform, 20), left(p_device_name, 100))
  on conflict (expo_push_token) do update
    set user_id     = excluded.user_id,
        platform    = excluded.platform,
        device_name = excluded.device_name,
        updated_at  = now();
end;
$_$;


ALTER FUNCTION "public"."register_push_token"("p_token" "text", "p_platform" "text", "p_device_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."unregister_push_token"("p_token" "text") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  delete from public.push_tokens
  where expo_push_token = p_token
    and user_id = (select auth.uid());
end;
$$;


ALTER FUNCTION "public"."unregister_push_token"("p_token" "text") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."app_admins" (
    "user_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."app_admins" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."device_commands" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "device_ref" "uuid" NOT NULL,
    "created_by" "uuid",
    "command_type" "text" NOT NULL,
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'PENDING'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "acknowledged_at" timestamp with time zone,
    "executed_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "claimed_at" timestamp with time zone,
    "delivery_attempts" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "valid_command_status" CHECK (("status" = ANY (ARRAY['PENDING'::"text", 'DELIVERED'::"text", 'COMPLETED'::"text", 'FAILED'::"text", 'EXPIRED'::"text"]))),
    CONSTRAINT "valid_command_type" CHECK (("command_type" = ANY (ARRAY['ARM'::"text", 'DISARM'::"text", 'UPDATE_WIFI_CONFIG'::"text", 'ENABLE_MANUAL_TRACKING'::"text", 'DISABLE_MANUAL_TRACKING'::"text"])))
);


ALTER TABLE "public"."device_commands" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."devices" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "vehicle_id" "uuid",
    "device_id" "text" NOT NULL,
    "pairing_secret_hash" "text" NOT NULL,
    "last_seen_at" timestamp with time zone,
    "firmware_version" "text",
    "created_at" timestamp with time zone DEFAULT "now"(),
    "paired_at" timestamp with time zone,
    "device_token_hash" "text",
    "provisioning_status" "text" DEFAULT 'UNPROVISIONED'::"text",
    "bootstrap_secret_hash" "text",
    "token_claimed_at" timestamp with time zone,
    "manual_tracking_enabled" boolean DEFAULT false NOT NULL,
    "manual_tracking_updated_at" timestamp with time zone,
    "gps_has_fix" boolean,
    "gps_updated_at" timestamp with time zone,
    CONSTRAINT "valid_provisioning_status" CHECK (("provisioning_status" = ANY (ARRAY['UNPROVISIONED'::"text", 'READY'::"text", 'PAIRED'::"text", 'REVOKED'::"text"])))
);


ALTER TABLE "public"."devices" OWNER TO "postgres";


COMMENT ON COLUMN "public"."devices"."manual_tracking_enabled" IS 'Status pelacakan GPS manual yang sedang aktif di ESP32 (independen dari status ARM/DISARM).';



COMMENT ON COLUMN "public"."devices"."manual_tracking_updated_at" IS 'Waktu terakhir status pelacakan GPS manual diperbarui oleh perangkat.';



COMMENT ON COLUMN "public"."devices"."gps_has_fix" IS 'Apakah modul GPS perangkat saat ini memiliki sinyal fix yang valid.';



COMMENT ON COLUMN "public"."devices"."gps_updated_at" IS 'Waktu terakhir status fix GPS atau koordinat diterima dari perangkat.';



CREATE TABLE IF NOT EXISTS "public"."location_logs" (
    "id" bigint NOT NULL,
    "vehicle_id" "uuid" NOT NULL,
    "latitude" double precision NOT NULL,
    "longitude" double precision NOT NULL,
    "accuracy" real,
    "speed" real,
    "altitude" real,
    "source" "text" DEFAULT 'gps'::"text",
    "recorded_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"(),
    CONSTRAINT "valid_location_source" CHECK (("source" = ANY (ARRAY['gps'::"text", 'manual'::"text"])))
);


ALTER TABLE "public"."location_logs" OWNER TO "postgres";


ALTER TABLE "public"."location_logs" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."location_logs_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "vehicle_id" "uuid" NOT NULL,
    "event_id" bigint NOT NULL,
    "event_type" "text" NOT NULL,
    "title" "text" NOT NULL,
    "body" "text" NOT NULL,
    "is_read" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."notifications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "full_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."push_tokens" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "expo_push_token" "text" NOT NULL,
    "platform" "text",
    "device_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."push_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."security_events" (
    "id" bigint NOT NULL,
    "vehicle_id" "uuid" NOT NULL,
    "event_type" "text" NOT NULL,
    "security_state" "text" NOT NULL,
    "description" "text",
    "latitude" double precision,
    "longitude" double precision,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "valid_security_state" CHECK (("security_state" = ANY (ARRAY['DISARMED'::"text", 'ARMED'::"text", 'SUSPECT'::"text", 'GPS_STANDBY'::"text", 'TRACKING'::"text"])))
);


ALTER TABLE "public"."security_events" OWNER TO "postgres";


ALTER TABLE "public"."security_events" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME "public"."security_events_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."vehicles" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "brand" "text",
    "model" "text",
    "plate_number" "text",
    "created_at" timestamp with time zone DEFAULT "now"()
);


ALTER TABLE "public"."vehicles" OWNER TO "postgres";


ALTER TABLE ONLY "public"."app_admins"
    ADD CONSTRAINT "app_admins_pkey" PRIMARY KEY ("user_id");



ALTER TABLE ONLY "public"."device_commands"
    ADD CONSTRAINT "device_commands_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_device_id_key" UNIQUE ("device_id");



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_device_token_hash_key" UNIQUE ("device_token_hash");



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_vehicle_id_key" UNIQUE ("vehicle_id");



ALTER TABLE ONLY "public"."location_logs"
    ADD CONSTRAINT "location_logs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_event_id_key" UNIQUE ("event_id");



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."push_tokens"
    ADD CONSTRAINT "push_tokens_expo_push_token_key" UNIQUE ("expo_push_token");



ALTER TABLE ONLY "public"."push_tokens"
    ADD CONSTRAINT "push_tokens_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."security_events"
    ADD CONSTRAINT "security_events_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."vehicles"
    ADD CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id");



CREATE INDEX "idx_device_commands_pending" ON "public"."device_commands" USING "btree" ("device_ref", "created_at") WHERE ("status" = 'PENDING'::"text");



CREATE INDEX "idx_location_logs_vehicle_time" ON "public"."location_logs" USING "btree" ("vehicle_id", "recorded_at" DESC);



CREATE INDEX "idx_security_events_vehicle_time" ON "public"."security_events" USING "btree" ("vehicle_id", "created_at" DESC);



CREATE INDEX "notifications_user_created_idx" ON "public"."notifications" USING "btree" ("user_id", "created_at" DESC);



CREATE INDEX "notifications_user_unread_idx" ON "public"."notifications" USING "btree" ("user_id") WHERE ("is_read" = false);



CREATE INDEX "push_tokens_user_idx" ON "public"."push_tokens" USING "btree" ("user_id");



CREATE INDEX "security_events_created_at_idx" ON "public"."security_events" USING "btree" ("created_at");



CREATE INDEX "security_events_vehicle_created_idx" ON "public"."security_events" USING "btree" ("vehicle_id", "created_at" DESC, "id" DESC);



CREATE OR REPLACE TRIGGER "trg_notify_on_security_event" AFTER INSERT ON "public"."security_events" FOR EACH ROW EXECUTE FUNCTION "public"."notify_on_security_event"();



ALTER TABLE ONLY "public"."app_admins"
    ADD CONSTRAINT "app_admins_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."device_commands"
    ADD CONSTRAINT "device_commands_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id");



ALTER TABLE ONLY "public"."device_commands"
    ADD CONSTRAINT "device_commands_device_ref_fkey" FOREIGN KEY ("device_ref") REFERENCES "public"."devices"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."devices"
    ADD CONSTRAINT "devices_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."location_logs"
    ADD CONSTRAINT "location_logs_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "public"."security_events"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."notifications"
    ADD CONSTRAINT "notifications_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."push_tokens"
    ADD CONSTRAINT "push_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."security_events"
    ADD CONSTRAINT "security_events_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."vehicles"
    ADD CONSTRAINT "vehicles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE CASCADE;



CREATE POLICY "Users delete own non-latest security events" ON "public"."security_events" FOR DELETE TO "authenticated" USING (((EXISTS ( SELECT 1
   FROM "public"."vehicles" "v"
  WHERE (("v"."id" = "security_events"."vehicle_id") AND ("v"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) AND "public"."has_newer_security_event"("vehicle_id", "created_at", "id")));



CREATE POLICY "Users manage own profile" ON "public"."profiles" TO "authenticated" USING (("id" = "auth"."uid"())) WITH CHECK (("id" = "auth"."uid"()));



CREATE POLICY "Users manage own vehicles" ON "public"."vehicles" TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid"))) WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Users mark own notifications read" ON "public"."notifications" FOR UPDATE TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid"))) WITH CHECK (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Users send own device commands" ON "public"."device_commands" FOR INSERT TO "authenticated" WITH CHECK ((("created_by" = ( SELECT "auth"."uid"() AS "uid")) AND ("command_type" = ANY (ARRAY['ARM'::"text", 'DISARM'::"text", 'ENABLE_MANUAL_TRACKING'::"text", 'DISABLE_MANUAL_TRACKING'::"text"])) AND "public"."owns_device"("device_ref")));



CREATE POLICY "Users view own device commands" ON "public"."device_commands" FOR SELECT TO "authenticated" USING ("public"."owns_device"("device_ref"));



CREATE POLICY "Users view own notifications" ON "public"."notifications" FOR SELECT TO "authenticated" USING (("user_id" = ( SELECT "auth"."uid"() AS "uid")));



CREATE POLICY "Users view own security events" ON "public"."security_events" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."vehicles" "v"
  WHERE (("v"."id" = "security_events"."vehicle_id") AND ("v"."user_id" = "auth"."uid"())))));



CREATE POLICY "Users view own vehicle locations" ON "public"."location_logs" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."vehicles" "v"
  WHERE (("v"."id" = "location_logs"."vehicle_id") AND ("v"."user_id" = "auth"."uid"())))));



ALTER TABLE "public"."app_admins" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."device_commands" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."devices" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."location_logs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."push_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."security_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."vehicles" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "public"."claim_device_commands"("p_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."claim_device_commands"("p_device_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."cleanup_old_security_events"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."cleanup_old_security_events"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."create_device_command"("p_vehicle_id" "uuid", "p_command_type" "text", "p_expires_in_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."create_device_command"("p_vehicle_id" "uuid", "p_command_type" "text", "p_expires_in_seconds" integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."create_device_command"("p_vehicle_id" "uuid", "p_command_type" "text", "p_expires_in_seconds" integer) TO "service_role";



GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "anon";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."handle_new_user"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."has_newer_security_event"("p_vehicle_id" "uuid", "p_created_at" timestamp with time zone, "p_id" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."has_newer_security_event"("p_vehicle_id" "uuid", "p_created_at" timestamp with time zone, "p_id" bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."has_newer_security_event"("p_vehicle_id" "uuid", "p_created_at" timestamp with time zone, "p_id" bigint) TO "service_role";



REVOKE ALL ON FUNCTION "public"."notify_on_security_event"() FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."notify_on_security_event"() TO "service_role";



REVOKE ALL ON FUNCTION "public"."owns_device"("p_device_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."owns_device"("p_device_id" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."owns_device"("p_device_id" "uuid") TO "service_role";



REVOKE ALL ON FUNCTION "public"."register_push_token"("p_token" "text", "p_platform" "text", "p_device_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."register_push_token"("p_token" "text", "p_platform" "text", "p_device_name" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."register_push_token"("p_token" "text", "p_platform" "text", "p_device_name" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."unregister_push_token"("p_token" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."unregister_push_token"("p_token" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."unregister_push_token"("p_token" "text") TO "service_role";



GRANT ALL ON TABLE "public"."app_admins" TO "service_role";



GRANT ALL ON TABLE "public"."device_commands" TO "anon";
GRANT ALL ON TABLE "public"."device_commands" TO "authenticated";
GRANT ALL ON TABLE "public"."device_commands" TO "service_role";



GRANT ALL ON TABLE "public"."devices" TO "anon";
GRANT ALL ON TABLE "public"."devices" TO "authenticated";
GRANT ALL ON TABLE "public"."devices" TO "service_role";



GRANT ALL ON TABLE "public"."location_logs" TO "anon";
GRANT ALL ON TABLE "public"."location_logs" TO "authenticated";
GRANT ALL ON TABLE "public"."location_logs" TO "service_role";



GRANT ALL ON SEQUENCE "public"."location_logs_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."location_logs_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."location_logs_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."notifications" TO "service_role";
GRANT SELECT ON TABLE "public"."notifications" TO "authenticated";



GRANT UPDATE("is_read") ON TABLE "public"."notifications" TO "authenticated";



GRANT ALL ON TABLE "public"."profiles" TO "anon";
GRANT ALL ON TABLE "public"."profiles" TO "authenticated";
GRANT ALL ON TABLE "public"."profiles" TO "service_role";



GRANT ALL ON TABLE "public"."push_tokens" TO "service_role";



GRANT ALL ON TABLE "public"."security_events" TO "anon";
GRANT ALL ON TABLE "public"."security_events" TO "authenticated";
GRANT ALL ON TABLE "public"."security_events" TO "service_role";



GRANT ALL ON SEQUENCE "public"."security_events_id_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."security_events_id_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."security_events_id_seq" TO "service_role";



GRANT ALL ON TABLE "public"."vehicles" TO "anon";
GRANT ALL ON TABLE "public"."vehicles" TO "authenticated";
GRANT ALL ON TABLE "public"."vehicles" TO "service_role";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";







