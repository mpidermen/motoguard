import React, { useCallback, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Href, router, useFocusEffect } from "expo-router";
import { supabase } from "../../lib/supabase";
import {
  DeviceStatus,
  deriveGpsPresentation,
  deviceStatusPresentation,
  formatSecondsAgo,
} from "../../lib/device-status";
import {
  getSelectedVehicleId,
  setSelectedVehicleId,
} from "../../lib/selected-vehicle";
import {
  LocationLog,
  fetchLastLocation,
  secondsSince,
} from "../../lib/location";
import { getEventMeta, getUrgencyStyle } from "../../lib/security-events";
import { fetchUnreadCount } from "../../lib/notifications";
import { useAppTheme } from "../../contexts/theme-context";

type Vehicle = {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  plate_number: string | null;
};

type SecurityState =
  | "DISARMED"
  | "ARMED"
  | "SUSPECT"
  | "GPS_STANDBY"
  | "TRACKING";

type SecurityEvent = {
  id: number;
  vehicle_id: string;
  event_type: string;
  security_state: SecurityState;
  description: string | null;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
};

export default function HomeScreen() {
  const { theme, isDark } = useAppTheme();

  const [recentActivities, setRecentActivities] = useState<SecurityEvent[]>([]);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [selectedVehicle, setSelectedVehicle] =
    useState<Vehicle | null>(null);

  const [loadingVehicles, setLoadingVehicles] = useState(true);
  const [loadingDevice, setLoadingDevice] = useState(false);
  const [deviceStatus, setDeviceStatus] =
    useState<DeviceStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [lastLocation, setLastLocation] = useState<LocationLog | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const statusVehicleRef = useRef<string | null>(null);

  const [latestSecurityEvent, setLatestSecurityEvent] =
    useState<SecurityEvent | null>(null);
  const [sendingCommand, setSendingCommand] = useState(false);

  const loadRecentActivities = useCallback(async (vehicleId: string) => {
    const { data, error } = await supabase
      .from("security_events")
      .select("*")
      .eq("vehicle_id", vehicleId)
      .order("created_at", { ascending: false })
      .limit(5);

    if (error) {
      console.log("Gagal memuat aktivitas:", error.message);
      return;
    }

    setRecentActivities((data ?? []) as SecurityEvent[]);
  }, []);

  const loadDeviceStatus = useCallback(
    async (vehicleId: string, showLoading = false) => {
      if (showLoading) setLoadingDevice(true);

      const { data, error } = await supabase.functions.invoke(
        "device-status",
        {
          body: { vehicle_id: vehicleId },
        }
      );

      if (error) {
        console.log("Gagal memuat status perangkat:", error);
        setStatusError(true);
        // Pertahankan data kendaraan yang sama; buang data kendaraan lain.
        setDeviceStatus((prev) =>
          prev && statusVehicleRef.current === vehicleId ? prev : null
        );
      } else {
        statusVehicleRef.current = vehicleId;
        setStatusError(false);
        setDeviceStatus(data as DeviceStatus);
      }

      if (showLoading) setLoadingDevice(false);
    },
    []
  );

  const loadUnreadCount = useCallback(async () => {
    const count = await fetchUnreadCount();
    if (count !== null) setUnreadCount(count);
  }, []);

  const loadLastLocation = useCallback(async (vehicleId: string) => {
    const { data, error } = await fetchLastLocation(vehicleId);

    if (error) {
      console.log("Gagal memuat lokasi terakhir:", error.message);
      return;
    }

    setLastLocation(data);
  }, []);

  const loadSecurityStatus = useCallback(async (vehicleId: string) => {
    const { data, error } = await supabase
      .from("security_events")
      .select(`
        id,
        vehicle_id,
        event_type,
        security_state,
        description,
        latitude,
        longitude,
        created_at
      `)
      .eq("vehicle_id", vehicleId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.log("Gagal memuat status keamanan:", error.message);
      return;
    }

    setLatestSecurityEvent(data as SecurityEvent | null);
  }, []);

  async function sendSecurityCommand(command: "ARM" | "DISARM") {
    if (!selectedVehicle) {
      Alert.alert("Peringatan", "Pilih kendaraan terlebih dahulu.");
      return;
    }

    if (!deviceStatus?.paired) {
      Alert.alert(
        "Perangkat belum terpasang",
        "Hubungkan perangkat ESP32 terlebih dahulu."
      );
      return;
    }

    const activeSecurityCmd =
      deviceStatus.latest_security_command ??
      (deviceStatus.latest_command?.command_type === "ARM" ||
      deviceStatus.latest_command?.command_type === "DISARM"
        ? deviceStatus.latest_command
        : null);

    const currentCommandStatus = activeSecurityCmd?.status;
    if (
      currentCommandStatus === "PENDING" ||
      currentCommandStatus === "DELIVERED"
    ) {
      Alert.alert(
        "Perintah masih diproses",
        "Tunggu sampai ESP32 menyelesaikan perintah keamanan sebelumnya."
      );
      return;
    }

    setSendingCommand(true);

    const { data, error } = await supabase.rpc("create_device_command", {
      p_vehicle_id: selectedVehicle.id,
      p_command_type: command,
      p_expires_in_seconds: 300,
    });

    setSendingCommand(false);

    if (error) {
      Alert.alert("Gagal mengirim perintah", error.message);
      return;
    }

    await loadDeviceStatus(selectedVehicle.id);

    Alert.alert(
      "Perintah masuk antrean",
      `${command === "ARM" ? "Aktifkan" : "Matikan"} keamanan berhasil dikirim ke Supabase. Status awal: PENDING. Aplikasi akan memeriksa pembaruan status secara otomatis.`
    );

    console.log("Command ID:", data);
  }

  useFocusEffect(
    useCallback(() => {
      let active = true;
      let pollingTimer: ReturnType<typeof setInterval> | undefined;

      async function loadVehicles() {
        setLoadingVehicles(true);
        loadUnreadCount();

        const { data, error } = await supabase
          .from("vehicles")
          .select("id, name, brand, model, plate_number")
          .is("deleted_at", null)
          .order("created_at", { ascending: false });

        if (!active) return;

        if (error) {
          Alert.alert("Gagal memuat kendaraan", error.message);
          setLoadingVehicles(false);
          return;
        }

        const vehicleList = (data ?? []) as Vehicle[];
        setVehicles(vehicleList);

        const wantedId = getSelectedVehicleId() ?? selectedVehicle?.id;
        const selected =
          vehicleList.find((vehicle) => vehicle.id === wantedId) ??
          vehicleList[0] ??
          null;

        setSelectedVehicle(selected);
        setSelectedVehicleId(selected?.id ?? null);

        if (!selected) {
          setDeviceStatus(null);
          setLoadingVehicles(false);
          return;
        }

        setLatestSecurityEvent(null);
        setLastLocation(null);

        await Promise.all([
          loadDeviceStatus(selected.id, true),
          loadSecurityStatus(selected.id),
          loadRecentActivities(selected.id),
          loadLastLocation(selected.id),
        ]);

        if (!active) return;
        setLoadingVehicles(false);

        // Periksa status perintah secara berkala selama Dashboard terbuka.
        pollingTimer = setInterval(() => {
          if (active) {
            loadDeviceStatus(selected.id);
            loadSecurityStatus(selected.id);
            loadRecentActivities(selected.id);
            loadLastLocation(selected.id);
            loadUnreadCount();
          }
        }, 3000);
      }

      loadVehicles();

      return () => {
        active = false;
        if (pollingTimer) clearInterval(pollingTimer);
      };
    }, [
      selectedVehicle?.id,
      loadDeviceStatus,
      loadSecurityStatus,
      loadRecentActivities,
      loadLastLocation,
      loadUnreadCount,
    ])
  );

  // Gunakan perintah keamanan terbaru agar status GPS manual tidak menutupi status ARM/DISARM.
  const latestSecurityCommand =
    deviceStatus?.latest_security_command ??
    (deviceStatus?.latest_command?.command_type === "ARM" ||
    deviceStatus?.latest_command?.command_type === "DISARM"
      ? deviceStatus.latest_command
      : null);

  const securityState = latestSecurityEvent?.security_state ?? null;
  const isArmed = securityState !== null && securityState !== "DISARMED";

  const securityStateLabels: Record<SecurityState, string> = {
    DISARMED: "Perlindungan Nonaktif",
    ARMED: "Motor Terlindungi",
    SUSPECT: "Posisi Motor Berubah",
    GPS_STANDBY: "Memeriksa Perpindahan Motor",
    TRACKING: "Motor Terindikasi Dicuri",
  };

  const securityDescription: Record<SecurityState, string> = {
    DISARMED: "Sistem keamanan kendaraan sedang tidak aktif.",
    ARMED: "Sistem keamanan aktif memantau posisi dan getaran motor.",
    SUSPECT: "Perangkat mendeteksi perubahan posisi atau kemiringan motor.",
    GPS_STANDBY:
      "Sistem sedang memverifikasi apakah motor benar-benar berpindah.",
    TRACKING: "Mode darurat aktif. Sistem melacak kemungkinan pencurian.",
  };

  const currentSecurityTitle = securityState
    ? securityStateLabels[securityState]
    : "Status Belum Tersedia";

  const currentSecurityDescription = securityState
    ? securityDescription[securityState]
    : "Belum ada informasi status keamanan dari perangkat.";

  const securityTone = !securityState
    ? { fg: theme.textMuted, bg: theme.surfaceAlt, badge: "Menunggu" }
    : securityState === "TRACKING"
      ? { fg: theme.danger, bg: theme.dangerSoft, badge: "Bahaya" }
      : securityState === "SUSPECT" || securityState === "GPS_STANDBY"
        ? { fg: theme.warning, bg: theme.warningSoft, badge: "Waspada" }
        : securityState === "ARMED"
          ? { fg: theme.success, bg: theme.successSoft, badge: "Aktif" }
          : { fg: theme.textMuted, bg: theme.surfaceAlt, badge: "Nonaktif" };

  const commandStatusLabel = !latestSecurityCommand
    ? "Belum ada perintah keamanan"
    : latestSecurityCommand.status === "PENDING"
      ? "Menunggu ESP32 menerima perintah"
      : latestSecurityCommand.status === "DELIVERED"
        ? "Diterima ESP32, menunggu proses selesai"
        : latestSecurityCommand.status === "COMPLETED"
          ? latestSecurityCommand.command_type === "ARM"
            ? "Keamanan berhasil diaktifkan"
            : "Keamanan berhasil dimatikan"
          : latestSecurityCommand.status === "FAILED"
            ? "Perintah gagal dijalankan"
            : latestSecurityCommand.status === "EXPIRED"
              ? "Perintah kedaluwarsa"
              : `Status: ${latestSecurityCommand.status}`;

  const commandStatusColor =
    latestSecurityCommand?.status === "COMPLETED"
      ? theme.success
      : latestSecurityCommand?.status === "FAILED" ||
          latestSecurityCommand?.status === "EXPIRED"
        ? theme.danger
        : latestSecurityCommand?.status === "PENDING" ||
            latestSecurityCommand?.status === "DELIVERED"
          ? theme.warning
          : theme.textMuted;

  const commandProcessing =
    latestSecurityCommand?.status === "PENDING" ||
    latestSecurityCommand?.status === "DELIVERED";

  const presentation = deviceStatusPresentation({
    loading: loadingDevice,
    status: deviceStatus,
    hasError: statusError,
  });

  const gps = deriveGpsPresentation({
    deviceStatus,
    deviceKind: presentation.kind,
    securityState,
    lastLocation,
  });

  const gpsToneColor =
    gps.tone === "success"
      ? theme.success
      : gps.tone === "info"
        ? theme.info
        : gps.tone === "warning"
          ? theme.warning
          : gps.tone === "danger"
            ? theme.danger
            : theme.textMuted;

  const gpsToneBg =
    gps.tone === "success"
      ? theme.successSoft
      : gps.tone === "info"
        ? theme.infoSoft
        : gps.tone === "warning"
          ? theme.warningSoft
          : gps.tone === "danger"
            ? theme.dangerSoft
            : theme.surfaceAlt;

  const deviceToneColor =
    presentation.kind === "online"
      ? theme.success
      : presentation.kind === "offline"
        ? theme.danger
        : presentation.kind === "checking" ||
            presentation.kind === "unpaired" ||
            presentation.kind === "revoked"
          ? theme.warning
          : theme.textMuted;

  const deviceToneBg =
    presentation.kind === "online"
      ? theme.successSoft
      : presentation.kind === "offline"
        ? theme.dangerSoft
        : presentation.kind === "checking" ||
            presentation.kind === "unpaired" ||
            presentation.kind === "revoked"
          ? theme.warningSoft
          : theme.surfaceAlt;

  const deviceOffline = presentation.kind === "offline";

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 28 }}
      >
        {/* HEADER */}
        <View style={styles.header}>
          <View>
            <Text style={[styles.greeting, { color: theme.textMuted }]}>
              Sistem Keamanan Motor
            </Text>
            <Text style={[styles.appName, { color: theme.text }]}>
              MotoGuard
            </Text>
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.notificationButton,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
              pressed && { opacity: 0.8 },
            ]}
            onPress={() => router.push("/notifications" as Href)}
          >
            <Ionicons
              name="notifications-outline"
              size={22}
              color={theme.text}
            />
            {unreadCount > 0 && (
              <View
                style={[
                  styles.notificationBadge,
                  {
                    backgroundColor: theme.danger,
                    borderColor: theme.surface,
                  },
                ]}
              >
                <Text style={styles.notificationBadgeText}>
                  {unreadCount > 9 ? "9+" : unreadCount}
                </Text>
              </View>
            )}
          </Pressable>
        </View>

        {/* VEHICLE HERO CARD */}
        {loadingVehicles ? (
          <View
            style={[
              styles.vehicleCard,
              { backgroundColor: theme.heroBg, borderColor: theme.heroBorder },
            ]}
          >
            <ActivityIndicator color="#FFFFFF" />
            <Text style={styles.loadingVehicleText}>Memuat kendaraan...</Text>
          </View>
        ) : vehicles.length === 0 ? (
          <View
            style={[
              styles.vehicleCard,
              { backgroundColor: theme.heroBg, borderColor: theme.heroBorder },
            ]}
          >
            <View
              style={[
                styles.motorIcon,
                { backgroundColor: theme.heroSurface, marginBottom: 12 },
              ]}
            >
              <Ionicons name="bicycle-outline" size={30} color="#FFFFFF" />
            </View>
            <Text style={styles.vehicleName}>Belum ada kendaraan</Text>
            <Text style={[styles.vehiclePlate, { color: theme.heroTextMuted }]}>
              Tambahkan kendaraan untuk mulai melindungi motor dengan MotoGuard.
            </Text>
          </View>
        ) : (
          <>
            <View
              style={[
                styles.vehicleCard,
                { backgroundColor: theme.heroBg, borderColor: theme.heroBorder },
              ]}
            >
              <View style={styles.vehicleTop}>
                <View style={{ flex: 1 }}>
                  <View style={styles.heroLabelRow}>
                    <Text
                      style={[
                        styles.vehicleLabel,
                        { color: theme.heroTextMuted },
                      ]}
                    >
                      KENDARAAN AKTIF
                    </Text>
                    <View
                      style={[
                        styles.heroStatusBadge,
                        { backgroundColor: theme.heroSurface },
                      ]}
                    >
                      <View
                        style={[
                          styles.deviceIndicator,
                          { backgroundColor: presentation.color },
                        ]}
                      />
                      <Text
                        style={[
                          styles.heroStatusText,
                          { color: presentation.color },
                        ]}
                      >
                        {presentation.label}
                      </Text>
                    </View>
                  </View>

                  <Text style={styles.vehicleName} numberOfLines={1}>
                    {selectedVehicle?.name}
                  </Text>
                  <Text
                    style={[
                      styles.vehiclePlate,
                      { color: theme.heroTextMuted },
                    ]}
                  >
                    {[selectedVehicle?.brand, selectedVehicle?.model]
                      .filter(Boolean)
                      .join(" ") || "Model belum diisi"}
                    {selectedVehicle?.plate_number
                      ? ` • ${selectedVehicle.plate_number}`
                      : ""}
                  </Text>
                </View>

                <View
                  style={[
                    styles.motorIcon,
                    { backgroundColor: theme.heroSurface },
                  ]}
                >
                  <Ionicons name="bicycle" size={30} color="#FFFFFF" />
                </View>
              </View>

              <View
                style={[
                  styles.vehicleDivider,
                  { backgroundColor: theme.heroBorder },
                ]}
              />

              <View style={styles.deviceRow}>
                <Ionicons
                  name="hardware-chip-outline"
                  size={15}
                  color={theme.heroTextMuted}
                />
                <Text
                  style={[styles.deviceText, { color: theme.heroTextMuted }]}
                  numberOfLines={1}
                >
                  {deviceStatus?.device_id
                    ? `ESP32 (${deviceStatus.device_id})`
                    : "Perangkat ESP32"}
                </Text>
                <Text
                  style={[styles.lastSeenInline, { color: theme.heroTextMuted }]}
                >
                  {presentation.lastSeenText ?? "Siap dihubungkan"}
                </Text>
              </View>
            </View>

            {/* PEMILIH KENDARAAN */}
            {vehicles.length > 1 && (
              <View style={{ marginTop: 14 }}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}
                >
                  {vehicles.map((vehicle) => {
                    const active = selectedVehicle?.id === vehicle.id;
                    return (
                      <Pressable
                        key={vehicle.id}
                        onPress={() => {
                          setSelectedVehicleId(vehicle.id);
                          setSelectedVehicle(vehicle);
                        }}
                        style={({ pressed }) => [
                          styles.vehicleChip,
                          {
                            backgroundColor: active
                              ? theme.primary
                              : theme.surface,
                            borderColor: active ? theme.primary : theme.border,
                          },
                          pressed && { opacity: 0.85 },
                        ]}
                      >
                        <Text
                          style={[
                            styles.vehicleChipText,
                            { color: active ? "#FFFFFF" : theme.text },
                          ]}
                        >
                          {vehicle.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            )}
          </>
        )}

        {/* TOMBOL AKSI CEPAT KENDARAAN & PERANGKAT */}
        <View style={styles.quickActionRow}>
          {selectedVehicle && (
            <Pressable
              style={({ pressed }) => [
                styles.quickActionButton,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
                pressed && { opacity: 0.82 },
              ]}
              onPress={() =>
                router.push({
                  pathname: "/pair-device",
                  params: {
                    vehicleId: selectedVehicle.id,
                    vehicleName: selectedVehicle.name,
                  },
                })
              }
            >
              <View
                style={[
                  styles.quickActionIcon,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <Ionicons
                  name="hardware-chip-outline"
                  size={18}
                  color={theme.primary}
                />
              </View>
              <Text
                style={[styles.quickActionText, { color: theme.text }]}
                numberOfLines={1}
              >
                {deviceStatus?.paired ? "Atur ESP32" : "Hubungkan ESP32"}
              </Text>
            </Pressable>
          )}

          <Pressable
            style={({ pressed }) => [
              styles.quickActionButton,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
              pressed && { opacity: 0.82 },
            ]}
            onPress={() => router.push("/add-vehicle")}
          >
            <View
              style={[
                styles.quickActionIcon,
                { backgroundColor: theme.primarySoft },
              ]}
            >
              <Ionicons
                name="add-circle-outline"
                size={18}
                color={theme.primary}
              />
            </View>
            <Text
              style={[styles.quickActionText, { color: theme.text }]}
              numberOfLines={1}
            >
              Tambah Kendaraan
            </Text>
          </Pressable>
        </View>

        {/* KONTROL KEAMANAN KENDARAAN */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Keamanan Kendaraan
          </Text>
          <View
            style={[
              styles.sectionBadge,
              { backgroundColor: securityTone.bg },
            ]}
          >
            <Text
              style={[styles.sectionBadgeText, { color: securityTone.fg }]}
            >
              {securityTone.badge}
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.securityCard,
            {
              backgroundColor: theme.surface,
              borderColor:
                securityState === "TRACKING" ? theme.danger : theme.border,
            },
          ]}
        >
          <View style={styles.securityTopRow}>
            <View
              style={[
                styles.securityIconContainer,
                { backgroundColor: securityTone.bg },
              ]}
            >
              <Ionicons
                name={
                  securityState === "TRACKING"
                    ? "warning"
                    : isArmed
                      ? "shield-checkmark"
                      : "shield-outline"
                }
                size={30}
                color={securityTone.fg}
              />
            </View>

            <View style={{ flex: 1 }}>
              <Text style={[styles.securityTitle, { color: theme.text }]}>
                {currentSecurityTitle}
              </Text>
              <Text
                style={[
                  styles.securityDescription,
                  { color: theme.textSecondary },
                ]}
              >
                {currentSecurityDescription}
              </Text>
            </View>
          </View>

          <View
            style={[
              styles.commandStatusBox,
              {
                backgroundColor: theme.surfaceAlt,
                borderColor: theme.borderSubtle,
              },
            ]}
          >
            <Text
              style={[styles.commandStatusCaption, { color: theme.textMuted }]}
            >
              STATUS PERINTAH TERAKHIR
            </Text>
            <Text
              style={[
                styles.commandStatusText,
                { color: commandStatusColor },
              ]}
            >
              {commandStatusLabel}
            </Text>
            {latestSecurityCommand && (
              <Text
                style={[styles.commandStatusMeta, { color: theme.textMuted }]}
              >
                {latestSecurityCommand.command_type} •{" "}
                {latestSecurityCommand.status}
              </Text>
            )}
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.armButton,
              {
                backgroundColor: isArmed ? theme.danger : theme.primary,
              },
              (sendingCommand || commandProcessing || !deviceStatus?.paired) && {
                opacity: 0.55,
              },
              pressed && { opacity: 0.86 },
            ]}
            onPress={() => {
              sendSecurityCommand(isArmed ? "DISARM" : "ARM");
            }}
            disabled={
              sendingCommand || commandProcessing || !deviceStatus?.paired
            }
          >
            {sendingCommand || commandProcessing ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Ionicons
                name={isArmed ? "lock-open-outline" : "lock-closed-outline"}
                size={19}
                color="#FFFFFF"
              />
            )}
            <Text style={styles.armButtonText}>
              {sendingCommand
                ? "MENGIRIM PERINTAH..."
                : commandProcessing
                  ? "MENUNGGU ESP32..."
                  : isArmed
                    ? "MATIKAN KEAMANAN (DISARM)"
                    : "AKTIFKAN KEAMANAN (ARM)"}
            </Text>
          </Pressable>

          {deviceOffline && (
            <View
              style={[
                styles.offlineBanner,
                { backgroundColor: theme.warningSoft },
              ]}
            >
              <Ionicons
                name="cloud-offline-outline"
                size={16}
                color={theme.warningText}
              />
              <Text
                style={[styles.offlineNote, { color: theme.warningText }]}
              >
                Perangkat sedang offline. Perintah akan menunggu maksimal 5
                menit. Sistem keamanan di perangkat tetap berjalan sendiri.
              </Text>
            </View>
          )}

          <Text style={[styles.demoNote, { color: theme.textMuted }]}>
            Pembaruan otomatis setiap 3 detik selama Beranda terbuka.
          </Text>
        </View>

        {/* RINGKASAN GPS, PERANGKAT & LOKASI TERAKHIR */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Status GPS & Lokasi
          </Text>
          <Pressable onPress={() => router.push("/map")}>
            <Text style={[styles.seeAll, { color: theme.primaryText }]}>
              Buka Peta
            </Text>
          </Pressable>
        </View>

        <View style={styles.infoGrid}>
          <Pressable
            style={({ pressed }) => [
              styles.infoCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
              pressed && { opacity: 0.85 },
            ]}
            onPress={() => router.push("/map")}
          >
            <View style={[styles.infoIcon, { backgroundColor: gpsToneBg }]}>
              <Ionicons
                name={
                  gps.manualEnabled || gps.securityNeedsGps
                    ? "navigate-outline"
                    : "location-outline"
                }
                size={21}
                color={gpsToneColor}
              />
            </View>
            <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
              Status GPS
            </Text>
            <Text
              style={[styles.infoValue, { color: gpsToneColor }]}
              numberOfLines={2}
            >
              {gps.label}
            </Text>
            <Text
              style={[styles.infoSub, { color: theme.textSecondary }]}
              numberOfLines={2}
            >
              {gps.manualEnabled
                ? "Pelacakan manual aktif"
                : gps.securityNeedsGps
                  ? "Aktif untuk keamanan"
                  : "Ketuk untuk kontrol GPS"}
            </Text>
          </Pressable>

          <View
            style={[
              styles.infoCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <View style={[styles.infoIcon, { backgroundColor: deviceToneBg }]}>
              <Ionicons
                name="hardware-chip-outline"
                size={21}
                color={deviceToneColor}
              />
            </View>
            <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
              Perangkat ESP32
            </Text>
            <Text style={[styles.infoValue, { color: deviceToneColor }]}>
              {presentation.label}
            </Text>
            {presentation.lastSeenText && (
              <Text style={[styles.infoSub, { color: theme.textSecondary }]}>
                {presentation.lastSeenText}
              </Text>
            )}
          </View>
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.locationSummaryCard,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
            pressed && { opacity: 0.85 },
          ]}
          onPress={() => router.push("/map")}
        >
          <View
            style={[
              styles.infoIcon,
              { backgroundColor: theme.primarySoft, marginBottom: 0 },
            ]}
          >
            <Ionicons name="map-outline" size={21} color={theme.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
              Lokasi terakhir kendaraan
            </Text>
            {lastLocation ? (
              <>
                <Text style={[styles.infoValue, { color: theme.text }]}>
                  {lastLocation.latitude.toFixed(5)},{" "}
                  {lastLocation.longitude.toFixed(5)}
                </Text>
                <Text
                  style={[styles.infoSub, { color: theme.textSecondary }]}
                >
                  Diperbarui{" "}
                  {formatSecondsAgo(secondsSince(lastLocation.recorded_at))}
                </Text>
              </>
            ) : (
              <Text style={[styles.infoSub, { color: theme.textSecondary }]}>
                Belum ada koordinat tersimpan. Ketuk untuk membuka peta.
              </Text>
            )}
          </View>
          <Ionicons
            name="chevron-forward"
            size={18}
            color={theme.textMuted}
          />
        </Pressable>

        {/* AKTIVITAS TERBARU */}
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>
            Aktivitas Terbaru
          </Text>

          <Pressable
            onPress={() =>
              router.push({
                pathname: "/history",
                params: {
                  vehicleId: selectedVehicle?.id,
                  // Penanda waktu agar filter diterapkan lagi di setiap ketukan.
                  t: String(Date.now()),
                },
              })
            }
          >
            <Text style={[styles.seeAll, { color: theme.primaryText }]}>
              Lihat semua
            </Text>
          </Pressable>
        </View>

        {recentActivities.length === 0 ? (
          <View
            style={[
              styles.activityCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <View
              style={[
                styles.activityIcon,
                { backgroundColor: theme.surfaceAlt },
              ]}
            >
              <Ionicons
                name="time-outline"
                size={21}
                color={theme.textMuted}
              />
            </View>

            <View style={{ flex: 1 }}>
              <Text style={[styles.activityTitle, { color: theme.text }]}>
                Belum ada aktivitas
              </Text>
              <Text
                style={[styles.activityDescription, { color: theme.textMuted }]}
              >
                Riwayat keamanan kendaraan akan muncul di sini.
              </Text>
            </View>
          </View>
        ) : (
          <View style={{ gap: 10 }}>
            {recentActivities.map((item) => {
              const meta = getEventMeta(item.event_type);
              const urgency = getUrgencyStyle(meta.urgency, isDark);
              return (
                <Pressable
                  key={item.id}
                  style={({ pressed }) => [
                    styles.activityCard,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                    pressed && { opacity: 0.85 },
                  ]}
                  onPress={() =>
                    router.push({
                      pathname: "/event-detail",
                      params: { id: String(item.id) },
                    })
                  }
                >
                  <View
                    style={[
                      styles.activityIcon,
                      { backgroundColor: urgency.bg },
                    ]}
                  >
                    <Ionicons
                      name={meta.icon}
                      size={21}
                      color={urgency.color}
                    />
                  </View>

                  <View style={{ flex: 1 }}>
                    <View style={styles.activityTopRow}>
                      <Text
                        style={[styles.activityTitle, { color: theme.text }]}
                        numberOfLines={1}
                      >
                        {meta.label}
                      </Text>
                      <Text
                        style={[
                          styles.activityTime,
                          { color: theme.textMuted },
                        ]}
                      >
                        {formatSecondsAgo(secondsSince(item.created_at))}
                      </Text>
                    </View>

                    <Text
                      style={[
                        styles.activityDescription,
                        { color: theme.textSecondary },
                      ]}
                      numberOfLines={2}
                    >
                      {item.description || meta.fallbackDescription}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 18,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  greeting: { fontSize: 12, fontWeight: "600" },
  appName: {
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: -0.4,
    marginTop: 2,
  },
  notificationButton: {
    width: 46,
    height: 46,
    borderRadius: 15,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  notificationBadge: {
    position: "absolute",
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    top: 4,
    right: 4,
    borderWidth: 1.5,
  },
  notificationBadgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "800" },
  vehicleCard: {
    marginHorizontal: 20,
    borderRadius: 22,
    padding: 20,
    borderWidth: 1,
  },
  loadingVehicleText: {
    color: "#FFFFFF",
    textAlign: "center",
    marginTop: 10,
    fontSize: 13,
  },
  vehicleTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
  },
  heroLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  vehicleLabel: {
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.2,
  },
  heroStatusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  heroStatusText: { fontSize: 10, fontWeight: "700" },
  vehicleName: {
    color: "#FFFFFF",
    fontSize: 21,
    fontWeight: "800",
    marginTop: 8,
  },
  vehiclePlate: { fontSize: 12.5, marginTop: 4 },
  motorIcon: {
    width: 58,
    height: 58,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  vehicleDivider: { height: 1, marginVertical: 15 },
  deviceRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  deviceIndicator: { width: 7, height: 7, borderRadius: 4 },
  deviceText: { fontSize: 12, fontWeight: "600", flex: 1 },
  lastSeenInline: { fontSize: 11 },
  vehicleChip: {
    paddingHorizontal: 15,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  vehicleChipText: { fontSize: 12, fontWeight: "700" },
  quickActionRow: {
    flexDirection: "row",
    marginHorizontal: 20,
    marginTop: 12,
    gap: 10,
  },
  quickActionButton: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    padding: 12,
    borderRadius: 15,
    borderWidth: 1,
  },
  quickActionIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  quickActionText: { flex: 1, fontSize: 12, fontWeight: "700" },
  sectionHeader: {
    marginHorizontal: 20,
    marginTop: 22,
    marginBottom: 11,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  sectionTitle: { fontSize: 16, fontWeight: "800" },
  sectionBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  sectionBadgeText: { fontSize: 11, fontWeight: "800" },
  securityCard: {
    marginHorizontal: 20,
    padding: 18,
    borderRadius: 22,
    borderWidth: 1,
  },
  securityTopRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  securityIconContainer: {
    width: 58,
    height: 58,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  securityTitle: { fontSize: 17, fontWeight: "800" },
  securityDescription: { fontSize: 12, lineHeight: 18, marginTop: 4 },
  commandStatusBox: {
    marginTop: 14,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1,
  },
  commandStatusCaption: {
    fontSize: 9.5,
    fontWeight: "800",
    letterSpacing: 0.7,
  },
  commandStatusText: { fontSize: 12.5, fontWeight: "700", marginTop: 4 },
  commandStatusMeta: { fontSize: 10.5, marginTop: 3 },
  armButton: {
    width: "100%",
    height: 50,
    borderRadius: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    marginTop: 14,
    gap: 9,
  },
  armButtonText: {
    color: "#FFFFFF",
    fontSize: 12.5,
    fontWeight: "800",
    letterSpacing: 0.4,
  },
  offlineBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    padding: 11,
    borderRadius: 12,
    marginTop: 12,
  },
  offlineNote: { flex: 1, fontSize: 11, lineHeight: 16, fontWeight: "500" },
  demoNote: { fontSize: 10.5, textAlign: "center", marginTop: 10 },
  infoGrid: {
    flexDirection: "row",
    marginHorizontal: 20,
    gap: 10,
  },
  infoCard: {
    flex: 1,
    borderRadius: 18,
    padding: 15,
    borderWidth: 1,
  },
  infoIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 11,
  },
  infoLabel: { fontSize: 11, fontWeight: "600" },
  infoValue: {
    fontSize: 13.5,
    fontWeight: "800",
    marginTop: 5,
    fontVariant: ["tabular-nums"],
  },
  infoSub: { fontSize: 11, marginTop: 4, lineHeight: 15 },
  locationSummaryCard: {
    marginHorizontal: 20,
    marginTop: 10,
    borderRadius: 18,
    padding: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  seeAll: { fontSize: 12.5, fontWeight: "700" },
  activityCard: {
    marginHorizontal: 20,
    padding: 14,
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  activityIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  activityTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  activityTitle: { flex: 1, fontWeight: "700", fontSize: 13.5 },
  activityTime: { fontSize: 10.5, fontWeight: "600" },
  activityDescription: { fontSize: 11.5, marginTop: 4, lineHeight: 16 },
});
