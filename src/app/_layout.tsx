import React, { useEffect, useState } from "react";
import { Stack, useRouter, useSegments } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
import NotificationBootstrap from "../components/notification-bootstrap";
import { ThemeProvider, useAppTheme } from "../contexts/theme-context";

function RootNavigator() {
  const { theme } = useAppTheme();
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        console.error("Gagal mengambil sesi:", error.message);
      }

      setSession(data.session);
      setLoading(false);
      // DEBUG: Ambil access token untuk pengujian Postman
      console.log("ACCESS TOKEN:", data.session?.access_token);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (loading) return;

    const currentPage = segments[0];
    const isAuthPage =
      currentPage === "login" || currentPage === "register";

    if (!session && !isAuthPage) {
      router.replace("/login");
    } else if (session && isAuthPage) {
      router.replace("/");
    }
  }, [session, loading, segments, router]);

  if (loading) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: theme.background,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <ActivityIndicator size="large" color={theme.primary} />
      </View>
    );
  }

  return (
    <>
      <NotificationBootstrap signedIn={!!session} />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Screen name="login" />
        <Stack.Screen name="register" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="add-vehicle" />
        <Stack.Screen name="pair-device" />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="event-detail" />
        <Stack.Screen name="security-history" />
        <Stack.Screen name="trash" />
        <Stack.Screen name="manage-vehicles" />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootNavigator />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
