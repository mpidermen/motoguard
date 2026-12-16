
import React, { useCallback, useEffect, useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";

type DeviceInfo = {
  paired: boolean;
  status: string;
  device_id: string | null;
  last_seen_at?: string | null;
  is_online?: boolean;
};

function getErrorMessage(error: any): string {
  return (
    error?.message ||
    error?.error ||
    "Terjadi kesalahan. Silakan coba lagi."
  );
}

export default function PairDeviceScreen() {
  const { theme } = useAppTheme();

  const { vehicleId, vehicleName } = useLocalSearchParams<{
    vehicleId: string;
    vehicleName: string;
  }>();

  const [deviceId, setDeviceId] = useState("");
  const [pairingCode, setPairingCode] = useState("");

  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loading, setLoading] = useState(false);

  // Kode yang baru diterbitkan setelah UNPAIR.
  const [newPairingCode, setNewPairingCode] = useState("");
  const [newPairingDeviceId, setNewPairingDeviceId] = useState("");
  const [expiresInHours, setExpiresInHours] = useState(24);

  const loadDeviceStatus = useCallback(async () => {
    if (!vehicleId) {
      setLoadingStatus(false);
      return;
    }

    setLoadingStatus(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        "device-status",
        {
          body: { vehicle_id: vehicleId },
        }
      );

      if (error) {
        throw new Error(await getFunctionError(error));
      }

      if (!data) {
        throw new Error("Server tidak mengirimkan data status perangkat.");
      }

      const statusData = data.result ?? data;

      setDeviceInfo({
        paired: statusData.paired === true,
        status: statusData.status ?? "UNKNOWN",
        device_id: statusData.device_id ?? null,
        last_seen_at: statusData.last_seen_at ?? null,
        is_online: statusData.is_online,
      });
    } catch (error) {
      Alert.alert(
        "Gagal memeriksa perangkat",
        getErrorMessage(error)
      );
    } finally {
      setLoadingStatus(false);
    }
  }, [vehicleId]);

  async function getFunctionError(error: any) {
    try {
      const details = await error.context?.json();
      return details?.error || details?.message || error.message;
    } catch {
      return error.message;
    }
  }

  useEffect(() => {
    loadDeviceStatus();
  }, [loadDeviceStatus]);

  async function handlePairing() {
    if (!vehicleId || !deviceId.trim() || !pairingCode.trim()) {
      Alert.alert(
        "Data belum lengkap",
        "Isi Device ID dan Pairing Code terlebih dahulu."
      );
      return;
    }

    setLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        "pair-device",
        {
          body: {
            vehicle_id: vehicleId,
            device_id: deviceId.trim(),
            pairing_code: pairingCode.trim(),
          },
        }
      );

      if (error) {
        throw new Error(await getFunctionError(error));
      }

      if (!data?.success) {
        throw new Error(
          data?.error || "Perangkat tidak berhasil dihubungkan."
        );
      }

      setPairingCode("");
      setDeviceId("");
      setNewPairingCode("");
      await loadDeviceStatus();

      Alert.alert(
        "Pairing berhasil!",
        `Perangkat ${data.device_id || deviceId.trim()} berhasil dihubungkan dengan ${
          vehicleName || "kendaraan"
        }.\n\nESP32 akan mengambil Device Token secara otomatis.`,
        [
          {
            text: "Kembali ke Dashboard",
            onPress: () => router.back(),
          },
        ]
      );
    } catch (error) {
      Alert.alert("Pairing gagal", getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  function confirmUnpair() {
    Alert.alert(
      "Lepaskan perangkat?",
      "ESP32 akan dilepaskan dari kendaraan ini. Fitur ARM, DISARM, dan pelacakan kendaraan tidak dapat digunakan sampai perangkat dipasangkan kembali.\n\nSetelah berhasil, MotoGuard akan membuat Pairing Code baru yang berlaku 24 jam.",
      [
        { text: "Batal", style: "cancel" },
        {
          text: "Ya, Lepaskan",
          style: "destructive",
          onPress: handleUnpair,
        },
      ]
    );
  }

  async function handleUnpair() {
    if (!vehicleId) return;

    setLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        "unpair-device",
        {
          body: { vehicle_id: vehicleId },
        }
      );

      if (error) {
        throw new Error(await getFunctionError(error));
      }

      if (!data?.success) {
        throw new Error(
          data?.error || "Perangkat gagal dilepaskan."
        );
      }

      const result = data.result ?? data;
      const generatedCode = result.pairing_code;
      const generatedDeviceId =
        result.device_id || deviceInfo?.device_id || "";

      if (!generatedCode) {
        throw new Error(
          "UNPAIR berhasil, tetapi Pairing Code baru tidak ditemukan pada respons server. Periksa status perangkat sebelum mencoba lagi."
        );
      }

      setNewPairingCode(generatedCode);
      setNewPairingDeviceId(generatedDeviceId);
      setExpiresInHours(result.expires_in_hours ?? 24);

      setDeviceInfo({
        paired: false,
        status: result.device_status ?? "READY",
        device_id: generatedDeviceId || null,
      });

      Alert.alert(
        "Perangkat berhasil dilepaskan",
        "ESP32 sudah siap dipasangkan kembali. Simpan Pairing Code baru sebelum meninggalkan halaman ini."
      );
    } catch (error) {
      Alert.alert("UNPAIR gagal", getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  }

  async function copyPairingCode() {
    if (!newPairingCode) return;

    try {
      await Clipboard.setStringAsync(newPairingCode);
      Alert.alert("Berhasil", "Pairing Code berhasil disalin.");
    } catch {
      Alert.alert("Gagal", "Tidak dapat menyalin Pairing Code.");
    }
  }

  async function savePairingCode() {
    if (!newPairingCode) return;

    try {
      const directory = FileSystem.documentDirectory;

      if (!directory) {
        throw new Error("Folder penyimpanan aplikasi tidak tersedia.");
      }

      const fileName = `MotoGuard-Pairing-${newPairingDeviceId || "ESP32"}.txt`;
      const fileUri = directory + fileName;

      const content = [
        "MOTOGUARD - PAIRING DEVICE",
        "==========================",
        "",
        `Device ID: ${newPairingDeviceId || "-"}`,
        `Pairing Code: ${newPairingCode}`,
        `Masa berlaku: ${expiresInHours} jam sejak dibuat`,
        `Kendaraan: ${vehicleName || "Kendaraan"}`,
        "",
        "Simpan kode ini dengan aman.",
        "Jangan bagikan kepada orang yang tidak dipercaya.",
      ].join("\n");

      await FileSystem.writeAsStringAsync(fileUri, content, {
        encoding: FileSystem.EncodingType.UTF8,
      });

      const canShare = await Sharing.isAvailableAsync();

      if (!canShare) {
        Alert.alert(
          "File berhasil dibuat",
          `File tersimpan di penyimpanan aplikasi:\n${fileUri}`
        );
        return;
      }

      await Sharing.shareAsync(fileUri, {
        mimeType: "text/plain",
        dialogTitle: "Simpan Pairing Code MotoGuard",
        UTI: "public.plain-text",
      });
    } catch (error) {
      Alert.alert(
        "Gagal menyimpan kode",
        getErrorMessage(error)
      );
    }
  }

  const isPaired = deviceInfo?.paired === true;
  const isOnline =
    deviceInfo?.is_online === true ||
    deviceInfo?.status === "ONLINE";

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <Pressable
              style={[
                styles.backButton,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
              ]}
              onPress={() => router.back()}
            >
              <Ionicons name="arrow-back" size={22} color={theme.text} />
            </Pressable>

            <Text style={[styles.headerTitle, { color: theme.text }]}>
              Atur Perangkat
            </Text>

            <View style={{ width: 42 }} />
          </View>

          <View
            style={[
              styles.illustration,
              { backgroundColor: theme.primarySoft },
            ]}
          >
            <Ionicons
              name="hardware-chip-outline"
              size={46}
              color={theme.primary}
            />
          </View>

          <Text style={[styles.title, { color: theme.text }]}>
            MotoGuard ESP32
          </Text>

          <Text style={[styles.subtitle, { color: theme.textMuted }]}>
            Kelola koneksi perangkat keamanan dengan kendaraan yang kamu pilih.
          </Text>

          <View
            style={[
              styles.vehicleInfo,
              {
                backgroundColor: theme.primarySoft,
                borderColor: theme.primaryBorder,
              },
            ]}
          >
            <Ionicons name="bicycle-outline" size={23} color={theme.primary} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.vehicleLabel, { color: theme.textMuted }]}>
                KENDARAAN PILIHAN
              </Text>
              <Text style={[styles.vehicleName, { color: theme.text }]}>
                {vehicleName || "Kendaraan"}
              </Text>
            </View>
          </View>

          {loadingStatus ? (
            <View
              style={[
                styles.form,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <ActivityIndicator color={theme.primary} />
              <Text style={[styles.helper, { color: theme.textMuted }]}>
                Memeriksa status perangkat...
              </Text>
            </View>
          ) : (
            <>
              {isPaired ? (
                <View
                  style={[
                    styles.form,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <View style={styles.statusHeader}>
                    <Ionicons
                      name="checkmark-circle"
                      size={24}
                      color="#16A36A"
                    />
                    <Text style={[styles.sectionTitle, { color: theme.text }]}>
                      Perangkat Terhubung
                    </Text>
                  </View>

                  <Text style={[styles.label, { color: theme.textSecondary }]}>
                    DEVICE ID
                  </Text>
                  <View
                    style={[
                      styles.deviceIdBox,
                      {
                        backgroundColor: theme.inputBg,
                        borderColor: theme.inputBorder,
                      },
                    ]}
                  >
                    <Text
                      selectable
                      style={[styles.deviceIdText, { color: theme.text }]}
                    >
                      {deviceInfo?.device_id || "-"}
                    </Text>
                  </View>

                  <View style={styles.connectionRow}>
                    <View
                      style={[
                        styles.statusDot,
                        { backgroundColor: isOnline ? "#16A36A" : "#E59A28" },
                      ]}
                    />
                    <Text style={[styles.connectionText, { color: theme.text }]}>
                      {isOnline ? "Online" : "Terhubung - status tidak online"}
                    </Text>
                  </View>

                  <Text style={[styles.helper, { color: theme.textMuted }]}>
                    Untuk memindahkan ESP32 ke kendaraan lain, lepaskan perangkat
                    terlebih dahulu. Setelah itu kamu bisa memasangkannya kembali
                    menggunakan Pairing Code baru.
                  </Text>

                  <Pressable
                    style={({ pressed }) => [
                      styles.dangerButton,
                      loading && { opacity: 0.6 },
                      pressed && { opacity: 0.85 },
                    ]}
                    onPress={confirmUnpair}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons
                          name="unlink-outline"
                          size={19}
                          color="#FFFFFF"
                        />
                        <Text style={styles.buttonText}>
                          Lepaskan Perangkat (UNPAIR)
                        </Text>
                      </>
                    )}
                  </Pressable>
                </View>
              ) : newPairingCode ? (
                <View
                  style={[
                    styles.form,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <View style={styles.statusHeader}>
                    <Ionicons
                      name="checkmark-circle"
                      size={24}
                      color="#16A36A"
                    />
                    <Text style={[styles.sectionTitle, { color: theme.text }]}>
                      ESP32 Siap Dipasangkan
                    </Text>
                  </View>

                  <Text style={[styles.helper, { color: theme.textMuted }]}>
                    Simpan kode berikut. Kode ini diperlukan untuk memasangkan
                    kembali ESP32 ke kendaraan.
                  </Text>

                  <Text style={[styles.label, { color: theme.textSecondary }]}>
                    DEVICE ID
                  </Text>
                  <Text style={[styles.deviceIdText, { color: theme.text }]}>
                    {newPairingDeviceId || "-"}
                  </Text>

                  <Text style={[styles.label, { color: theme.textSecondary }]}>
                    PAIRING CODE BARU
                  </Text>
                  <View
                    style={[
                      styles.codeBox,
                      {
                        backgroundColor: theme.inputBg,
                        borderColor: theme.primary,
                      },
                    ]}
                  >
                    <Text selectable style={[styles.codeText, { color: theme.text }]}>
                      {newPairingCode}
                    </Text>
                  </View>

                  <Text style={[styles.expiryText, { color: theme.textMuted }]}>
                    Berlaku {expiresInHours} jam sejak dibuat. Setelah kedaluwarsa,
                    kode tidak dapat digunakan untuk pairing.
                  </Text>

                  <Pressable
                    style={({ pressed }) => [
                      styles.button,
                      { backgroundColor: theme.primary },
                      pressed && { opacity: 0.85 },
                    ]}
                    onPress={copyPairingCode}
                  >
                    <Ionicons name="copy-outline" size={19} color="#FFFFFF" />
                    <Text style={styles.buttonText}>Salin Kode</Text>
                  </Pressable>

                  <Pressable
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      {
                        borderColor: theme.primary,
                        backgroundColor: theme.primarySoft,
                      },
                      pressed && { opacity: 0.85 },
                    ]}
                    onPress={savePairingCode}
                  >
                    <Ionicons
                      name="share-outline"
                      size={19}
                      color={theme.primary}
                    />
                    <Text
                      style={[styles.secondaryButtonText, { color: theme.primary }]}
                    >
                      Simpan / Bagikan Kode
                    </Text>
                  </Pressable>

                  <Pressable
                    style={styles.textButton}
                    onPress={() => {
                      setNewPairingCode("");
                      setNewPairingDeviceId("");
                    }}
                  >
                    <Text style={{ color: theme.textMuted, fontSize: 12 }}>
                      Tutup tampilan kode
                    </Text>
                  </Pressable>
                </View>
              ) : (
                <View
                  style={[
                    styles.form,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                  ]}
                >
                  <View style={styles.statusHeader}>
                    <Ionicons
                      name="alert-circle-outline"
                      size={24}
                      color="#E59A28"
                    />
                    <Text style={[styles.sectionTitle, { color: theme.text }]}>
                      Belum Ada Perangkat
                    </Text>
                  </View>

                  <Text style={[styles.helper, { color: theme.textMuted }]}>
                    Masukkan Device ID dan Pairing Code dari perangkat ESP32
                    yang ingin dihubungkan.
                  </Text>

                  <Text style={[styles.label, { color: theme.textSecondary }]}>
                    Device ID
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        borderColor: theme.inputBorder,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Contoh: MG-xxxxxxxx"
                    placeholderTextColor={theme.placeholder}
                    value={deviceId}
                    onChangeText={setDeviceId}
                    autoCapitalize="characters"
                    autoCorrect={false}
                  />

                  <Text style={[styles.label, { color: theme.textSecondary }]}>
                    Pairing Code
                  </Text>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        borderColor: theme.inputBorder,
                        color: theme.text,
                      },
                    ]}
                    placeholder="Masukkan kode pairing"
                    placeholderTextColor={theme.placeholder}
                    value={pairingCode}
                    onChangeText={setPairingCode}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />

                  <Pressable
                    style={({ pressed }) => [
                      styles.button,
                      { backgroundColor: theme.primary },
                      loading && { opacity: 0.7 },
                      pressed && { opacity: 0.85 },
                    ]}
                    onPress={handlePairing}
                    disabled={loading}
                  >
                    {loading ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <>
                        <Ionicons name="link-outline" size={19} color="#FFFFFF" />
                        <Text style={styles.buttonText}>
                          Hubungkan Perangkat
                        </Text>
                      </>
                    )}
                  </Pressable>
                </View>
              )}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingHorizontal: 20, paddingBottom: 35 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 17, fontWeight: "800" },
  illustration: {
    width: 88,
    height: 88,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginTop: 20,
    marginBottom: 16,
  },
  title: { fontSize: 22, fontWeight: "800", textAlign: "center" },
  subtitle: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 20,
  },
  vehicleInfo: {
    borderRadius: 15,
    borderWidth: 1,
    padding: 15,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  vehicleLabel: { fontSize: 10, fontWeight: "800", letterSpacing: 0.6 },
  vehicleName: { fontSize: 14, fontWeight: "800", marginTop: 3 },
  form: { padding: 20, borderRadius: 22, borderWidth: 1 },
  statusHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginBottom: 8,
  },
  sectionTitle: { fontSize: 15, fontWeight: "800", flex: 1 },
  label: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    marginTop: 16,
  },
  input: {
    height: 50,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    fontSize: 13.5,
  },
  deviceIdBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 13,
  },
  deviceIdText: {
    fontSize: 13,
    fontWeight: "700",
  },
  connectionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 15,
  },
  statusDot: { width: 9, height: 9, borderRadius: 5 },
  connectionText: { fontSize: 12, fontWeight: "700" },
  helper: { fontSize: 11, lineHeight: 18, marginTop: 12 },
  button: {
    height: 52,
    borderRadius: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    marginTop: 22,
  },
  dangerButton: {
    height: 52,
    borderRadius: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    marginTop: 22,
    backgroundColor: "#D94343",
  },
  buttonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  codeBox: {
    borderWidth: 1.5,
    borderRadius: 13,
    padding: 16,
    alignItems: "center",
  },
  codeText: {
    fontSize: 21,
    fontWeight: "900",
    letterSpacing: 2,
    textAlign: "center",
  },
  expiryText: {
    fontSize: 11,
    lineHeight: 17,
    marginTop: 10,
  },
  secondaryButton: {
    height: 50,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    marginTop: 12,
  },
  secondaryButtonText: { fontWeight: "700", fontSize: 13 },
  textButton: {
    alignItems: "center",
    paddingTop: 18,
  },
});
