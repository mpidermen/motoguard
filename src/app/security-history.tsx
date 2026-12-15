import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ActivityIndicator,
  Pressable,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
import { supabase } from "../lib/supabase";
import {
  describeSecurityState,
  getEventMeta,
  getUrgencyStyle,
} from "../lib/security-events";
import { useAppTheme } from "../contexts/theme-context";

type SecurityEvent = {
  id: number;
  event_type: string;
  security_state: string;
  description: string | null;
  created_at: string;
};

export default function SecurityHistoryScreen() {
  const { theme, isDark } = useAppTheme();
  const { vehicleId, vehicleName } = useLocalSearchParams<{
    vehicleId: string;
    vehicleName: string;
  }>();

  const [events, setEvents] = useState<SecurityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!vehicleId) {
      setLoading(false);
      return;
    }

    const { data, error } = await supabase
      .from("security_events")
      .select("id, event_type, security_state, description, created_at")
      .eq("vehicle_id", vehicleId)
      .order("created_at", { ascending: false });

    if (error) {
      console.log("Gagal mengambil riwayat:", error.message);
    } else {
      setEvents((data ?? []) as SecurityEvent[]);
    }

    setLoading(false);
    setRefreshing(false);
  }, [vehicleId]);

  useFocusEffect(
    useCallback(() => {
      loadHistory();
    }, [loadHistory])
  );

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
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
            Riwayat Keamanan
          </Text>
          <Text style={[styles.headerSubtitle, { color: theme.textMuted }]}>
            {vehicleName || "Kendaraan"}
          </Text>
        </View>

        <Pressable
          onPress={() => {
            setRefreshing(true);
            loadHistory();
          }}
        >
          <Ionicons name="refresh-outline" size={22} color={theme.primary} />
        </Pressable>
      </View>

      <View
        style={[
          styles.summary,
          {
            backgroundColor: theme.primarySoft,
            borderColor: theme.primaryBorder,
          },
        ]}
      >
        <Ionicons name="time-outline" size={22} color={theme.primary} />
        <View>
          <Text style={[styles.summaryTitle, { color: theme.text }]}>
            Seluruh aktivitas keamanan
          </Text>
          <Text style={[styles.summarySubtitle, { color: theme.textSecondary }]}>
            {events.length} aktivitas tercatat
          </Text>
        </View>
      </View>

      {loading ? (
        <ActivityIndicator
          size="large"
          color={theme.primary}
          style={{ marginTop: 40 }}
        />
      ) : (
        <FlatList
          data={events}
          keyExtractor={(item) => String(item.id)}
          extraData={[theme]}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadHistory();
          }}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons
                name="document-text-outline"
                size={45}
                color={theme.textMuted}
              />
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                Belum ada riwayat
              </Text>
              <Text style={[styles.emptySubtitle, { color: theme.textMuted }]}>
                Aktivitas keamanan kendaraan akan muncul di sini.
              </Text>
            </View>
          }
          renderItem={({ item }) => {
            const meta = getEventMeta(item.event_type);
            const urgency = getUrgencyStyle(meta.urgency, isDark);
            return (
              <Pressable
                style={({ pressed }) => [
                  styles.eventCard,
                  {
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                  },
                  pressed && { opacity: 0.85 },
                ]}
                onPress={() =>
                  router.push({
                    pathname: "/event-detail",
                    params: { id: String(item.id) },
                  })
                }
              >
                <View style={[styles.eventIcon, { backgroundColor: urgency.bg }]}>
                  <Ionicons name={meta.icon} size={21} color={urgency.color} />
                </View>

                <View style={{ flex: 1 }}>
                  <Text style={[styles.eventTitle, { color: theme.text }]}>
                    {meta.label}
                  </Text>

                  <Text style={[styles.eventState, { color: theme.primaryText }]}>
                    Status: {describeSecurityState(item.security_state)}
                  </Text>

                  <Text
                    style={[
                      styles.eventDescription,
                      { color: theme.textSecondary },
                    ]}
                  >
                    {item.description || meta.fallbackDescription}
                  </Text>

                  <Text style={[styles.eventDate, { color: theme.textMuted }]}>
                    {new Date(item.created_at).toLocaleString("id-ID")}
                  </Text>
                </View>
              </Pressable>
            );
          }}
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
    padding: 20,
    gap: 13,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 19, fontWeight: "800" },
  headerSubtitle: { fontSize: 12, marginTop: 3 },
  summary: {
    marginHorizontal: 20,
    padding: 15,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  summaryTitle: { fontWeight: "700", fontSize: 13 },
  summarySubtitle: { fontSize: 11, marginTop: 3 },
  list: { padding: 20, paddingBottom: 35, flexGrow: 1 },
  eventCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 15,
    marginBottom: 11,
    flexDirection: "row",
    gap: 13,
  },
  eventIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  eventTitle: { fontSize: 13.5, fontWeight: "800" },
  eventState: { fontSize: 11, fontWeight: "700", marginTop: 4 },
  eventDescription: { fontSize: 12, marginTop: 5, lineHeight: 18 },
  eventDate: { fontSize: 10.5, marginTop: 8 },
  empty: {
    alignItems: "center",
    marginTop: 75,
    paddingHorizontal: 25,
  },
  emptyTitle: { fontWeight: "700", fontSize: 16, marginTop: 13 },
  emptySubtitle: {
    textAlign: "center",
    fontSize: 12,
    marginTop: 6,
    lineHeight: 19,
  },
});
