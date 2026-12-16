import React, { useCallback, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Alert,
  Switch,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import OsmMap from "../../components/osm-map";
import { supabase } from "../../lib/supabase";
import {
  getSelectedVehicleId,
  setSelectedVehicleId,
} from "../../lib/selected-vehicle";
import {
  DeviceStatus,
  deriveGpsPresentation,
  deviceStatusPresentation,
  formatSecondsAgo,
} from "../../lib/device-status";
import {
  LocationLog,
  fetchLastLocation,
  formatCoordinate,
  secondsSince,
} from "../../lib/location";
import { useAppTheme } from "../../contexts/theme-context";

type Vehicle = {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  plate_number: string | null;
};

// Lokasi dianggap "sudah lama tidak diperbarui" jika lebih lama dari ini.
const STALE_LOCATION_SECONDS = 120;
const POLL_INTERVAL_MS = 4000;

export default function MapScreen() {
  const { theme } = useAppTheme();
  const activeVehicleIdRef = useRef<string | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const [following, setFollowing] = useState(true);
  const [centerToken, setCenterToken] = useState(0);

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selected, setSelected] = useState<Vehicle | null>(null);
  const [location, setLocation] = useState<LocationLog | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus | null>(null);
  const [securityState, setSecurityState] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [locationError, setLocationError] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [sendingGpsCommand, setSendingGpsCommand] = useState(false);

  const refreshVehicle = useCallback(async (vehicleId: string) => {
    const [locResult, statusResult, secResult] = await Promise.all([
      fetchLastLocation(vehicleId),
      supabase.functions.invoke("device-status", {
        body: { vehicle_id: vehicleId },
      }),
      supabase
        .from("security_events")
        .select("security_state")
        .eq("vehicle_id", vehicleId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    // Abaikan respons lama jika pengguna sudah berpindah kendaraan.
    if (activeVehicleIdRef.current !== vehicleId) return;

    if (locResult.error) {
      console.log("Gagal memuat lokasi:", locResult.error.message);
      setLocationError(true);
    } else {
      setLocationError(false);
      setLocation(locResult.data);
    }

    if (statusResult.error) {
      console.log("Gagal memuat status perangkat:", statusResult.error);
      setStatusError(true);
    } else {
      setStatusError(false);
      setDeviceStatus(statusResult.data as DeviceStatus);
    }

    if (!secResult.error) {
      setSecurityState(
        (secResult.data?.security_state as string | undefined) ?? null
      );
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let timer: ReturnType<typeof setInterval> | undefined;

      async function init() {
        setLoadError(null);

        const { data, error } = await supabase
          .from("vehicles")
          .select("id, name, brand, model, plate_number")
          .is("deleted_at", null)
          .order("created_at", { ascending: false });

        if (!active) return;

        if (error) {
          setLoadError(error.message);
          setLoading(false);
          return;
        }

        const list = (data ?? []) as Vehicle[];
        setVehicles(list);

        const wantedId = getSelectedVehicleId();
        const vehicle =
          list.find((v) => v.id === wantedId) ?? list[0] ?? null;

        setSelected(vehicle);
        setSelectedVehicleId(vehicle?.id ?? null);
        activeVehicleIdRef.current = vehicle?.id ?? null;

        if (!vehicle) {
          setLocation(null);
          setDeviceStatus(null);
          setSecurityState(null);
          setLoading(false);
          return;
        }

        setFollowing(true);
        setCenterToken((t) => t + 1);
        setLocation(null);
        setDeviceStatus(null);
        setSecurityState(null);

        await refreshVehicle(vehicle.id);
        if (!active) return;
        setLoading(false);

        timer = setInterval(() => {
          const id = activeVehicleIdRef.current;
          if (active && id) refreshVehicle(id);
        }, POLL_INTERVAL_MS);
      }

      init();

      return () => {
        active = false;
        if (timer) clearInterval(timer);
      };
    }, [refreshVehicle, reloadKey])
  );

  function selectVehicle(vehicle: Vehicle) {
    if (vehicle.id === selected?.id) return;
    setSelectedVehicleId(vehicle.id);
    activeVehicleIdRef.current = vehicle.id;
    setSelected(vehicle);
    setLocation(null);
    setDeviceStatus(null);
    setSecurityState(null);
    setFollowing(true);
    setCenterToken((t) => t + 1);
    refreshVehicle(vehicle.id);
  }

  async function toggleManualGps(nextEnabled: boolean) {
    if (!selected) {
      Alert.alert("Peringatan", "Pilih kendaraan terlebih dahulu.");
      return;
    }

    if (!deviceStatus?.paired) {
      Alert.alert(
        "Perangkat belum terpasang",
        "Hubungkan perangkat ESP32 terlebih dahulu sebelum mengaktifkan GPS manual.",
        [
          { text: "Tutup", style: "cancel" },
          {
            text: "Hubungkan",
            onPress: () =>
              router.push({
                pathname: "/pair-device",
                params: {
                  vehicleId: selected.id,
                  vehicleName: selected.name,
                },
              }),
          },
        ]
      );
      return;
    }

    const trackingCmd = deviceStatus.latest_tracking_command;
    if (
      trackingCmd &&
      (trackingCmd.status === "PENDING" || trackingCmd.status === "DELIVERED")
    ) {
      Alert.alert(
        "Perintah GPS masih diproses",
        "Tunggu hingga perangkat ESP32 menyelesaikan permintaan GPS sebelumnya."
      );
      return;
    }

    const commandType = nextEnabled
      ? "ENABLE_MANUAL_TRACKING"
      : "DISABLE_MANUAL_TRACKING";

    setSendingGpsCommand(true);

    const { error } = await supabase.rpc("create_device_command", {
      p_vehicle_id: selected.id,
      p_command_type: commandType,
      p_expires_in_seconds: 300,
    });

    setSendingGpsCommand(false);

    if (error) {
      Alert.alert("Gagal mengirim perintah GPS", error.message);
      return;
    }

    await refreshVehicle(selected.id);
  }

  // ---------- turunan tampilan ----------
  const devicePresentation = deviceStatusPresentation({
    loading: false,
    status: deviceStatus,
    hasError: statusError,
  });

  const gps = deriveGpsPresentation({
    deviceStatus,
    deviceKind: devicePresentation.kind,
    securityState,
    lastLocation: location,
  });

  const toneColors = {
    success: { fg: theme.success, bg: theme.successSoft },
    info: { fg: theme.info, bg: theme.infoSoft },
    warning: { fg: theme.warning, bg: theme.warningSoft },
    danger: { fg: theme.danger, bg: theme.dangerSoft },
    muted: { fg: theme.textMuted, bg: theme.surfaceAlt },
  }[gps.tone];

  const locationAgeSeconds = location
    ? secondsSince(location.recorded_at)
    : null;
  const locationStale =
    locationAgeSeconds !== null && locationAgeSeconds > STALE_LOCATION_SECONDS;

  let staleMessage: string | null = null;
  if (location && locationStale) {
    if (devicePresentation.kind === "offline") {
      staleMessage =
        "Perangkat sedang offline. Titik lokasi terakhir tetap ditampilkan.";
    } else if (gps.manualEnabled || gps.securityNeedsGps) {
      staleMessage =
        "Pelacakan aktif, tetapi belum ada pembaruan koordinat terbaru. GPS mungkin sedang mencari sinyal satelit.";
    } else {
      staleMessage =
        "GPS sedang nonaktif. Ini adalah titik lokasi terakhir yang berhasil dikirim perangkat.";
    }
  }

  const trackingCmd = deviceStatus?.latest_tracking_command ?? null;
  const trackingFailed =
    trackingCmd &&
    (trackingCmd.status === "FAILED" || trackingCmd.status === "EXPIRED");

  const toggleDisabled =
    sendingGpsCommand || gps.trackingPending || !deviceStatus?.paired;

  // ---------- render state ----------
  if (loading) {
    return (
      <SafeAreaView
        style={[
          styles.container,
          styles.center,
          { backgroundColor: theme.background },
        ]}
      >
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[styles.mutedText, { color: theme.textMuted }]}>
          Memuat peta kendaraan...
        </Text>
      </SafeAreaView>
    );
  }

  if (loadError) {
    return (
      <SafeAreaView
        style={[
          styles.container,
          styles.center,
          { backgroundColor: theme.background },
        ]}
      >
        <Ionicons
          name="cloud-offline-outline"
          size={48}
          color={theme.textMuted}
        />
        <Text style={[styles.stateTitle, { color: theme.text }]}>
          Peta tidak dapat dimuat
        </Text>
        <Text style={[styles.stateText, { color: theme.textMuted }]}>
          {loadError}
        </Text>
        <Pressable
          style={({ pressed }) => [
            styles.primaryButton,
            { backgroundColor: theme.primary },
            pressed && { opacity: 0.86 },
          ]}
          onPress={() => {
            setLoading(true);
            setReloadKey((k) => k + 1);
          }}
        >
          <Text style={styles.primaryButtonText}>Coba lagi</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  if (vehicles.length === 0 || !selected) {
    return (
      <SafeAreaView
        style={[
          styles.container,
          styles.center,
          { backgroundColor: theme.background },
        ]}
      >
        <View
          style={[
            styles.emptyHeroIcon,
            { backgroundColor: theme.primarySoft },
          ]}
        >
          <Ionicons name="bicycle-outline" size={44} color={theme.primary} />
        </View>
        <Text style={[styles.stateTitle, { color: theme.text }]}>
          Belum ada kendaraan
        </Text>
        <Text style={[styles.stateText, { color: theme.textMuted }]}>
          Tambahkan kendaraan dan hubungkan perangkat ESP32 untuk melacak
          lokasinya di peta.
        </Text>
        <Pressable
          style={({ pressed }) => [
            styles.primaryButton,
            { backgroundColor: theme.primary },
            pressed && { opacity: 0.86 },
          ]}
          onPress={() => router.push("/add-vehicle")}
        >
          <Text style={styles.primaryButtonText}>Tambah Kendaraan</Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      {/* HEADER */}
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: theme.text }]}>Peta Lokasi</Text>
          <Text style={[styles.subtitle, { color: theme.textMuted }]}>
            {selected.name}
            {selected.plate_number ? ` • ${selected.plate_number}` : ""}
          </Text>
        </View>

        <View
          style={[
            styles.devicePill,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          <View
            style={[
              styles.statusDot,
              {
                backgroundColor:
                  devicePresentation.kind === "online"
                    ? theme.success
                    : devicePresentation.kind === "offline"
                      ? theme.danger
                      : theme.warning,
              },
            ]}
          />
          <Text
            style={[
              styles.devicePillText,
              {
                color:
                  devicePresentation.kind === "online"
                    ? theme.success
                    : devicePresentation.kind === "offline"
                      ? theme.danger
                      : theme.warning,
              },
            ]}
          >
            {devicePresentation.label}
          </Text>
        </View>
      </View>

      {/* PEMILIH KENDARAAN */}
      {vehicles.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ flexGrow: 0 }}
          contentContainerStyle={styles.chipRow}
        >
          {vehicles.map((v) => {
            const active = selected.id === v.id;
            return (
              <Pressable
                key={v.id}
                onPress={() => selectVehicle(v)}
                style={({ pressed }) => [
                  styles.chip,
                  {
                    backgroundColor: active ? theme.primary : theme.surface,
                    borderColor: active ? theme.primary : theme.border,
                  },
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? "#FFFFFF" : theme.text },
                  ]}
                >
                  {v.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* PETA */}
        <View
          style={[
            styles.mapWrapper,
            {
              backgroundColor: theme.mapPlaceholder,
              borderColor: theme.border,
            },
          ]}
        >
          <OsmMap
            latitude={location ? location.latitude : null}
            longitude={location ? location.longitude : null}
            stale={locationStale}
            follow={following}
            centerToken={centerToken}
            onUserPan={() => setFollowing(false)}
          />

          {/* BADGE STATUS GPS DI ATAS PETA */}
          <View
            style={[
              styles.mapGpsBadge,
              {
                backgroundColor: theme.mapOverlayBg,
                borderColor: theme.border,
              },
            ]}
          >
            <View
              style={[styles.statusDot, { backgroundColor: toneColors.fg }]}
            />
            <Text style={[styles.mapGpsText, { color: theme.text }]}>
              {gps.label}
            </Text>
          </View>

          {/* TOMBOL PUSATKAN PETA */}
          {location ? (
            <Pressable
              style={({ pressed }) => [
                styles.centerButton,
                {
                  backgroundColor: following ? theme.primary : theme.surface,
                  borderColor: following ? theme.primary : theme.border,
                },
                pressed && { opacity: 0.85 },
              ]}
              onPress={() => {
                setFollowing(true);
                setCenterToken((t) => t + 1);
              }}
            >
              <Ionicons
                name="locate"
                size={21}
                color={following ? "#FFFFFF" : theme.primary}
              />
            </Pressable>
          ) : (
            <View
              style={[
                styles.noLocationBox,
                {
                  backgroundColor: theme.mapOverlayBg,
                  borderColor: theme.border,
                },
              ]}
              pointerEvents="none"
            >
              <View
                style={[
                  styles.noLocationIcon,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <Ionicons
                  name="location-outline"
                  size={20}
                  color={theme.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.noLocationTitle, { color: theme.text }]}>
                  Lokasi belum tersedia
                </Text>
                <Text
                  style={[styles.noLocationText, { color: theme.textMuted }]}
                >
                  {locationError
                    ? "Lokasi tidak dapat dimuat. Periksa koneksi internet kamu."
                    : gps.manualEnabled || gps.securityNeedsGps
                      ? "ESP32 sedang mencari sinyal satelit GPS. Marker akan muncul begitu koordinat diterima."
                      : "Aktifkan GPS manual di bawah atau aktifkan keamanan untuk mulai melacak posisi motor."}
                </Text>
              </View>
            </View>
          )}
        </View>

        {/* KONTROL GPS MANUAL */}
        <View
          style={[
            styles.controlCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.controlHeader}>
            <View
              style={[styles.controlIcon, { backgroundColor: toneColors.bg }]}
            >
              {sendingGpsCommand || gps.trackingPending ? (
                <ActivityIndicator size="small" color={toneColors.fg} />
              ) : (
                <Ionicons
                  name={
                    gps.manualEnabled
                      ? "radio-outline"
                      : gps.securityNeedsGps
                        ? "shield-checkmark-outline"
                        : "location-outline"
                  }
                  size={22}
                  color={toneColors.fg}
                />
              )}
            </View>

            <View style={{ flex: 1 }}>
              <View style={styles.controlTitleRow}>
                <Text style={[styles.controlTitle, { color: theme.text }]}>
                  GPS Manual
                </Text>
                <View
                  style={[styles.gpsPill, { backgroundColor: toneColors.bg }]}
                >
                  <Text style={[styles.gpsPillText, { color: toneColors.fg }]}>
                    {gps.label}
                  </Text>
                </View>
              </View>
              <Text
                style={[styles.controlDesc, { color: theme.textSecondary }]}
              >
                {gps.description}
              </Text>
            </View>

            <Switch
              value={gps.manualEnabled}
              onValueChange={toggleManualGps}
              disabled={toggleDisabled}
              trackColor={{
                false: theme.switchTrackOff,
                true: theme.primary,
              }}
              thumbColor={theme.switchThumb}
            />
          </View>

          {/* Tombol cepat aktif/nonaktif agar mudah dijangkau */}
          <Pressable
            style={({ pressed }) => [
              styles.gpsActionBtn,
              {
                backgroundColor: gps.manualEnabled
                  ? theme.dangerSoft
                  : theme.primary,
                borderColor: gps.manualEnabled
                  ? theme.danger
                  : theme.primary,
                borderWidth: gps.manualEnabled ? 1 : 0,
              },
              toggleDisabled && { opacity: 0.55 },
              pressed && !toggleDisabled && { opacity: 0.86 },
            ]}
            disabled={toggleDisabled}
            onPress={() => toggleManualGps(!gps.manualEnabled)}
          >
            {sendingGpsCommand || gps.trackingPending ? (
              <ActivityIndicator
                size="small"
                color={gps.manualEnabled ? theme.danger : "#FFFFFF"}
              />
            ) : (
              <Ionicons
                name={gps.manualEnabled ? "power-outline" : "navigate"}
                size={18}
                color={gps.manualEnabled ? theme.danger : "#FFFFFF"}
              />
            )}
            <Text
              style={[
                styles.gpsActionBtnText,
                { color: gps.manualEnabled ? theme.danger : "#FFFFFF" },
              ]}
            >
              {sendingGpsCommand
                ? "Mengirim Perintah..."
                : gps.trackingPending
                  ? gps.label
                  : gps.manualEnabled
                    ? "Nonaktifkan GPS Manual"
                    : "Aktifkan GPS Manual"}
            </Text>
          </Pressable>

          {/* Catatan status keamanan independen & peringatan offline */}
          {gps.securityNeedsGps && !gps.manualEnabled && (
            <View
              style={[
                styles.inlineNote,
                { backgroundColor: theme.infoSoft },
              ]}
            >
              <Ionicons
                name="shield-checkmark-outline"
                size={16}
                color={theme.info}
              />
              <Text style={[styles.inlineNoteText, { color: theme.info }]}>
                Sistem keamanan sedang aktif. GPS keamanan tetap berjalan
                otomatis meski GPS manual nonaktif.
              </Text>
            </View>
          )}

          {devicePresentation.kind === "offline" && deviceStatus?.paired && (
            <View
              style={[
                styles.inlineNote,
                { backgroundColor: theme.warningSoft },
              ]}
            >
              <Ionicons
                name="cloud-offline-outline"
                size={16}
                color={theme.warningText}
              />
              <Text
                style={[styles.inlineNoteText, { color: theme.warningText }]}
              >
                Perangkat sedang offline. Perintah GPS manual akan menunggu di
                server maksimal 5 menit hingga ESP32 kembali online.
              </Text>
            </View>
          )}

          {trackingFailed && !gps.trackingPending && (
            <View
              style={[
                styles.inlineNote,
                { backgroundColor: theme.dangerSoft },
              ]}
            >
              <Ionicons
                name="alert-circle-outline"
                size={16}
                color={theme.danger}
              />
              <Text style={[styles.inlineNoteText, { color: theme.danger }]}>
                {trackingCmd.status === "EXPIRED"
                  ? "Perintah GPS terakhir kedaluwarsa karena perangkat tidak merespons."
                  : "Perintah GPS terakhir gagal dijalankan oleh perangkat."}
              </Text>
            </View>
          )}
        </View>

        {/* KARTU TELEMETRI LOKASI TERAKHIR */}
        <View
          style={[
            styles.infoCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={styles.infoHeaderRow}>
            <Text style={[styles.infoSectionTitle, { color: theme.text }]}>
              Lokasi Terakhir
            </Text>
            {location?.source && (
              <View
                style={[
                  styles.sourceChip,
                  { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
                ]}
              >
                <Text style={[styles.sourceText, { color: theme.textMuted }]}>
                  {location.source === "manual"
                    ? "Mode Manual"
                    : "Mode Keamanan"}
                </Text>
              </View>
            )}
          </View>

          {location ? (
            <>
              {staleMessage && (
                <View
                  style={[
                    styles.staleBox,
                    { backgroundColor: theme.warningSoft },
                  ]}
                >
                  <Ionicons
                    name="time-outline"
                    size={16}
                    color={theme.warningText}
                  />
                  <Text
                    style={[styles.staleText, { color: theme.warningText }]}
                  >
                    {staleMessage}
                  </Text>
                </View>
              )}

              <View style={styles.row}>
                <View style={styles.cell}>
                  <Text style={[styles.cellLabel, { color: theme.textMuted }]}>
                    Latitude
                  </Text>
                  <Text style={[styles.cellValue, { color: theme.text }]}>
                    {formatCoordinate(location.latitude)}
                  </Text>
                </View>
                <View style={styles.cell}>
                  <Text style={[styles.cellLabel, { color: theme.textMuted }]}>
                    Longitude
                  </Text>
                  <Text style={[styles.cellValue, { color: theme.text }]}>
                    {formatCoordinate(location.longitude)}
                  </Text>
                </View>
              </View>

              <View
                style={[
                  styles.divider,
                  { backgroundColor: theme.borderSubtle },
                ]}
              />

              <View style={styles.row}>
                <View style={styles.cell}>
                  <Text style={[styles.cellLabel, { color: theme.textMuted }]}>
                    Diperbarui
                  </Text>
                  <Text style={[styles.cellValue, { color: theme.text }]}>
                    {formatSecondsAgo(locationAgeSeconds ?? 0)}
                  </Text>
                  <Text style={[styles.cellSub, { color: theme.textMuted }]}>
                    {new Date(location.recorded_at).toLocaleString("id-ID")}
                  </Text>
                </View>
                <View style={styles.cell}>
                  <Text style={[styles.cellLabel, { color: theme.textMuted }]}>
                    Kecepatan
                  </Text>
                  <Text style={[styles.cellValue, { color: theme.text }]}>
                    {location.speed === null
                      ? "-"
                      : `${Math.round(location.speed)} km/jam`}
                  </Text>
                  {location.accuracy !== null && (
                    <Text style={[styles.cellSub, { color: theme.textMuted }]}>
                      Akurasi ±{Math.round(location.accuracy)} m
                    </Text>
                  )}
                </View>
              </View>
            </>
          ) : (
            <View style={styles.emptyTelemetry}>
              <Text
                style={[styles.emptyTelemetryText, { color: theme.textMuted }]}
              >
                Belum ada riwayat koordinat yang tersimpan untuk kendaraan ini.
              </Text>
            </View>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { alignItems: "center", justifyContent: "center", padding: 28 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 12,
  },
  title: { fontSize: 24, fontWeight: "800", letterSpacing: -0.3 },
  subtitle: { fontSize: 12, marginTop: 3, fontWeight: "500" },
  devicePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  devicePillText: { fontSize: 11, fontWeight: "700" },
  chipRow: { paddingHorizontal: 20, paddingBottom: 12, gap: 8 },
  chip: {
    paddingHorizontal: 15,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "700" },
  scrollContent: { paddingBottom: 26, gap: 14 },
  mapWrapper: {
    height: 310,
    marginHorizontal: 20,
    borderRadius: 22,
    overflow: "hidden",
    borderWidth: 1,
  },
  mapGpsBadge: {
    position: "absolute",
    top: 12,
    left: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  mapGpsText: { fontSize: 11, fontWeight: "700" },
  centerButton: {
    position: "absolute",
    right: 12,
    bottom: 12,
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
  },
  noLocationBox: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 13,
  },
  noLocationIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  noLocationTitle: { fontSize: 13, fontWeight: "700" },
  noLocationText: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  controlCard: {
    marginHorizontal: 20,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    gap: 12,
  },
  controlHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  controlIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  controlTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  controlTitle: { fontSize: 15, fontWeight: "800" },
  gpsPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  gpsPillText: { fontSize: 10, fontWeight: "800" },
  controlDesc: { fontSize: 11.5, lineHeight: 17, marginTop: 4 },
  gpsActionBtn: {
    height: 46,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  gpsActionBtnText: { fontSize: 13, fontWeight: "700" },
  inlineNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: 12,
    padding: 10,
  },
  inlineNoteText: { flex: 1, fontSize: 11, lineHeight: 16, fontWeight: "500" },
  infoCard: {
    marginHorizontal: 20,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
  },
  infoHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 12,
  },
  infoSectionTitle: { fontSize: 14, fontWeight: "800" },
  sourceChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  sourceText: { fontSize: 10, fontWeight: "700" },
  staleBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: 12,
    padding: 10,
    marginBottom: 14,
  },
  staleText: { flex: 1, fontSize: 11, lineHeight: 16, fontWeight: "500" },
  row: { flexDirection: "row", gap: 14 },
  cell: { flex: 1 },
  cellLabel: { fontSize: 11, fontWeight: "600" },
  cellValue: {
    fontSize: 14,
    fontWeight: "700",
    marginTop: 4,
    fontVariant: ["tabular-nums"],
  },
  cellSub: { fontSize: 10.5, marginTop: 3, lineHeight: 15 },
  divider: { height: 1, marginVertical: 13 },
  emptyTelemetry: { paddingVertical: 6 },
  emptyTelemetryText: { fontSize: 12, lineHeight: 18 },
  emptyHeroIcon: {
    width: 84,
    height: 84,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  stateTitle: {
    fontSize: 18,
    fontWeight: "800",
    marginTop: 16,
    textAlign: "center",
  },
  stateText: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 20,
    marginTop: 8,
  },
  mutedText: { fontSize: 12, marginTop: 12 },
  primaryButton: {
    marginTop: 20,
    paddingHorizontal: 26,
    paddingVertical: 13,
    borderRadius: 13,
  },
  primaryButtonText: { color: "#FFFFFF", fontWeight: "700" },
});
