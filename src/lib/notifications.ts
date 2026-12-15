import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import Constants, { ExecutionEnvironment } from "expo-constants";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import { supabase } from "./supabase";

export const ANDROID_CHANNEL_ID = "security-alerts";
const TOKEN_STORAGE_KEY = "motoguard_push_token";

// Saat aplikasi sedang dibuka, notifikasi tetap tampil sebagai banner.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

// ---------- tipe data tabel public.notifications ----------
export type NotificationRow = {
  id: string;
  vehicle_id: string;
  event_id: number;
  event_type: string;
  title: string;
  body: string;
  is_read: boolean;
  created_at: string;
};

export const NOTIFICATION_COLUMNS =
  "id, vehicle_id, event_id, event_type, title, body, is_read, created_at";

// ---------- pendaftaran push token ----------
export type PushRegistrationResult =
  | { status: "registered"; token: string }
  | { status: "denied" }
  | { status: "unsupported"; reason: string }
  | { status: "error"; message: string };

async function ensureAndroidChannel() {
  if (Platform.OS !== "android") return;

  // Channel harus dibuat SEBELUM meminta izin (Android 13+).
  await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
    name: "Peringatan keamanan",
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 300, 200, 300],
    lightColor: "#3978E8",
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

export async function registerForPushNotifications(): Promise<PushRegistrationResult> {
  try {
    if (Platform.OS === "web") {
      return { status: "unsupported", reason: "Push tidak tersedia di web." };
    }

    // Expo Go (Android, SDK 53+) tidak mendukung push jarak jauh.
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
      return {
        status: "unsupported",
        reason:
          "Expo Go tidak mendukung push notification. Gunakan development build atau APK.",
      };
    }

    if (!Device.isDevice) {
      return {
        status: "unsupported",
        reason: "Push notification membutuhkan perangkat fisik.",
      };
    }

    await ensureAndroidChannel();

    const current = await Notifications.getPermissionsAsync();
    let granted = current.granted;

    if (!granted && current.canAskAgain) {
      const requested = await Notifications.requestPermissionsAsync();
      granted = requested.granted;
    }

    if (!granted) return { status: "denied" };

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      Constants.easConfig?.projectId;

    if (!projectId) {
      return {
        status: "error",
        message:
          "EAS projectId belum dikonfigurasi. Jalankan `eas init` lalu build ulang.",
      };
    }

    const { data: token } = await Notifications.getExpoPushTokenAsync({
      projectId,
    });

    const { error } = await supabase.rpc("register_push_token", {
      p_token: token,
      p_platform: Platform.OS,
      p_device_name: Device.deviceName ?? Device.modelName ?? null,
    });

    if (error) return { status: "error", message: error.message };

    await AsyncStorage.setItem(TOKEN_STORAGE_KEY, token);
    return { status: "registered", token };
  } catch (error) {
    return {
      status: "error",
      message: error instanceof Error ? error.message : "Gagal mendaftarkan push token.",
    };
  }
}

// Dipanggil SEBELUM signOut agar HP ini berhenti menerima notifikasi akun tersebut.
export async function unregisterPushToken(): Promise<void> {
  try {
    const token = await AsyncStorage.getItem(TOKEN_STORAGE_KEY);
    if (!token) return;

    const { error } = await supabase.rpc("unregister_push_token", {
      p_token: token,
    });

    if (error) {
      console.log("Gagal melepas push token:", error.message);
      return;
    }

    await AsyncStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch (error) {
    console.log("Gagal melepas push token:", error);
  }
}

// ---------- status dibaca ----------
export async function fetchUnreadCount(): Promise<number | null> {
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("is_read", false);

  if (error) {
    console.log("Gagal menghitung notifikasi:", error.message);
    return null;
  }
  return count ?? 0;
}

export async function markNotificationRead(id: string): Promise<boolean> {
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("id", id);

  return !error;
}

export async function markAllNotificationsRead(): Promise<boolean> {
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true })
    .eq("is_read", false);

  return !error;
}
