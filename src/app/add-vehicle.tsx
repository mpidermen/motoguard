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
import { router } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";

export default function AddVehicleScreen() {
  const { theme } = useAppTheme();

  const [name, setName] = useState("");
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSave() {
    if (!name.trim() || !brand.trim() || !model.trim()) {
      Alert.alert(
        "Data belum lengkap",
        "Nama kendaraan, merek, dan model wajib diisi."
      );
      return;
    }

    setLoading(true);

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        Alert.alert("Sesi berakhir", "Silakan login kembali.");
        router.replace("/login");
        return;
      }

      const { error } = await supabase.from("vehicles").insert({
        user_id: user.id,
        name: name.trim(),
        brand: brand.trim(),
        model: model.trim(),
        plate_number: plateNumber.trim().toUpperCase() || null,
      });

      if (error) {
        Alert.alert("Gagal menyimpan", error.message);
        return;
      }

      Alert.alert("Berhasil!", "Kendaraan berhasil ditambahkan.", [
        {
          text: "OK",
          onPress: () => router.back(),
        },
      ]);
    } catch {
      Alert.alert("Kesalahan", "Terjadi kesalahan saat menyimpan kendaraan.");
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
              Tambah Kendaraan
            </Text>
            <View style={{ width: 42 }} />
          </View>

          <View
            style={[
              styles.illustration,
              { backgroundColor: theme.primarySoft },
            ]}
          >
            <Ionicons name="bicycle-outline" size={50} color={theme.primary} />
          </View>

          <Text style={[styles.title, { color: theme.text }]}>
            Daftarkan motormu
          </Text>
          <Text style={[styles.subtitle, { color: theme.textMuted }]}>
            Masukkan informasi kendaraan yang ingin kamu lindungi dengan
            MotoGuard.
          </Text>

          <View
            style={[
              styles.form,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Nama kendaraan *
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
              placeholder="Contoh: Motor Harian"
              placeholderTextColor={theme.placeholder}
              value={name}
              onChangeText={setName}
            />

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Merek *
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
              placeholder="Contoh: Honda"
              placeholderTextColor={theme.placeholder}
              value={brand}
              onChangeText={setBrand}
            />

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Model *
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
              placeholder="Contoh: Vario 150"
              placeholderTextColor={theme.placeholder}
              value={model}
              onChangeText={setModel}
            />

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Nomor polisi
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
              placeholder="Contoh: N 1234 ABC"
              placeholderTextColor={theme.placeholder}
              value={plateNumber}
              onChangeText={setPlateNumber}
              autoCapitalize="characters"
            />

            <Text style={[styles.helper, { color: theme.textMuted }]}>
              * Kolom wajib diisi. Nomor polisi boleh dikosongkan.
            </Text>

            <Pressable
              style={({ pressed }) => [
                styles.saveButton,
                { backgroundColor: theme.primary },
                loading && styles.disabledButton,
                pressed && { opacity: 0.86 },
              ]}
              onPress={handleSave}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="save-outline" size={19} color="#FFFFFF" />
                  <Text style={styles.saveButtonText}>Simpan Kendaraan</Text>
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
    width: 94,
    height: 94,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginTop: 20,
    marginBottom: 18,
  },
  title: { fontSize: 22, fontWeight: "800", textAlign: "center" },
  subtitle: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 22,
  },
  form: { borderRadius: 22, padding: 20, borderWidth: 1 },
  label: { fontSize: 12, fontWeight: "700", marginBottom: 8, marginTop: 14 },
  input: {
    height: 50,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  helper: { fontSize: 11, marginTop: 13, lineHeight: 17 },
  saveButton: {
    height: 52,
    borderRadius: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 9,
    marginTop: 22,
  },
  disabledButton: { opacity: 0.7 },
  saveButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "700" },
});
