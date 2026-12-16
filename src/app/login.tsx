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
  Image,
  Alert,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Link, router } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";

export default function LoginScreen() {
  const { theme } = useAppTheme();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function handleLogin() {
    if (!email.trim() || !password) {
      Alert.alert("Perhatian", "Email dan password harus diisi.");
      return;
    }

    setLoading(true);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    setLoading(false);

    if (error) {
      Alert.alert("Login gagal", error.message);
      return;
    }

    router.replace("/");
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

          <Text style={[styles.brand, { color: theme.text }]}>MotoGuard</Text>
          <Text style={[styles.tagline, { color: theme.textMuted }]}>
            Keamanan motor dalam genggaman.
          </Text>

          <View
            style={[
              styles.form,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.heading, { color: theme.text }]}>
              Selamat datang!
            </Text>
            <Text style={[styles.description, { color: theme.textSecondary }]}>
              Login untuk melanjutkan ke akun MotoGuard kamu.
            </Text>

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
                placeholder="Masukkan email"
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
                placeholder="Masukkan password"
                placeholderTextColor={theme.placeholder}
                value={password}
                onChangeText={setPassword}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
              />
              <Pressable onPress={() => setShowPassword(!showPassword)}>
                <Ionicons
                  name={showPassword ? "eye-off-outline" : "eye-outline"}
                  size={21}
                  color={theme.textMuted}
                />
              </Pressable>
            </View>

            <Pressable
              style={({ pressed }) => [
                styles.loginButton,
                { backgroundColor: theme.primary },
                loading && { opacity: 0.7 },
                pressed && { opacity: 0.86 },
              ]}
              onPress={handleLogin}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Text style={styles.loginButtonText}>Masuk</Text>
                  <Ionicons name="arrow-forward" size={19} color="#FFFFFF" />
                </>
              )}
            </Pressable>

            <View style={styles.registerRow}>
              <Text style={[styles.registerText, { color: theme.textMuted }]}>
                Belum punya akun?{" "}
              </Text>
              <Link
                href="/register"
                style={[styles.registerLink, { color: theme.primaryText }]}
              >
                Daftar sekarang
              </Link>
            </View>
          </View>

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
  content: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 42,
    paddingBottom: 28,
  },
  logo: {
    width: 74,
    height: 74,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  brand: {
    textAlign: "center",
    fontSize: 28,
    fontWeight: "800",
    marginTop: 15,
    letterSpacing: -0.4,
  },
  tagline: {
    textAlign: "center",
    fontSize: 13,
    marginTop: 5,
    marginBottom: 32,
  },
  form: {
    padding: 22,
    borderRadius: 23,
    borderWidth: 1,
  },
  heading: { fontSize: 22, fontWeight: "800" },
  description: {
    fontSize: 13,
    lineHeight: 20,
    marginTop: 6,
    marginBottom: 20,
  },
  label: {
    fontSize: 12,
    fontWeight: "700",
    marginBottom: 8,
    marginTop: 14,
  },
  inputContainer: {
    height: 52,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  input: { flex: 1, fontSize: 14 },
  loginButton: {
    height: 52,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    marginTop: 26,
  },
  loginButtonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 15 },
  registerRow: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: 20,
    flexWrap: "wrap",
  },
  registerText: { fontSize: 12.5 },
  registerLink: { fontSize: 12.5, fontWeight: "700" },
  footer: {
    textAlign: "center",
    fontSize: 10.5,
    marginTop: 32,
  },
});
