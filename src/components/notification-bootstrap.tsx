import { useEffect, useRef } from "react";
import * as Notifications from "expo-notifications";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Href, router, useRootNavigationState } from "expo-router";
import {
  markNotificationRead,
  registerForPushNotifications,
} from "../lib/notifications";

const HANDLED_KEY = "motoguard_last_handled_notification";

type PushData = {
  notification_id?: string;
  event_id?: number | string;
};

// Dipasang sekali di root layout. Tidak menampilkan apa pun.
// 1) Meminta izin + mendaftarkan push token saat pengguna login.
// 2) Menangani ketukan notifikasi (app terbuka, di background, atau tertutup)
//    lalu membuka detail kejadian terkait.
export default function NotificationBootstrap({ signedIn }: { signedIn: boolean }) {
  const lastResponse = Notifications.useLastNotificationResponse();
  const navigationState = useRootNavigationState();
  const handlingRef = useRef<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;

    registerForPushNotifications().then((result) => {
      if (result.status !== "registered") {
        console.log("Push belum aktif:", result);
      }
    });
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn || !lastResponse || !navigationState?.key) return;
    if (lastResponse.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) {
      return;
    }

    const identifier = lastResponse.notification.request.identifier;
    if (handlingRef.current === identifier) return;
    handlingRef.current = identifier;

    (async () => {
      // Jangan buka ulang notifikasi yang sama saat aplikasi dijalankan lagi.
      const alreadyHandled = await AsyncStorage.getItem(HANDLED_KEY);
      if (alreadyHandled === identifier) return;
      await AsyncStorage.setItem(HANDLED_KEY, identifier);

      const data = (lastResponse.notification.request.content.data ?? {}) as PushData;

      if (data.notification_id) {
        markNotificationRead(String(data.notification_id));
      }

      if (data.event_id !== undefined && data.event_id !== null) {
        router.push({
          pathname: "/event-detail",
          params: { id: String(data.event_id) },
        });
      } else {
        router.push("/notifications" as Href);
      }
    })();
  }, [lastResponse, signedIn, navigationState?.key]);

  return null;
}
