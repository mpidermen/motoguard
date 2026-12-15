import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  ActivityIndicator,
  Linking,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { supabase } from "../lib/supabase";
import { setSelectedVehicleId } from "../lib/selected-vehicle";
import { formatSecondsAgo } from "../lib/device-status";
import { secondsSince } from "../lib/location";
import {
  EVENT_COLUMNS,
  SecurityEventRow,
  describeSecurityState,
  getEventMeta,
  getUrgencyStyle,
  openStreetMapUrl,
} from "../lib/security-events";
import { useAppTheme } from "../contexts/theme-context";
import type { AppTheme } from "../constants/motoguard-theme";

// Halaman detail satu kejadian keamanan. Juga dipakai sebagai tujuan
// ketika notifikasi ditekan: /event-detail?id=<id kejadian>.
export default function EventDetailScreen() {
  const { theme, isDark } = useAppTheme();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [event, setEvent] = useState<SecurityEventRow | null>(null);
  const [vehicleName, setVehicleName] = useState<string>("Kendaraan");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const eventId = Number(id);

    if (!id || !Number.isInteger(eventId)) {
      setError("Kejadian tidak valid.");
      setLoading(false);
      return;
    }

    setError(null);

    const { data, error: queryError } = await supabase
      .from("security_events")
      .select(EVENT_COLUMNS)
      .eq("id", eventId)
      .maybeSingle();

    if (queryError) {
      setError(queryError.message);
      setLoading(false);
      return;
    }

    if (!data) {
      setEvent(null);
      setLoading(false);
      return;
    }

    const row = data as SecurityEventRow;
    setEvent(row);

    const { data: vehicle } = await supabase
      .from("vehicles")
      .select("name")
      .eq("id", row.vehicle_id)
      .maybeSingle();

    if (vehicle?.name) setVehicleName(vehicle.name as string);
    setLoading(false);
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  async function openInOsm(lat: number, lng: number) {
    try {
      await Linking.openURL(openStreetMapUrl(lat, lng));
    } catch {
      Alert.alert(
        "Gagal membuka peta",
        "Tidak ada aplikasi untuk membuka tautan."
      );
    }
  }

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace("/history");
  }

  const header = (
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
      <Text style={[styles.headerTitle, { color: theme.text }]}>
        Detail Kejadian
      </Text>
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: theme.background }]}
      >
        {header}
        <ActivityIndicator
          size="large"
          color={theme.primary}
          style={{ marginTop: 60 }}
        />
      </SafeAreaView>
    );
  }

  if (error || !event) {
    return (
      <SafeAreaView
        style={[styles.container, { backgroundColor: theme.background }]}
      >
        {header}
        <View style={styles.centerBox}>
          <Ionicons
            name={error ? "cloud-offline-outline" : "document-text-outline"}
            size={48}
            color={theme.textMuted}
          />
          <Text style={[styles.stateTitle, { color: theme.text }]}>
            {error ? "Kejadian tidak dapat dimuat" : "Kejadian tidak ditemukan"}
          </Text>
          <Text style={[styles.stateText, { color: theme.textMuted }]}>
            {error ??
              "Kejadian ini mungkin sudah dihapus atau bukan milik akunmu."}
          </Text>
          {error && (
            <Pressable
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: theme.primary },
                pressed && { opacity: 0.86 },
              ]}
              onPress={() => {
                setLoading(true);
                load();
              }}
            >
              <Text style={styles.buttonText}>Coba lagi</Text>
            </Pressable>
          )}
        </View>
      </SafeAreaView>
    );
  }

  const meta = getEventMeta(event.event_type);
  const urgency = getUrgencyStyle(meta.urgency, isDark);
  const hasCoordinates = event.latitude !== null && event.longitude !== null;

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      {header}

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.hero}>
          <View style={[styles.heroIcon, { backgroundColor: urgency.bg }]}>
            <Ionicons name={meta.icon} size={32} color={urgency.color} />
          </View>
          <Text style={[styles.heroTitle, { color: theme.text }]}>
            {meta.label}
          </Text>
          <View style={[styles.badge, { backgroundColor: urgency.bg }]}>
            <Text style={[styles.badgeText, { color: urgency.color }]}>
              {urgency.label} • {meta.categoryLabel}
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.card,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Field
            theme={theme}
            label="Keterangan"
            value={event.description || meta.fallbackDescription}
          />
          <Divider theme={theme} />
          <Field theme={theme} label="Kendaraan" value={vehicleName} />
          <Divider theme={theme} />
          <Field
            theme={theme}
            label="Waktu kejadian"
            value={new Date(event.created_at).toLocaleString("id-ID", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
            sub={formatSecondsAgo(secondsSince(event.created_at))}
          />
          <Divider theme={theme} />
          <Field
            theme={theme}
            label="Status keamanan saat itu"
            value={describeSecurityState(event.security_state)}
          />
          <Divider theme={theme} />
          <Field theme={theme} label="Kode kejadian" value={event.event_type} />
        </View>

        <Text style={[styles.sectionLabel, { color: theme.textMuted }]}>
          LOKASI KEJADIAN
        </Text>
        <View
          style={[
            styles.card,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          {hasCoordinates ? (
            <>
              <View style={styles.coordRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Latitude
                  </Text>
                  <Text style={[styles.fieldValue, { color: theme.text }]}>
                    {(event.latitude as number).toFixed(6)}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Longitude
                  </Text>
                  <Text style={[styles.fieldValue, { color: theme.text }]}>
                    {(event.longitude as number).toFixed(6)}
                  </Text>
                </View>
              </View>

              <Pressable
                style={({ pressed }) => [
                  styles.button,
                  { backgroundColor: theme.primary },
                  pressed && { opacity: 0.86 },
                ]}
                onPress={() =>
                  openInOsm(event.latitude as number, event.longitude as number)
                }
              >
                <Ionicons name="map-outline" size={18} color="#FFFFFF" />
                <Text style={styles.buttonText}>
                  Buka lokasi kejadian di peta
                </Text>
              </Pressable>
            </>
          ) : (
            <Text style={[styles.stateText, { color: theme.textMuted }]}>
              Lokasi tidak tercatat pada kejadian ini. Perangkat hanya
              menyertakan koordinat jika GPS sudah mendapat sinyal.
            </Text>
          )}

          <Pressable
            style={({ pressed }) => [
              styles.secondaryButton,
              {
                backgroundColor: theme.surfaceAlt,
                borderColor: theme.border,
              },
              pressed && { opacity: 0.84 },
            ]}
            onPress={() => {
              setSelectedVehicleId(event.vehicle_id);
              router.push("/map");
            }}
          >
            <Text style={[styles.secondaryButtonText, { color: theme.text }]}>
              Lihat lokasi terakhir kendaraan
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Field({
  label,
  value,
  sub,
  theme,
}: {
  label: string;
  value: string;
  sub?: string;
  theme: AppTheme;
}) {
  return (
    <View>
      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
        {label}
      </Text>
      <Text style={[styles.fieldValue, { color: theme.text }]}>{value}</Text>
      {sub ? (
        <Text style={[styles.fieldSub, { color: theme.textMuted }]}>{sub}</Text>
      ) : null}
    </View>
  );
}

function Divider({ theme }: { theme: AppTheme }) {
  return (
    <View style={[styles.divider, { backgroundColor: theme.borderSubtle }]} />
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
    paddingBottom: 10,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 19, fontWeight: "800" },
  content: { padding: 20, paddingBottom: 40 },
  hero: { alignItems: "center", marginBottom: 20 },
  heroIcon: {
    width: 68,
    height: 68,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  heroTitle: {
    fontSize: 19,
    fontWeight: "800",
    marginTop: 14,
    textAlign: "center",
  },
  badge: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 10,
    marginTop: 10,
  },
  badgeText: { fontSize: 11, fontWeight: "800" },
  card: { borderRadius: 18, padding: 16, borderWidth: 1 },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1,
    marginTop: 24,
    marginBottom: 10,
    marginLeft: 4,
  },
  fieldLabel: { fontSize: 11, fontWeight: "600" },
  fieldValue: { fontSize: 14, fontWeight: "700", marginTop: 4, lineHeight: 20 },
  fieldSub: { fontSize: 11, marginTop: 3 },
  divider: { height: 1, marginVertical: 13 },
  coordRow: { flexDirection: "row", gap: 14 },
  button: {
    marginTop: 16,
    height: 48,
    borderRadius: 13,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  buttonText: { color: "#FFFFFF", fontWeight: "700", fontSize: 13 },
  secondaryButton: {
    marginTop: 12,
    height: 46,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: { fontWeight: "700", fontSize: 13 },
  centerBox: { alignItems: "center", paddingTop: 70, paddingHorizontal: 30 },
  stateTitle: {
    fontSize: 17,
    fontWeight: "700",
    marginTop: 14,
    textAlign: "center",
  },
  stateText: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 20,
    marginTop: 8,
  },
});
