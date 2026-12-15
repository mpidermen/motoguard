import React, { useCallback, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ActivityIndicator,
  Linking,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Notifications from "expo-notifications";
import { router, useFocusEffect } from "expo-router";
import { supabase } from "../lib/supabase";
import {
  NOTIFICATION_COLUMNS,
  NotificationRow,
  markAllNotificationsRead,
  markNotificationRead,
  registerForPushNotifications,
} from "../lib/notifications";
import {
  dayLabel,
  formatClock,
  getEventMeta,
  getUrgencyStyle,
} from "../lib/security-events";
import { formatSecondsAgo } from "../lib/device-status";
import { secondsSince } from "../lib/location";
import { useAppTheme } from "../contexts/theme-context";

const PAGE_SIZE = 30;
const POLL_INTERVAL_MS = 10000;

type PushState = "granted" | "denied" | "undetermined";

function mergeById(incoming: NotificationRow[], existing: NotificationRow[]) {
  const map = new Map<string, NotificationRow>();
  for (const n of existing) map.set(n.id, n);
  for (const n of incoming) map.set(n.id, n);
  return Array.from(map.values()).sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
  );
}

export default function NotificationsScreen() {
  const { theme, isDark } = useAppTheme();

  const [items, setItems] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushState, setPushState] = useState<PushState>("granted");
  const [pushNote, setPushNote] = useState<string | null>(null);
  const countRef = useRef(0);

  countRef.current = items.length;
  const unreadCount = items.filter((n) => !n.is_read).length;

  const fetchPage = useCallback(async (from: number) => {
    const { data, error: queryError } = await supabase
      .from("notifications")
      .select(NOTIFICATION_COLUMNS)
      .order("created_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    return { data: (data ?? []) as NotificationRow[], error: queryError };
  }, []);

  const loadFirst = useCallback(
    async (mode: "reset" | "merge") => {
      const { data, error: queryError } = await fetchPage(0);

      if (queryError) {
        console.log("Gagal memuat notifikasi:", queryError.message);
        if (mode === "reset" || countRef.current === 0) setError(queryError.message);
      } else {
        setError(null);
        if (mode === "reset") {
          setItems(data);
          setHasMore(data.length === PAGE_SIZE);
        } else {
          setItems((prev) => mergeById(data, prev));
        }
      }

      setLoading(false);
      setRefreshing(false);
    },
    [fetchPage]
  );

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || loading) return;

    setLoadingMore(true);
    const { data, error: queryError } = await fetchPage(countRef.current);
    setLoadingMore(false);

    if (queryError) return;
    setItems((prev) => mergeById(data, prev));
    setHasMore(data.length === PAGE_SIZE);
  }, [fetchPage, hasMore, loadingMore, loading]);

  const checkPermission = useCallback(async () => {
    try {
      const result = await Notifications.getPermissionsAsync();
      if (result.granted) setPushState("granted");
      else if (result.canAskAgain) setPushState("undetermined");
      else setPushState("denied");
    } catch {
      setPushState("granted");
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadFirst(countRef.current === 0 ? "reset" : "merge");
      checkPermission();

      const timer = setInterval(() => loadFirst("merge"), POLL_INTERVAL_MS);
      return () => clearInterval(timer);
    }, [loadFirst, checkPermission])
  );

  async function openItem(item: NotificationRow) {
    if (!item.is_read) {
      setItems((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n))
      );
      const ok = await markNotificationRead(item.id);
      if (!ok) {
        setItems((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, is_read: false } : n))
        );
      }
    }

    router.push({
      pathname: "/event-detail",
      params: { id: String(item.event_id) },
    });
  }

  async function handleMarkAll() {
    const previous = items;
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));

    const ok = await markAllNotificationsRead();
    if (!ok) setItems(previous);
  }

  async function enablePush() {
    if (pushState === "denied") {
      Linking.openSettings();
      return;
    }

    const result = await registerForPushNotifications();
    await checkPermission();

    if (result.status === "unsupported") setPushNote(result.reason);
    else if (result.status === "error") setPushNote(result.message);
    else if (result.status === "denied") setPushNote("Izin notifikasi ditolak.");
    else setPushNote(null);
  }

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  function renderItem({ item, index }: { item: NotificationRow; index: number }) {
    const meta = getEventMeta(item.event_type);
    const urgency = getUrgencyStyle(meta.urgency, isDark);

    const previous = items[index - 1];
    const showHeader =
      !previous || dayLabel(previous.created_at) !== dayLabel(item.created_at);

    return (
      <View>
        {showHeader && (
          <Text style={[styles.dayHeader, { color: theme.textMuted }]}>
            {dayLabel(item.created_at)}
          </Text>
        )}

        <Pressable
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: !item.is_read ? theme.primarySoft : theme.surface,
              borderColor: !item.is_read ? theme.primaryBorder : theme.border,
            },
            pressed && { opacity: 0.85 },
          ]}
          onPress={() => openItem(item)}
        >
          <View style={[styles.icon, { backgroundColor: urgency.bg }]}>
            <Ionicons name={meta.icon} size={21} color={urgency.color} />
          </View>

          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text
                style={[
                  styles.title,
                  { color: !item.is_read ? theme.text : theme.textSecondary },
                  !item.is_read && styles.titleUnread,
                ]}
                numberOfLines={2}
              >
                {item.title}
              </Text>
              {!item.is_read && (
                <View
                  style={[styles.unreadDot, { backgroundColor: theme.primary }]}
                />
              )}
            </View>

            <Text
              style={[styles.body, { color: theme.textSecondary }]}
              numberOfLines={3}
            >
              {item.body}
            </Text>

            <Text style={[styles.time, { color: theme.textMuted }]}>
              {formatClock(item.created_at)} •{" "}
              {formatSecondsAgo(secondsSince(item.created_at))}
            </Text>
          </View>
        </Pressable>
      </View>
    );
  }

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        <Pressable
          onPress={goBack}
          style={({ pressed }) => [
            styles.backButton,
            { backgroundColor: theme.surface, borderColor: theme.border },
            pressed && { opacity: 0.8 },
          ]}
        >
          <Ionicons name="arrow-back" size={22} color={theme.text} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: theme.text }]}>
            Notifikasi
          </Text>
          <Text style={[styles.headerSub, { color: theme.textMuted }]}>
            {unreadCount > 0 ? `${unreadCount} belum dibaca` : "Semua sudah dibaca"}
          </Text>
        </View>
        {unreadCount > 0 && (
          <Pressable hitSlop={10} onPress={handleMarkAll}>
            <Text style={[styles.markAll, { color: theme.primaryText }]}>
              Tandai semua dibaca
            </Text>
          </Pressable>
        )}
      </View>

      {pushState !== "granted" && (
        <Pressable
          style={({ pressed }) => [
            styles.permissionBanner,
            { backgroundColor: theme.warningSoft },
            pressed && { opacity: 0.86 },
          ]}
          onPress={enablePush}
        >
          <Ionicons
            name="notifications-off-outline"
            size={20}
            color={theme.warningText}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.permissionTitle, { color: theme.warningText }]}>
              Notifikasi push belum aktif
            </Text>
            <Text style={[styles.permissionText, { color: theme.warningText }]}>
              {pushNote ??
                (pushState === "denied"
                  ? "Izin ditolak. Ketuk untuk membuka pengaturan HP."
                  : "Ketuk untuk mengaktifkan agar peringatan tetap masuk saat aplikasi ditutup.")}
            </Text>
          </View>
        </Pressable>
      )}

      {loading && items.length === 0 ? (
        <ActivityIndicator
          size="large"
          color={theme.primary}
          style={{ marginTop: 50 }}
        />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          extraData={[theme]}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadFirst("reset");
          }}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          contentContainerStyle={styles.list}
          ListFooterComponent={
            loadingMore ? (
              <ActivityIndicator
                color={theme.primary}
                style={{ marginVertical: 18 }}
              />
            ) : undefined
          }
          ListEmptyComponent={
            error ? (
              <View style={styles.empty}>
                <Ionicons
                  name="cloud-offline-outline"
                  size={46}
                  color={theme.textMuted}
                />
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  Notifikasi tidak dapat dimuat
                </Text>
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  {error}
                </Text>
                <Pressable
                  style={({ pressed }) => [
                    styles.button,
                    { backgroundColor: theme.primary },
                    pressed && { opacity: 0.86 },
                  ]}
                  onPress={() => {
                    setLoading(true);
                    setError(null);
                    loadFirst("reset");
                  }}
                >
                  <Text style={styles.buttonText}>Coba lagi</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.empty}>
                <Ionicons
                  name="notifications-outline"
                  size={46}
                  color={theme.textMuted}
                />
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  Belum ada notifikasi
                </Text>
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  Peringatan keamanan dari motor kamu akan muncul di sini.
                </Text>
              </View>
            )
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 20, fontWeight: "800" },
  headerSub: { fontSize: 11, marginTop: 2 },
  markAll: { fontWeight: "700", fontSize: 12 },
  permissionBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 20,
    marginBottom: 8,
    borderRadius: 14,
    padding: 12,
  },
  permissionTitle: { fontWeight: "800", fontSize: 12 },
  permissionText: { fontSize: 11, lineHeight: 16, marginTop: 2 },
  list: { paddingHorizontal: 20, paddingBottom: 30, flexGrow: 1 },
  dayHeader: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
    marginTop: 16,
    marginBottom: 9,
    marginLeft: 3,
  },
  card: {
    flexDirection: "row",
    gap: 13,
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1.2,
  },
  icon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  title: { flex: 1, fontSize: 14, fontWeight: "600" },
  titleUnread: { fontWeight: "800" },
  unreadDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginTop: 5,
  },
  body: { fontSize: 12, lineHeight: 18, marginTop: 5 },
  time: { fontSize: 11, marginTop: 7 },
  empty: { alignItems: "center", paddingTop: 70, paddingHorizontal: 24 },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "700",
    marginTop: 14,
    textAlign: "center",
  },
  emptyText: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 20,
    marginTop: 8,
  },
  button: {
    marginTop: 20,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 13,
  },
  buttonText: { color: "#FFFFFF", fontWeight: "700" },
});
