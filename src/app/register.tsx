import React, { useState } from "react";
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
  Image,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Link, router } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";

export default function RegisterScreen() {
  const { theme } = useAppTheme();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);

  async function handleRegister() {
    if (!fullName.trim() || !email.trim() || !password || !confirmPassword) {
      Alert.alert("Perhatian", "Semua kolom harus diisi.");
      return;
    }

    if (password.length < 6) {
      Alert.alert("Password terlalu pendek", "Gunakan minimal 6 karakter.");
      return;
    }

    if (password !== confirmPassword) {
      Alert.alert("Password tidak cocok", "Ulangi password dengan benar.");
      return;
    }

    setLoading(true);

    const { data, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: {
          full_name: fullName.trim(),
        },
      },
    });

    setLoading(false);

    if (error) {
      Alert.alert("Registrasi gagal", error.message);
      return;
    }

    if (data.session) {
      router.replace("/");
    } else {
      Alert.alert(
        "Registrasi berhasil",
        "Silakan periksa email untuk melakukan konfirmasi akun sebelum login.",
        [{ text: "Mengerti", onPress: () => router.replace("/login") }]
      );
    }
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: "#0C1A33" }]}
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
          <Image
            source={require("../../assets/images/adaptive-icon.png")}
            style={{
              width: 110,
              height: 110,
              alignSelf: "center",
              marginBottom: -15,
            }}
            resizeMode="contain"
          />

          <Text style={[styles.brand, { color: theme.text }]}>
            Bergabung dengan MotoGuard
          </Text>
          <Text style={[styles.tagline, { color: theme.textMuted }]}>
            Buat akun untuk melindungi kendaraanmu.
          </Text>

          <View
            style={[
              styles.form,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.heading, { color: theme.text }]}>
              Buat akun baru
            </Text>
            <Text style={[styles.description, { color: theme.textSecondary }]}>
              Lengkapi informasi berikut untuk mulai menggunakan MotoGuard.
            </Text>

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Nama lengkap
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
              <Ionicons
                name="person-outline"
                size={20}
                color={theme.textMuted}
              />
              <TextInput
                style={[styles.input, { color: theme.text }]}
                placeholder="Nama lengkap"
                placeholderTextColor={theme.placeholder}
                value={fullName}
                onChangeText={setFullName}
                autoCapitalize="words"
              />
            </View>

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Email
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
              <Ionicons
                name="mail-outline"
                size={20}
                color={theme.textMuted}
              />
              <TextInput
                style={[styles.input, { color: theme.text }]}
                placeholder="Alamat email"
                placeholderTextColor={theme.placeholder}
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Password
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
              <Ionicons
                name="lock-closed-outline"
                size={20}
                color={theme.textMuted}
              />
              <TextInput
                style={[styles.input, { color: theme.text }]}
                placeholder="Minimal 6 karakter"
                placeholderTextColor={theme.placeholder}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
              />
              <Pressable onPress={() => setShowPassword(!showPassword)}>
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={20}
                  color={theme.textMuted}
                />
              </Pressable>
            </View>

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              Konfirmasi password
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
              <Ionicons
                name="lock-closed-outline"
                size={20}
                color={theme.textMuted}
              />
              <TextInput
                style={[styles.input, { color: theme.text }]}
                placeholder="Ulangi password"
                placeholderTextColor={theme.placeholder}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
              />
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.registerButton,
                { backgroundColor: theme.primary },
                loading && { opacity: 0.7 },
                pressed && { opacity: 0.86 },
              ]}
              onPress={handleRegister}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Text style={styles.registerButtonText}>Buat akun</Text>
                  <Ionicons name="arrow-forward" size={19} color="#FFFFFF" />
                </>
              )}
            </Pressable>

            <View style={styles.loginRow}>
              <Text style={[styles.loginText, { color: theme.textMuted }]}>
                Sudah punya akun?{" "}
              </Text>
              <Link
                href="/login"
                style={[styles.loginLink, { color: theme.primaryText }]}
              >
                Login
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 32,
    paddingBottom: 28,
  },
  logo: {
    width: 68,
    height: 68,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  brand: {
    textAlign: "center",
    fontSize: 23,
    fontWeight: "800",
    marginTop: 15,
  },
  tagline: {
    textAlign: "center",
    fontSize: 12.5,
    marginTop: 6,
    marginBottom: 24,
  },
  form: { padding: 22, borderRadius: 23, borderWidth: 1 },
  heading: { fontSize: 21, fontWeight: "800" },
  description: {
    fontSize: 12.5,
    lineHeight: 19,
    marginTop: 6,
    marginBottom: 14,
  },
  label: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    marginTop: 13,
  },
  inputContainer: {
    height: 50,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  input: { flex: 1, fontSize: 13.5 },
  registerButton: {
    height: 52,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 24,
  },
  registerButtonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 14 },
  loginRow: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: 20,
  },
  loginText: { fontSize: 12.5 },
  loginLink: { fontSize: 12.5, fontWeight: "700" },
});
