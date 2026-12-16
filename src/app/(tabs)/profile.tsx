import React, { useCallback, useState } from "react";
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
import { Href, router, useFocusEffect } from "expo-router";
import { User } from "@supabase/supabase-js";
import { supabase } from "../../lib/supabase";
import { unregisterPushToken } from "../../lib/notifications";
import { getSelectedVehicleId } from "../../lib/selected-vehicle";
import { useAppTheme } from "../../contexts/theme-context";
import type { ThemePreference } from "../../constants/motoguard-theme";

type VehicleLite = {
  id: string;
  name: string;
  plate_number: string | null;
};

const THEME_OPTIONS: {
  value: ThemePreference;
  label: string;
  subtitle: string;
  icon: "sunny-outline" | "moon-outline" | "phone-portrait-outline";
}[] = [
  {
    value: "light",
    label: "Light Mode",
    subtitle: "Tampilan terang & bersih",
    icon: "sunny-outline",
  },
  {
    value: "dark",
    label: "Dark Mode",
    subtitle: "Tampilan gelap nyaman di mata",
    icon: "moon-outline",
  },
  {
    value: "system",
    label: "System Default",
    subtitle: "Ikuti tema perangkat Android",
    icon: "phone-portrait-outline",
  },
];

function formatDate(value?: string | null) {
  if (!value) return "-";
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ProfileScreen() {
  const { theme, preference, setPreference } = useAppTheme();

  const [user, setUser] = useState<User | null>(null);
  const [vehicleCount, setVehicleCount] = useState<number | null>(null);
  const [activeVehicle, setActiveVehicle] = useState<VehicleLite | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Edit nama
  const [editingName, setEditingName] = useState(false);
  const [fullName, setFullName] = useState("");
  const [savingName, setSavingName] = useState(false);

  // Ubah password
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  const [loggingOut, setLoggingOut] = useState(false);

  const loadProfile = useCallback(async () => {
    setLoadError(null);

    // getUser() memvalidasi token ke server Supabase, bukan hanya membaca cache.
    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user) {
      setLoadError(error?.message ?? "Data akun tidak dapat dimuat.");
      setLoading(false);
      return;
    }

    setUser(data.user);
    setFullName((data.user.user_metadata?.full_name as string) ?? "");

    const { data: vehiclesData, count } = await supabase
      .from("vehicles")
      .select("id, name, plate_number", { count: "exact" })
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    const list = (vehiclesData ?? []) as VehicleLite[];
    const wantedId = getSelectedVehicleId();
    const current = list.find((v) => v.id === wantedId) ?? list[0] ?? null;

    setVehicleCount(count ?? list.length);
    setActiveVehicle(current);
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadProfile();
    }, [loadProfile])
  );

  const displayName =
    (user?.user_metadata?.full_name as string | undefined)?.trim() ||
    user?.email?.split("@")[0] ||
    "Pengguna";

  async function handleSaveName() {
    const trimmed = fullName.trim();

    if (trimmed.length < 2) {
      Alert.alert("Nama tidak valid", "Nama minimal 2 karakter.");
      return;
    }

    setSavingName(true);
    const { data, error } = await supabase.auth.updateUser({
      data: { full_name: trimmed },
    });
    setSavingName(false);

    if (error) {
      Alert.alert("Gagal menyimpan", error.message);
      return;
    }

    if (data.user) setUser(data.user);
    setEditingName(false);
    Alert.alert("Berhasil", "Nama berhasil diperbarui.");
  }

  function resetPasswordForm() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowPasswords(false);
    setShowPasswordForm(false);
  }

  async function handleChangePassword() {
    if (!user?.email) return;

    if (!currentPassword || !newPassword || !confirmPassword) {
      Alert.alert("Data belum lengkap", "Semua kolom password harus diisi.");
      return;
    }

    if (newPassword.length < 6) {
      Alert.alert("Password terlalu pendek", "Password baru minimal 6 karakter.");
      return;
    }

    if (newPassword !== confirmPassword) {
      Alert.alert("Tidak cocok", "Konfirmasi password baru tidak sama.");
      return;
    }

    if (newPassword === currentPassword) {
      Alert.alert(
        "Password sama",
        "Password baru harus berbeda dari password lama."
      );
      return;
    }

    setSavingPassword(true);

    // Verifikasi password lama agar orang lain yang memegang HP tidak bisa
    // langsung mengganti password.
    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email: user.email,
      password: currentPassword,
    });

    if (verifyError) {
      setSavingPassword(false);
      Alert.alert("Password lama salah", "Periksa kembali password lama kamu.");
      return;
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setSavingPassword(false);

    if (error) {
      Alert.alert("Gagal mengubah password", error.message);
      return;
    }

    resetPasswordForm();
    Alert.alert("Berhasil", "Password berhasil diubah.");
  }

  function confirmLogout() {
    Alert.alert(
      "Keluar dari akun?",
      "Kamu perlu login kembali untuk mengakses MotoGuard.",
      [
        { text: "Batal", style: "cancel" },
        { text: "Keluar", style: "destructive", onPress: handleLogout },
      ]
    );
  }

  async function handleLogout() {
    setLoggingOut(true);

    // Lepas push token HP ini dari akun SEBELUM signOut (butuh sesi aktif).
    await Promise.race([
      unregisterPushToken(),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ]);

    const { error } = await supabase.auth.signOut();

    if (error) {
      setLoggingOut(false);
      Alert.alert(
        "Gagal keluar",
        `${error.message}\n\nCoba lagi. Sesi belum berakhir.`
      );
      return;
    }

    router.replace("/login");
  }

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
      </SafeAreaView>
    );
  }

  if (loadError || !user) {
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
        <Text style={[styles.errorTitle, { color: theme.text }]}>
          Profil tidak dapat dimuat
        </Text>
        <Text style={[styles.errorText, { color: theme.textMuted }]}>
          {loadError ?? "Periksa koneksi internet kamu."}
        </Text>
        <Pressable
          style={[styles.retryButton, { backgroundColor: theme.primary }]}
          onPress={() => {
            setLoading(true);
            loadProfile();
          }}
        >
          <Text style={styles.retryText}>Coba lagi</Text>
        </Pressable>
        <Pressable style={{ marginTop: 18 }} onPress={confirmLogout}>
          <Text style={[styles.dangerLink, { color: theme.danger }]}>
            Keluar dari akun
          </Text>
        </Pressable>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={["top"]}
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
          <Text style={[styles.pageTitle, { color: theme.text }]}>Profil</Text>

          {/* KARTU IDENTITAS */}
          <View
            style={[
              styles.profileCard,
              { backgroundColor: theme.heroBg, borderColor: theme.heroBorder },
            ]}
          >
            <View style={[styles.avatar, { backgroundColor: theme.primary }]}>
              <Text style={styles.avatarText}>
                {displayName.charAt(0).toUpperCase()}
              </Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name} numberOfLines={1}>
                {displayName}
              </Text>
              <Text
                style={[styles.email, { color: theme.heroTextMuted }]}
                numberOfLines={1}
              >
                {user.email}
              </Text>
              <View
                style={[
                  styles.vehicleCountBadge,
                  { backgroundColor: theme.heroSurface },
                ]}
              >
                <Ionicons name="bicycle-outline" size={13} color="#FFFFFF" />
                <Text style={styles.vehicleCountText}>
                  {vehicleCount === null
                    ? "-"
                    : `${vehicleCount} kendaraan terdaftar`}
                </Text>
              </View>
            </View>
          </View>

          {/* PENGATURAN APLIKASI (DARK MODE) */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            PENGATURAN APLIKASI
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <View style={styles.themeHeaderRow}>
              <View
                style={[
                  styles.menuIcon,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <Ionicons
                  name="contrast-outline"
                  size={20}
                  color={theme.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: theme.text }]}>
                  Tema Aplikasi
                </Text>
                <Text style={[styles.menuSub, { color: theme.textMuted }]}>
                  Pilih mode tampilan aplikasi MotoGuard
                </Text>
              </View>
            </View>

            <View style={styles.themeOptionsList}>
              {THEME_OPTIONS.map((option) => {
                const selected = preference === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => setPreference(option.value)}
                    style={({ pressed }) => [
                      styles.themeOptionRow,
                      {
                        backgroundColor: selected
                          ? theme.primarySoft
                          : theme.surfaceAlt,
                        borderColor: selected ? theme.primary : theme.border,
                      },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <Ionicons
                      name={option.icon}
                      size={19}
                      color={selected ? theme.primary : theme.textSecondary}
                    />
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.themeOptionLabel,
                          {
                            color: selected ? theme.primaryText : theme.text,
                          },
                        ]}
                      >
                        {option.label}
                      </Text>
                      <Text
                        style={[
                          styles.themeOptionSub,
                          { color: theme.textMuted },
                        ]}
                      >
                        {option.subtitle}
                      </Text>
                    </View>
                    <Ionicons
                      name={
                        selected ? "radio-button-on" : "radio-button-off"
                      }
                      size={20}
                      color={selected ? theme.primary : theme.textMuted}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* PENGATURAN KENDARAAN & PERANGKAT */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            KENDARAAN & PERANGKAT
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Pressable
              style={({ pressed }) => [
                styles.menuRow,
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => router.push("/add-vehicle")}
            >
              <View
                style={[
                  styles.menuIcon,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <Ionicons
                  name="add-circle-outline"
                  size={20}
                  color={theme.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: theme.text }]}>
                  Tambah kendaraan baru
                </Text>
                <Text style={[styles.menuSub, { color: theme.textMuted }]}>
                  Daftarkan motor ke akun MotoGuard
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textMuted}
              />
            </Pressable>

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <Pressable
              style={({ pressed }) => [
                styles.menuRow,
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => {
                if (!activeVehicle) {
                  Alert.alert(
                    "Belum ada kendaraan",
                    "Tambahkan kendaraan terlebih dahulu sebelum menghubungkan perangkat ESP32."
                  );
                  return;
                }
                router.push({
                  pathname: "/pair-device",
                  params: {
                    vehicleId: activeVehicle.id,
                    vehicleName: activeVehicle.name,
                  },
                });
              }}
            >
              <View
                style={[
                  styles.menuIcon,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <Ionicons
                  name="hardware-chip-outline"
                  size={20}
                  color={theme.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: theme.text }]}>
                  Pengaturan perangkat ESP32
                </Text>
                <Text style={[styles.menuSub, { color: theme.textMuted }]}>
                  {activeVehicle
                    ? `Pairing untuk ${activeVehicle.name}`
                    : "Tambahkan kendaraan terlebih dahulu"}
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textMuted}
              />
            </Pressable>

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <Pressable
              style={({ pressed }) => [
                styles.menuRow,
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => router.push("/notifications" as Href)}
            >
              <View
                style={[
                  styles.menuIcon,
                  { backgroundColor: theme.primarySoft },
                ]}
              >
                <Ionicons
                  name="notifications-outline"
                  size={20}
                  color={theme.primary}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: theme.text }]}>
                  Notifikasi & peringatan
                </Text>
                <Text style={[styles.menuSub, { color: theme.textMuted }]}>
                  Lihat daftar peringatan keamanan
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textMuted}
              />
            </Pressable>  

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <Pressable
              style={({ pressed }) => [
                styles.menuRow,
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => router.push("/manage-vehicles" as Href)}
            >
              <View
                style={[
                  styles.menuIcon,
                  { backgroundColor: theme.dangerSoft },
                ]}
              >
                <Ionicons
                  name="settings-outline"
                  size={20}
                  color={theme.danger}
                />
              </View>

              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: theme.text }]}>
                  Kelola kendaraan
                </Text>
                <Text style={[styles.menuSub, { color: theme.textMuted }]}>
                  Arsipkan kendaraan yang tidak digunakan
                </Text>
              </View>

              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textMuted}
              />
            </Pressable>

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <Pressable
              style={({ pressed }) => [
                styles.menuRow,
                pressed && { opacity: 0.8 },
              ]}
              onPress={() => router.push("/trash" as Href)}
            >
              <View
                style={[
                  styles.menuIcon,
                  { backgroundColor: theme.dangerSoft },
                ]}
              >
                <Ionicons
                  name="trash-outline"
                  size={20}
                  color={theme.danger}
                />
              </View>

              <View style={{ flex: 1 }}>
                <Text style={[styles.menuText, { color: theme.text }]}>
                  Sampah Kendaraan
                </Text>
                <Text style={[styles.menuSub, { color: theme.textMuted }]}>
                  Pulihkan kendaraan yang sudah dihapus
                </Text>
              </View>

              <Ionicons
                name="chevron-forward"
                size={18}
                color={theme.textMuted}
              />
            </Pressable>
          </View>
          

          {/* INFORMASI AKUN */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            INFORMASI AKUN
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            {editingName ? (
              <View>
                <Text
                  style={[styles.fieldLabel, { color: theme.textSecondary }]}
                >
                  Nama lengkap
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
                  value={fullName}
                  onChangeText={setFullName}
                  placeholder="Masukkan nama lengkap"
                  placeholderTextColor={theme.placeholder}
                  autoCapitalize="words"
                />
                <View style={styles.rowButtons}>
                  <Pressable
                    style={[
                      styles.secondaryButton,
                      {
                        flex: 1,
                        backgroundColor: theme.surfaceAlt,
                        borderColor: theme.border,
                      },
                    ]}
                    onPress={() => {
                      setFullName(
                        (user.user_metadata?.full_name as string) ?? ""
                      );
                      setEditingName(false);
                    }}
                    disabled={savingName}
                  >
                    <Text
                      style={[
                        styles.secondaryButtonText,
                        { color: theme.text },
                      ]}
                    >
                      Batal
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.primaryButton,
                      { flex: 1, backgroundColor: theme.primary },
                    ]}
                    onPress={handleSaveName}
                    disabled={savingName}
                  >
                    {savingName ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryButtonText}>Simpan</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.infoRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
                    Nama lengkap
                  </Text>
                  <Text style={[styles.infoValue, { color: theme.text }]}>
                    {(user.user_metadata?.full_name as string) || "Belum diisi"}
                  </Text>
                </View>
                <Pressable
                  onPress={() => setEditingName(true)}
                  hitSlop={10}
                  style={[
                    styles.editChip,
                    { backgroundColor: theme.primarySoft },
                  ]}
                >
                  <Ionicons
                    name="create-outline"
                    size={15}
                    color={theme.primary}
                  />
                  <Text
                    style={[styles.editChipText, { color: theme.primaryText }]}
                  >
                    Ubah
                  </Text>
                </Pressable>
              </View>
            )}

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <View style={styles.infoRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
                  Email
                </Text>
                <Text style={[styles.infoValue, { color: theme.text }]}>
                  {user.email}
                </Text>
              </View>
            </View>

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <View style={styles.infoRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
                  Akun dibuat
                </Text>
                <Text style={[styles.infoValue, { color: theme.text }]}>
                  {formatDate(user.created_at)}
                </Text>
              </View>
            </View>

            <View
              style={[styles.divider, { backgroundColor: theme.borderSubtle }]}
            />

            <View style={styles.infoRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: theme.textMuted }]}>
                  Login terakhir
                </Text>
                <Text style={[styles.infoValue, { color: theme.text }]}>
                  {formatDate(user.last_sign_in_at)}
                </Text>
              </View>
            </View>
          </View>

          {/* KEAMANAN AKUN */}
          <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
            KEAMANAN AKUN
          </Text>
          <View
            style={[
              styles.card,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            {!showPasswordForm ? (
              <Pressable
                style={({ pressed }) => [
                  styles.menuRow,
                  pressed && { opacity: 0.8 },
                ]}
                onPress={() => setShowPasswordForm(true)}
              >
                <View
                  style={[
                    styles.menuIcon,
                    { backgroundColor: theme.primarySoft },
                  ]}
                >
                  <Ionicons
                    name="key-outline"
                    size={20}
                    color={theme.primary}
                  />
                </View>
                <Text style={[styles.menuText, { color: theme.text, flex: 1 }]}>
                  Ubah password
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={theme.textMuted}
                />
              </Pressable>
            ) : (
              <View>
                <Text
                  style={[styles.fieldLabel, { color: theme.textSecondary }]}
                >
                  Password lama
                </Text>
                <View
                  style={[
                    styles.inputContainer,
                    {
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                    },
                  ]}
                >
                  <TextInput
                    style={[styles.inputInner, { color: theme.text }]}
                    value={currentPassword}
                    onChangeText={setCurrentPassword}
                    secureTextEntry={!showPasswords}
                    autoCapitalize="none"
                    placeholder="Masukkan password lama"
                    placeholderTextColor={theme.placeholder}
                  />
                  <Pressable onPress={() => setShowPasswords(!showPasswords)}>
                    <Ionicons
                      name={showPasswords ? "eye-off-outline" : "eye-outline"}
                      size={20}
                      color={theme.textMuted}
                    />
                  </Pressable>
                </View>

                <Text
                  style={[styles.fieldLabel, { color: theme.textSecondary }]}
                >
                  Password baru
                </Text>
                <View
                  style={[
                    styles.inputContainer,
                    {
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                    },
                  ]}
                >
                  <TextInput
                    style={[styles.inputInner, { color: theme.text }]}
                    value={newPassword}
                    onChangeText={setNewPassword}
                    secureTextEntry={!showPasswords}
                    autoCapitalize="none"
                    placeholder="Minimal 6 karakter"
                    placeholderTextColor={theme.placeholder}
                  />
                </View>

                <Text
                  style={[styles.fieldLabel, { color: theme.textSecondary }]}
                >
                  Konfirmasi password baru
                </Text>
                <View
                  style={[
                    styles.inputContainer,
                    {
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                    },
                  ]}
                >
                  <TextInput
                    style={[styles.inputInner, { color: theme.text }]}
                    value={confirmPassword}
                    onChangeText={setConfirmPassword}
                    secureTextEntry={!showPasswords}
                    autoCapitalize="none"
                    placeholder="Ulangi password baru"
                    placeholderTextColor={theme.placeholder}
                  />
                </View>

                <View style={styles.rowButtons}>
                  <Pressable
                    style={[
                      styles.secondaryButton,
                      {
                        flex: 1,
                        backgroundColor: theme.surfaceAlt,
                        borderColor: theme.border,
                      },
                    ]}
                    onPress={resetPasswordForm}
                    disabled={savingPassword}
                  >
                    <Text
                      style={[
                        styles.secondaryButtonText,
                        { color: theme.text },
                      ]}
                    >
                      Batal
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.primaryButton,
                      { flex: 1, backgroundColor: theme.primary },
                    ]}
                    onPress={handleChangePassword}
                    disabled={savingPassword}
                  >
                    {savingPassword ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.primaryButtonText}>Simpan</Text>
                    )}
                  </Pressable>
                </View>
              </View>
            )}
          </View>

          {/* LOGOUT */}
          <Pressable
            style={({ pressed }) => [
              styles.logoutButton,
              {
                backgroundColor: theme.dangerSoft,
                borderColor: theme.danger,
              },
              loggingOut && { opacity: 0.6 },
              pressed && { opacity: 0.85 },
            ]}
            onPress={confirmLogout}
            disabled={loggingOut}
          >
            {loggingOut ? (
              <ActivityIndicator color={theme.danger} />
            ) : (
              <>
                <Ionicons
                  name="log-out-outline"
                  size={20}
                  color={theme.danger}
                />
                <Text style={[styles.logoutText, { color: theme.danger }]}>
                  Keluar dari akun
                </Text>
              </>
            )}
          </Pressable>

          <Text style={[styles.footer, { color: theme.textMuted }]}>
            MotoGuard • Smart Motorcycle Security
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { justifyContent: "center", alignItems: "center", padding: 30 },
  content: { padding: 20, paddingBottom: 40 },
  pageTitle: {
    fontSize: 26,
    fontWeight: "800",
    letterSpacing: -0.4,
    marginTop: 4,
    marginBottom: 16,
  },
  profileCard: {
    borderRadius: 22,
    padding: 18,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 15,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarText: { color: "#FFFFFF", fontSize: 26, fontWeight: "800" },
  name: { color: "#FFFFFF", fontSize: 18, fontWeight: "800" },
  email: { fontSize: 12.5, marginTop: 3 },
  vehicleCountBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    alignSelf: "flex-start",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    marginTop: 8,
  },
  vehicleCountText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.9,
    marginTop: 22,
    marginBottom: 9,
    marginLeft: 4,
  },
  card: {
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
  },
  themeHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 12,
  },
  themeOptionsList: { gap: 8 },
  themeOptionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 13,
    borderWidth: 1.2,
  },
  themeOptionLabel: { fontSize: 13.5, fontWeight: "700" },
  themeOptionSub: { fontSize: 11, marginTop: 2 },
  infoRow: { flexDirection: "row", alignItems: "center" },
  infoLabel: { fontSize: 11, fontWeight: "600" },
  infoValue: { fontSize: 14, fontWeight: "700", marginTop: 4 },
  divider: { height: 1, marginVertical: 13 },
  editChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
  },
  editChipText: { fontSize: 12, fontWeight: "700" },
  fieldLabel: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    marginTop: 12,
  },
  input: {
    height: 48,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    fontSize: 14,
  },
  inputContainer: {
    height: 48,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  inputInner: { flex: 1, fontSize: 14 },
  rowButtons: { flexDirection: "row", gap: 10, marginTop: 18 },
  primaryButton: {
    height: 46,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  secondaryButton: {
    height: 46,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: { fontWeight: "700", fontSize: 14 },
  menuRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  menuIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  menuText: { fontWeight: "700", fontSize: 14 },
  menuSub: { fontSize: 11, marginTop: 2 },
  logoutButton: {
    marginTop: 24,
    height: 52,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 9,
  },
  logoutText: { fontWeight: "800", fontSize: 14 },
  footer: { textAlign: "center", fontSize: 10.5, marginTop: 26 },
  errorTitle: { fontSize: 18, fontWeight: "700", marginTop: 14 },
  errorText: { fontSize: 13, textAlign: "center", marginTop: 7 },
  retryButton: {
    marginTop: 20,
    paddingHorizontal: 26,
    paddingVertical: 13,
    borderRadius: 13,
  },
  retryText: { color: "#FFFFFF", fontWeight: "700" },
  dangerLink: { fontWeight: "700", fontSize: 13 },
});
