import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ScrollView,
  ActivityIndicator,
  BackHandler,
  Modal,
  Alert,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { supabase } from "../../lib/supabase";
import {
  EVENT_COLUMNS,
  EVENT_FILTERS,
  EventFilterKey,
  SecurityEventRow,
  dayLabel,
  formatClock,
  getEventMeta,
  getUrgencyStyle,
} from "../../lib/security-events";
import { formatSecondsAgo } from "../../lib/device-status";
import { secondsSince } from "../../lib/location";
import ConfirmDialog from "../../components/confirm-dialog";
import { useAppTheme } from "../../contexts/theme-context";
import type { AppTheme } from "../../constants/motoguard-theme";

type VehicleLite = { id: string; name: string };

type Row =
  | { kind: "header"; key: string; label: string }
  | {
      kind: "event";
      key: string;
      event: SecurityEventRow;
      isLastInGroup: boolean;
    };

type DialogState =
  | null
  | { kind: "selected" }
  | { kind: "all"; scopeLabel: string; total: number; deletable: number };

const PAGE_SIZE = 25;
const POLL_INTERVAL_MS = 10000;
const DELETE_CHUNK = 100;

function mergeById(
  incoming: SecurityEventRow[],
  existing: SecurityEventRow[]
): SecurityEventRow[] {
  const map = new Map<number, SecurityEventRow>();
  for (const e of existing) map.set(e.id, e);
  for (const e of incoming) map.set(e.id, e);

  return Array.from(map.values()).sort((a, b) => {
    const diff = Date.parse(b.created_at) - Date.parse(a.created_at);
    return diff !== 0 ? diff : b.id - a.id;
  });
}

export default function HistoryScreen() {
  const { theme, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();

  // Dari tombol "Lihat semua" di Beranda: langsung filter ke kendaraan itu.
  const { vehicleId: paramVehicleId, t: paramStamp } = useLocalSearchParams<{
    vehicleId?: string;
    t?: string;
  }>();

  const [vehicles, setVehicles] = useState<VehicleLite[]>([]);
  const [vehicleFilter, setVehicleFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<EventFilterKey>("all");

  const [events, setEvents] = useState<SecurityEventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vehiclesLoaded, setVehiclesLoaded] = useState(false);

  // ---- mode pilih & penghapusan ----
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  // Kejadian terbaru tiap kendaraan = penentu status ARM/DISARM di Beranda.
  // Dilindungi dari penghapusan (juga dijaga di database).
  const [protectedByVehicle, setProtectedByVehicle] = useState<
    Record<string, number>
  >({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [deleting, setDeleting] = useState(false);

  const vehiclesRef = useRef<VehicleLite[]>([]);
  const filterRef = useRef({ vehicle: "all", type: "all" as EventFilterKey });
  const eventsCountRef = useRef(0);
  const requestIdRef = useRef(0);
  const selectionModeRef = useRef(false);

  eventsCountRef.current = events.length;
  selectionModeRef.current = selectionMode;

  const protectedIds = useMemo(
    () => new Set<number>(Object.values(protectedByVehicle)),
    [protectedByVehicle]
  );

  const vehicleName = useCallback(
    (id: string) => vehicles.find((v) => v.id === id)?.name ?? "Kendaraan",
    [vehicles]
  );

  const exitSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  // ---------- pengambilan data ----------
  const fetchEvents = useCallback(async (from: number) => {
    const list = vehiclesRef.current;
    if (list.length === 0) return { data: [] as SecurityEventRow[], error: null };

    const { vehicle, type } = filterRef.current;
    const ids = vehicle === "all" ? list.map((v) => v.id) : [vehicle];
    const types = EVENT_FILTERS.find((f) => f.key === type)?.types ?? null;

    let query = supabase
      .from("security_events")
      .select(EVENT_COLUMNS)
      .in("vehicle_id", ids)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE - 1);

    if (types) query = query.in("event_type", types);

    const { data, error } = await query;
    return { data: (data ?? []) as SecurityEventRow[], error };
  }, []);

  // id kejadian terbaru untuk setiap kendaraan.
  const refreshProtected = useCallback(async () => {
    const list = vehiclesRef.current;
    if (list.length === 0) {
      setProtectedByVehicle({});
      return;
    }

    const results = await Promise.all(
      list.map(async (v) => {
        const { data, error } = await supabase
          .from("security_events")
          .select("id")
          .eq("vehicle_id", v.id)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(1)
          .maybeSingle();
        return { vehicleId: v.id, id: data?.id as number | undefined, error };
      })
    );

    if (results.some((r) => r.error)) return;

    const map: Record<string, number> = {};
    for (const r of results) if (r.id !== undefined) map[r.vehicleId] = r.id;
    setProtectedByVehicle(map);
  }, []);

  const loadFirstPage = useCallback(
    async (mode: "reset" | "merge") => {
      const requestId = ++requestIdRef.current;
      const { data, error } = await fetchEvents(0);

      if (requestId !== requestIdRef.current) return;

      if (error) {
        console.log("Gagal memuat riwayat:", error.message);
        if (mode === "reset" || eventsCountRef.current === 0) {
          setError(error.message);
        }
      } else {
        setError(null);
        if (mode === "reset") {
          setEvents(data);
          setHasMore(data.length === PAGE_SIZE);
        } else {
          setEvents((prev) => mergeById(data, prev));
        }
      }

      setLoading(false);
      setRefreshing(false);
    },
    [fetchEvents]
  );

  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMore || loading || deleting) return;

    setLoadingMore(true);
    const { data, error } = await fetchEvents(eventsCountRef.current);
    setLoadingMore(false);

    if (error) {
      console.log("Gagal memuat riwayat berikutnya:", error.message);
      return;
    }

    setEvents((prev) => mergeById(data, prev));
    setHasMore(data.length === PAGE_SIZE);
  }, [fetchEvents, hasMore, loadingMore, loading, deleting]);

  useFocusEffect(
    useCallback(() => {
      let active = true;

      async function init() {
        const { data, error } = await supabase
          .from("vehicles")
          .select("id, name")
          .is("deleted_at", null)
          .order("created_at", { ascending: false });

        if (!active) return;

        if (error) {
          setError(error.message);
          setLoading(false);
          return;
        }

        const list = (data ?? []) as VehicleLite[];
        vehiclesRef.current = list;
        setVehicles(list);
        setVehiclesLoaded(true);

        if (
          filterRef.current.vehicle !== "all" &&
          !list.some((v) => v.id === filterRef.current.vehicle)
        ) {
          filterRef.current.vehicle = "all";
          setVehicleFilter("all");
        }

        if (list.length === 0) {
          setEvents([]);
          setHasMore(false);
          setProtectedByVehicle({});
          setLoading(false);
          return;
        }

        await Promise.all([
          loadFirstPage(eventsCountRef.current === 0 ? "reset" : "merge"),
          refreshProtected(),
        ]);
      }

      init();

      const timer = setInterval(() => {
        if (vehiclesRef.current.length > 0) {
          loadFirstPage("merge");
          refreshProtected();
        }
      }, POLL_INTERVAL_MS);

      return () => {
        active = false;
        clearInterval(timer);
      };
    }, [loadFirstPage, refreshProtected])
  );

  // Tombol Back Android: keluar dari mode pilih, bukan keluar tab.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (selectionModeRef.current) {
            exitSelection();
            return true;
          }
          return false;
        }
      );
      return () => subscription.remove();
    }, [exitSelection])
  );

  useEffect(() => {
    if (paramVehicleId) {
      exitSelection();
      setVehicleFilter(paramVehicleId);
      setTypeFilter("all");
    }
  }, [paramVehicleId, paramStamp, exitSelection]);

  const firstFilterRun = useRef(true);
  useEffect(() => {
    filterRef.current = { vehicle: vehicleFilter, type: typeFilter };

    if (firstFilterRun.current) {
      firstFilterRun.current = false;
      return;
    }
    if (!vehiclesLoaded) return;

    exitSelection();
    setEvents([]);
    setHasMore(false);
    setError(null);
    setLoading(true);
    loadFirstPage("reset");
  }, [vehicleFilter, typeFilter, vehiclesLoaded, loadFirstPage, exitSelection]);

  // ---------- pilih item ----------
  function toggleSelect(id: number) {
    if (protectedIds.has(id)) return;

    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);

    setSelectedIds(next);
    if (next.size === 0) setSelectionMode(false);
  }

  function showProtectedInfo() {
    Alert.alert(
      "Tidak dapat dihapus",
      "Ini adalah kejadian terbaru kendaraan dan menentukan status ARM/DISARM di Beranda, jadi dipertahankan. Kejadian ini baru bisa dihapus setelah ada kejadian yang lebih baru."
    );
  }

  function handleLongPress(event: SecurityEventRow) {
    if (protectedIds.has(event.id)) {
      showProtectedInfo();
      return;
    }

    if (!selectionMode) {
      setSelectionMode(true);
      setSelectedIds(new Set([event.id]));
    } else {
      toggleSelect(event.id);
    }
  }

  const selectableIds = useMemo(
    () => events.filter((e) => !protectedIds.has(e.id)).map((e) => e.id),
    [events, protectedIds]
  );

  const allSelected =
    selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id));

  function toggleSelectAll() {
    if (allSelected) {
      exitSelection();
    } else {
      setSelectedIds(new Set(selectableIds));
    }
  }

  // ---------- penghapusan ----------
  async function deleteSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    setDeleting(true);
    requestIdRef.current++;

    const deletedIds = new Set<number>();
    let failure: string | null = null;

    for (let i = 0; i < ids.length; i += DELETE_CHUNK) {
      const chunk = ids.slice(i, i + DELETE_CHUNK);
      const { data, error } = await supabase
        .from("security_events")
        .delete()
        .in("id", chunk)
        .select("id");

      if (error) {
        failure = error.message;
        break;
      }
      for (const row of data ?? []) deletedIds.add(row.id as number);
    }

    setDeleting(false);
    setDialog(null);

    if (deletedIds.size > 0) {
      setEvents((prev) => prev.filter((e) => !deletedIds.has(e.id)));
    }

    if (failure) {
      Alert.alert("Gagal menghapus", failure);
    } else if (deletedIds.size < ids.length) {
      Alert.alert(
        "Sebagian tidak terhapus",
        `${deletedIds.size} aktivitas dihapus. ${
          ids.length - deletedIds.size
        } aktivitas tidak dapat dihapus (status terkini, atau bukan milik akunmu).`
      );
    }

    exitSelection();
    loadFirstPage("reset");
    refreshProtected();
  }

  async function openDeleteAll() {
    setMenuOpen(false);

    const list = vehiclesRef.current;
    const scopeIds =
      vehicleFilter === "all" ? list.map((v) => v.id) : [vehicleFilter];

    if (scopeIds.length === 0) {
      Alert.alert("Tidak ada riwayat", "Belum ada kendaraan atau riwayat.");
      return;
    }

    const { count, error } = await supabase
      .from("security_events")
      .select("id", { count: "exact", head: true })
      .in("vehicle_id", scopeIds);

    if (error) {
      Alert.alert("Gagal memeriksa riwayat", error.message);
      return;
    }

    const total = count ?? 0;
    const keptCount = scopeIds.filter((id) => protectedByVehicle[id] !== undefined)
      .length;
    const deletable = Math.max(0, total - keptCount);

    if (deletable <= 0) {
      Alert.alert(
        "Tidak ada yang dihapus",
        "Tidak ada riwayat yang dapat dihapus. Kejadian terbaru dipertahankan sebagai status keamanan."
      );
      return;
    }

    setDialog({
      kind: "all",
      scopeLabel:
        vehicleFilter === "all" ? "semua kendaraan" : vehicleName(vehicleFilter),
      total,
      deletable,
    });
  }

  async function deleteAll() {
    const list = vehiclesRef.current;
    const scopeIds =
      vehicleFilter === "all" ? list.map((v) => v.id) : [vehicleFilter];

    setDeleting(true);
    requestIdRef.current++;

    const { error, count } = await supabase
      .from("security_events")
      .delete({ count: "exact" })
      .in("vehicle_id", scopeIds);

    setDeleting(false);
    setDialog(null);

    if (error) {
      Alert.alert("Gagal menghapus", error.message);
      return;
    }

    exitSelection();
    setEvents([]);
    await Promise.all([loadFirstPage("reset"), refreshProtected()]);

    Alert.alert(
      "Riwayat dihapus",
      `${count ?? 0} aktivitas berhasil dihapus.`
    );
  }

  // ---------- tampilan ----------
  const rows = useMemo<Row[]>(() => {
    const result: Row[] = [];
    let lastLabel = "";

    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      const label = dayLabel(event.created_at);
      if (label !== lastLabel) {
        result.push({ kind: "header", key: `h-${label}`, label });
        lastLabel = label;
      }
      const nextEvent = events[i + 1];
      const isLastInGroup =
        !nextEvent || dayLabel(nextEvent.created_at) !== label;
      result.push({
        kind: "event",
        key: `e-${event.id}`,
        event,
        isLastInGroup,
      });
    }

    return result;
  }, [events]);

  const filtersActive = vehicleFilter !== "all" || typeFilter !== "all";
  const showSpinner = loading && events.length === 0;

  function resetFilters() {
    setVehicleFilter("all");
    setTypeFilter("all");
  }

  function renderItem({ item }: { item: Row }) {
    if (item.kind === "header") {
      return (
        <View style={styles.dayHeaderWrap}>
          <Text style={[styles.dayHeader, { color: theme.textMuted }]}>
            {item.label}
          </Text>
        </View>
      );
    }

    const { event, isLastInGroup } = item;
    const meta = getEventMeta(event.event_type);
    const urgency = getUrgencyStyle(meta.urgency, isDark);
    const isProtected = protectedIds.has(event.id);
    const isSelected = selectedIds.has(event.id);

    return (
      <View style={styles.timelineRow}>
        {/* Rel timeline */}
        <View style={styles.timelineRail}>
          <View
            style={[
              styles.timelineDot,
              {
                backgroundColor: urgency.color,
                borderColor: theme.background,
              },
            ]}
          />
          {!isLastInGroup && (
            <View
              style={[styles.timelineLine, { backgroundColor: theme.border }]}
            />
          )}
        </View>

        <Pressable
          delayLongPress={300}
          style={({ pressed }) => [
            styles.card,
            {
              backgroundColor: isSelected ? theme.primarySoft : theme.surface,
              borderColor: isSelected ? theme.primary : theme.border,
            },
            pressed && { opacity: 0.85 },
          ]}
          onLongPress={() => handleLongPress(event)}
          onPress={() => {
            if (selectionMode) {
              toggleSelect(event.id);
            } else {
              router.push({
                pathname: "/event-detail",
                params: { id: String(event.id) },
              });
            }
          }}
        >
          {selectionMode && (
            <View style={styles.checkWrap}>
              {isProtected ? (
                <Ionicons
                  name="lock-closed"
                  size={18}
                  color={theme.textMuted}
                />
              ) : (
                <View
                  style={[
                    styles.checkbox,
                    {
                      borderColor: isSelected ? theme.primary : theme.border,
                      backgroundColor: isSelected
                        ? theme.primary
                        : "transparent",
                    },
                  ]}
                >
                  {isSelected && (
                    <Ionicons name="checkmark" size={15} color="#FFFFFF" />
                  )}
                </View>
              )}
            </View>
          )}

          <View style={[styles.icon, { backgroundColor: urgency.bg }]}>
            <Ionicons name={meta.icon} size={20} color={urgency.color} />
          </View>

          <View style={{ flex: 1 }}>
            <View style={styles.titleRow}>
              <Text
                style={[styles.cardTitle, { color: theme.text }]}
                numberOfLines={1}
              >
                {meta.label}
              </Text>
              <View style={[styles.badge, { backgroundColor: urgency.bg }]}>
                <Text style={[styles.badgeText, { color: urgency.color }]}>
                  {urgency.label}
                </Text>
              </View>
            </View>

            <View style={styles.metaRow}>
              <Text
                style={[styles.vehicleText, { color: theme.primaryText }]}
                numberOfLines={1}
              >
                {vehicleName(event.vehicle_id)}
              </Text>
              <Text style={[styles.dotSep, { color: theme.textMuted }]}>•</Text>
              <Text style={[styles.categoryText, { color: theme.textMuted }]}>
                {meta.categoryLabel}
              </Text>
            </View>

            <Text
              style={[styles.description, { color: theme.textSecondary }]}
              numberOfLines={2}
            >
              {event.description || meta.fallbackDescription}
            </Text>

            <View style={styles.bottomMetaRow}>
              <Text style={[styles.time, { color: theme.textMuted }]}>
                {formatClock(event.created_at)} •{" "}
                {formatSecondsAgo(secondsSince(event.created_at))}
              </Text>

              {isProtected && (
                <View style={styles.protectedRow}>
                  <Ionicons
                    name="lock-closed-outline"
                    size={11}
                    color={theme.textMuted}
                  />
                  <Text
                    style={[styles.protectedText, { color: theme.textMuted }]}
                  >
                    Terkini
                  </Text>
                </View>
              )}
            </View>
          </View>
        </Pressable>
      </View>
    );
  }

  const selectedCount = selectedIds.size;

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      {/* HEADER */}
      {selectionMode ? (
        <View style={styles.selectHeader}>
          <Pressable
            hitSlop={10}
            onPress={exitSelection}
            style={[
              styles.iconButton,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}
          >
            <Ionicons name="close" size={22} color={theme.text} />
          </Pressable>
          <Text style={[styles.selectTitle, { color: theme.text }]}>
            {selectedCount} dipilih
          </Text>
          <Pressable hitSlop={10} onPress={toggleSelectAll}>
            <Text style={[styles.selectAllText, { color: theme.primaryText }]}>
              {allSelected ? "Batal pilih" : "Pilih semua"}
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.header}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: theme.text }]}>
              Riwayat Aktivitas
            </Text>
            <Text style={[styles.subtitle, { color: theme.textMuted }]}>
              Disimpan maksimal 30 hari • tahan item untuk memilih
            </Text>
          </View>
          <Pressable
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconButton,
              { backgroundColor: theme.surface, borderColor: theme.border },
              pressed && { opacity: 0.8 },
            ]}
            onPress={() => {
              setRefreshing(true);
              loadFirstPage("reset");
              refreshProtected();
            }}
          >
            <Ionicons
              name="refresh-outline"
              size={20}
              color={theme.primary}
            />
          </Pressable>
          <Pressable
            hitSlop={10}
            style={({ pressed }) => [
              styles.iconButton,
              { backgroundColor: theme.surface, borderColor: theme.border },
              pressed && { opacity: 0.8 },
            ]}
            onPress={() => setMenuOpen(true)}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={20}
              color={theme.textSecondary}
            />
          </Pressable>
        </View>
      )}

      {/* FILTER */}
      {!selectionMode && vehicles.length > 0 && (
        <View>
          {vehicles.length > 1 && (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ flexGrow: 0 }}
              contentContainerStyle={styles.chipRow}
            >
              <Chip
                label="Semua kendaraan"
                active={vehicleFilter === "all"}
                onPress={() => setVehicleFilter("all")}
                theme={theme}
              />
              {vehicles.map((v) => (
                <Chip
                  key={v.id}
                  label={v.name}
                  active={vehicleFilter === v.id}
                  onPress={() => setVehicleFilter(v.id)}
                  theme={theme}
                />
              ))}
            </ScrollView>
          )}

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={styles.chipRow}
          >
            {EVENT_FILTERS.map((f) => (
              <Chip
                key={f.key}
                label={f.label}
                active={typeFilter === f.key}
                onPress={() => setTypeFilter(f.key)}
                variant="outline"
                theme={theme}
              />
            ))}
          </ScrollView>
        </View>
      )}

      {showSpinner ? (
        <ActivityIndicator
          size="large"
          color={theme.primary}
          style={{ marginTop: 50 }}
        />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.key}
          renderItem={renderItem}
          extraData={[
            selectionMode,
            selectedIds,
            protectedIds,
            vehicles,
            theme,
          ]}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            loadFirstPage("reset");
            refreshProtected();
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
                <View
                  style={[
                    styles.emptyIconBox,
                    { backgroundColor: theme.surface },
                  ]}
                >
                  <Ionicons
                    name="cloud-offline-outline"
                    size={40}
                    color={theme.textMuted}
                  />
                </View>
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  Riwayat tidak dapat dimuat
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
                    loadFirstPage("reset");
                  }}
                >
                  <Text style={styles.buttonText}>Coba lagi</Text>
                </Pressable>
              </View>
            ) : vehiclesLoaded && vehicles.length === 0 ? (
              <View style={styles.empty}>
                <View
                  style={[
                    styles.emptyIconBox,
                    { backgroundColor: theme.primarySoft },
                  ]}
                >
                  <Ionicons
                    name="bicycle-outline"
                    size={40}
                    color={theme.primary}
                  />
                </View>
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  Belum ada kendaraan
                </Text>
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  Tambahkan kendaraan dan hubungkan perangkat ESP32 untuk
                  melihat riwayat keamanan.
                </Text>
                <Pressable
                  style={({ pressed }) => [
                    styles.button,
                    { backgroundColor: theme.primary },
                    pressed && { opacity: 0.86 },
                  ]}
                  onPress={() => router.push("/add-vehicle")}
                >
                  <Text style={styles.buttonText}>Tambah Kendaraan</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.empty}>
                <View
                  style={[
                    styles.emptyIconBox,
                    { backgroundColor: theme.surface },
                  ]}
                >
                  <Ionicons
                    name="document-text-outline"
                    size={40}
                    color={theme.textMuted}
                  />
                </View>
                <Text style={[styles.emptyTitle, { color: theme.text }]}>
                  {filtersActive ? "Tidak ada kejadian" : "Belum ada riwayat"}
                </Text>
                <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                  {filtersActive
                    ? "Tidak ada kejadian yang cocok dengan filter yang dipilih."
                    : "Kejadian keamanan, perubahan status, dan aktivitas perangkat akan muncul di sini."}
                </Text>
                {filtersActive && (
                  <Pressable
                    style={({ pressed }) => [
                      styles.button,
                      { backgroundColor: theme.primary },
                      pressed && { opacity: 0.86 },
                    ]}
                    onPress={resetFilters}
                  >
                    <Text style={styles.buttonText}>Hapus filter</Text>
                  </Pressable>
                )}
              </View>
            )
          }
        />
      )}

      {/* BAR AKSI SAAT MODE PILIH */}
      {selectionMode && (
        <View
          style={[
            styles.actionBar,
            {
              backgroundColor: theme.surface,
              borderTopColor: theme.border,
            },
          ]}
        >
          <Pressable
            style={[
              styles.cancelAction,
              {
                backgroundColor: theme.surfaceAlt,
                borderColor: theme.border,
              },
            ]}
            onPress={exitSelection}
          >
            <Text style={[styles.cancelActionText, { color: theme.text }]}>
              Batal
            </Text>
          </Pressable>
          <Pressable
            style={[
              styles.deleteAction,
              { backgroundColor: theme.danger },
              selectedCount === 0 && { opacity: 0.5 },
            ]}
            disabled={selectedCount === 0}
            onPress={() => setDialog({ kind: "selected" })}
          >
            <Ionicons name="trash-outline" size={18} color="#FFFFFF" />
            <Text style={styles.deleteActionText}>Hapus ({selectedCount})</Text>
          </Pressable>
        </View>
      )}

      {/* MENU ... (Hapus semua) */}
      <Modal
        visible={menuOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setMenuOpen(false)}
      >
        <Pressable
          style={[styles.menuBackdrop, { backgroundColor: theme.backdrop }]}
          onPress={() => setMenuOpen(false)}
        >
          <View
            style={[
              styles.menuCard,
              {
                marginTop: insets.top + 54,
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <Pressable style={styles.menuItem} onPress={openDeleteAll}>
              <Ionicons name="trash-outline" size={19} color={theme.danger} />
              <Text style={[styles.menuItemText, { color: theme.danger }]}>
                Hapus semua riwayat
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* DIALOG KONFIRMASI */}
      <ConfirmDialog
        visible={dialog?.kind === "selected"}
        title={`Hapus ${selectedCount} aktivitas?`}
        message="Aktivitas yang dipilih akan dihapus permanen dari aplikasi dan server. Tindakan ini tidak dapat dibatalkan."
        confirmLabel="Hapus"
        loading={deleting}
        onConfirm={deleteSelected}
        onCancel={() => setDialog(null)}
      />

      <ConfirmDialog
        visible={dialog?.kind === "all"}
        title="Hapus semua riwayat?"
        message={
          dialog?.kind === "all"
            ? `${dialog.deletable} aktivitas pada ${dialog.scopeLabel} akan dihapus permanen dari akun dan server, dan tidak dapat dikembalikan.\n\nKejadian terbaru tiap kendaraan dipertahankan agar status ARM/DISARM tetap akurat. Data kendaraan, perangkat, dan lokasi tidak ikut terhapus.`
            : ""
        }
        confirmLabel="Hapus semua"
        loading={deleting}
        onConfirm={deleteAll}
        onCancel={() => setDialog(null)}
      />
    </SafeAreaView>
  );
}

function Chip({
  label,
  active,
  onPress,
  variant = "solid",
  theme,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  variant?: "solid" | "outline";
  theme: AppTheme;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: active
            ? theme.primary
            : variant === "outline"
              ? theme.background
              : theme.surface,
          borderColor: active ? theme.primary : theme.border,
        },
        pressed && { opacity: 0.85 },
      ]}
    >
      <Text
        style={[
          styles.chipText,
          { color: active ? "#FFFFFF" : theme.text },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 8,
  },
  title: { fontSize: 24, fontWeight: "800", letterSpacing: -0.3 },
  subtitle: { fontSize: 11, marginTop: 3 },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 13,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  selectHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 12,
    gap: 12,
  },
  selectTitle: { flex: 1, fontSize: 18, fontWeight: "800" },
  selectAllText: { fontWeight: "700", fontSize: 13 },
  chipRow: { paddingHorizontal: 20, paddingBottom: 10, gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
  },
  chipText: { fontSize: 12, fontWeight: "700" },
  list: { paddingHorizontal: 20, paddingBottom: 30, flexGrow: 1 },
  dayHeaderWrap: {
    marginTop: 14,
    marginBottom: 8,
    marginLeft: 2,
  },
  dayHeader: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 0.8,
    textTransform: "uppercase",
  },
  timelineRow: {
    flexDirection: "row",
    alignItems: "stretch",
  },
  timelineRail: {
    width: 20,
    alignItems: "center",
    marginRight: 8,
  },
  timelineDot: {
    width: 11,
    height: 11,
    borderRadius: 6,
    marginTop: 18,
    borderWidth: 2,
    zIndex: 2,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    marginTop: 2,
    marginBottom: -18,
  },
  card: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1.2,
  },
  checkWrap: {
    width: 22,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  icon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { flex: 1, fontSize: 13.5, fontWeight: "700" },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  badgeText: { fontSize: 10, fontWeight: "800" },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    marginTop: 3,
    flexWrap: "wrap",
  },
  vehicleText: { fontSize: 11, fontWeight: "700" },
  dotSep: { fontSize: 10 },
  categoryText: { fontSize: 11, fontWeight: "600" },
  description: { fontSize: 12, lineHeight: 17, marginTop: 5 },
  bottomMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 7,
    gap: 8,
  },
  time: { fontSize: 10.5 },
  protectedRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  protectedText: { fontSize: 10, fontWeight: "700" },
  empty: { alignItems: "center", paddingTop: 60, paddingHorizontal: 20 },
  emptyIconBox: {
    width: 82,
    height: 82,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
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
  actionBar: {
    flexDirection: "row",
    gap: 10,
    padding: 14,
    paddingHorizontal: 20,
    borderTopWidth: 1,
  },
  cancelAction: {
    height: 48,
    paddingHorizontal: 22,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelActionText: { fontWeight: "700", fontSize: 14 },
  deleteAction: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  deleteActionText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
  menuBackdrop: { flex: 1, alignItems: "flex-end", paddingRight: 20 },
  menuCard: {
    borderRadius: 16,
    borderWidth: 1,
    paddingVertical: 6,
    minWidth: 215,
    elevation: 8,
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  menuItemText: { fontWeight: "700", fontSize: 14 },
});
