import React, { useState } from "react";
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
import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";

export default function PairDeviceScreen() {
  const { theme } = useAppTheme();
  const { vehicleId, vehicleName } = useLocalSearchParams<{
    vehicleId: string;
    vehicleName: string;
  }>();

  const [deviceId, setDeviceId] = useState("");
  const [pairingCode, setPairingCode] = useState("");
  const [loading, setLoading] = useState(false);

  async function handlePairing() {
    if (!vehicleId || !deviceId.trim() || !pairingCode.trim()) {
      Alert.alert("Data belum lengkap", "Isi Device ID dan Pairing Code.");
      return;
    }

    setLoading(true);

    try {
      const { data, error } = await supabase.functions.invoke("pair-device", {
        body: {
          vehicle_id: vehicleId,
          device_id: deviceId.trim(),
          pairing_code: pairingCode.trim(),
        },
      });

      if (error) {
        let message = error.message;

        try {
          const details = await error.context?.json();
          if (details?.error) message = details.error;
        } catch {
          // Gunakan pesan error bawaan.
        }

        Alert.alert("Pairing gagal", message);
        return;
      }

      if (!data?.success) {
        Alert.alert(
          "Pairing gagal",
          data?.error || "Perangkat tidak berhasil dihubungkan."
        );
        return;
      }

      Alert.alert(
        "Pairing berhasil!",
        `Perangkat ${data.device_id} berhasil dihubungkan dengan ${
          vehicleName || "kendaraan"
        }.\n\nDevice Token akan diambil langsung oleh ESP32.`,
        [
          {
            text: "Kembali ke Dashboard",
            onPress: () => router.back(),
          },
        ]
      );
    } catch (error) {
      Alert.alert(
        "Terjadi kesalahan",
        error instanceof Error
          ? error.message
          : "Tidak dapat menghubungi server."
      );
    } finally {
      setLoading(false);
    }
  }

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
              style={({ pressed }) => [
                styles.backButton,
                { backgroundColor: theme.surface, borderColor: theme.border },
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => router.back()}
            >
              <Ionicons name="arrow-back" size={22} color={theme.text} />
            </Pressable>

            <Text style={[styles.headerTitle, { color: theme.text }]}>
              Hubungkan Perangkat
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
            Pairing MotoGuard
          </Text>

          <Text style={[styles.subtitle, { color: theme.textMuted }]}>
            Hubungkan perangkat ESP32 dengan kendaraan yang kamu pilih.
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

          <View
            style={[
              styles.form,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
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

            <Text style={[styles.helper, { color: theme.textMuted }]}>
              Device ID dan Pairing Code diperoleh saat perangkat MotoGuard
              diprovisikan.
            </Text>

            <Pressable
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: theme.primary },
                loading && { opacity: 0.7 },
                pressed && { opacity: 0.86 },
              ]}
              onPress={handlePairing}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="link-outline" size={19} color="#FFFFFF" />
                  <Text style={styles.buttonText}>Hubungkan Perangkat</Text>
                </>
              )}
            </Pressable>
          </View>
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
  label: { fontSize: 12, fontWeight: "700", marginBottom: 8, marginTop: 13 },
  input: {
    height: 50,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    fontSize: 13.5,
  },
  helper: { fontSize: 11, lineHeight: 17, marginTop: 12 },
  button: {
    height: 52,
    borderRadius: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    marginTop: 22,
  },
  buttonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
});
