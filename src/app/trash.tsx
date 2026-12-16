
import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  Pressable,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";

type TrashedVehicle = {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  plate_number: string | null;
  deleted_at: string;
};

const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function getRemainingTime(deletedAt: string) {
  const expiresAt =
    new Date(deletedAt).getTime() +
    TRASH_RETENTION_DAYS * DAY_MS;

  const remaining = expiresAt - Date.now();

  if (remaining <= 0) {
    return {
      expired: true,
      label: "Masa pemulihan telah berakhir",
    };
  }

  const days = Math.floor(remaining / DAY_MS);
  const hours = Math.floor((remaining % DAY_MS) / (60 * 60 * 1000));

  if (days > 0) {
    return {
      expired: false,
      label: `Sisa ${days} hari ${hours} jam`,
    };
  }

  const minutes = Math.floor((remaining % (60 * 60 * 1000)) / 60000);

  return {
    expired: false,
    label: `Sisa ${hours} jam ${minutes} menit`,
  };
}

function formatDeletedDate(value: string) {
  return new Date(value).toLocaleString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function TrashScreen() {
  const { theme } = useAppTheme();

  const [vehicles, setVehicles] = useState<TrashedVehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadTrash = useCallback(async (refresh = false) => {
    if (refresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    setLoadError(null);

    try {
      const { data, error } = await supabase
        .from("vehicles")
        .select(
          "id, name, brand, model, plate_number, deleted_at"
        )
        .not("deleted_at", "is", null)
        .order("deleted_at", { ascending: false });

      if (error) {
        throw error;
      }

      setVehicles((data ?? []) as TrashedVehicle[]);
    } catch (error: any) {
      setLoadError(
        error?.message ?? "Gagal mengambil data kendaraan di Trash."
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadTrash();
    }, [loadTrash])
  );

  async function handleRestore(vehicle: TrashedVehicle) {
    const remaining = getRemainingTime(vehicle.deleted_at);

    if (remaining.expired) {
      Alert.alert(
        "Masa pemulihan berakhir",
        "Kendaraan ini sudah melewati batas waktu pemulihan 30 hari."
      );
      return;
    }

    Alert.alert(
      "Pulihkan kendaraan?",
      `Kendaraan "${vehicle.name}" akan dikembalikan ke daftar kendaraan aktif. Riwayatnya tetap tersimpan.`,
      [
        {
          text: "Batal",
          style: "cancel",
        },
        {
          text: "Pulihkan",
          onPress: async () => {
            setRestoringId(vehicle.id);

            try {
              const { error } = await supabase.rpc("restore_vehicle", {
                p_vehicle_id: vehicle.id,
              });

              if (error) {
                throw error;
              }

              setVehicles((previous) =>
                previous.filter((item) => item.id !== vehicle.id)
              );

              Alert.alert(
                "Berhasil",
                `${vehicle.name} berhasil dipulihkan dan kembali ke daftar kendaraan aktif.`
              );
            } catch (error: any) {
              Alert.alert(
                "Gagal memulihkan",
                error?.message ??
                  "Terjadi kesalahan saat memulihkan kendaraan."
              );
            } finally {
              setRestoringId(null);
            }
          },
        },
      ]
    );
  }

  function renderVehicle({ item }: { item: TrashedVehicle }) {
    const remaining = getRemainingTime(item.deleted_at);
    const isRestoring = restoringId === item.id;

    const vehicleDescription = [
      item.brand,
      item.model,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <View
        style={[
          styles.vehicleCard,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
          },
        ]}
      >
        <View style={styles.vehicleHeader}>
          <View
            style={[
              styles.vehicleIcon,
              { backgroundColor: theme.dangerSoft },
            ]}
          >
            <Ionicons
              name="bicycle-outline"
              size={25}
              color={theme.danger}
            />
          </View>

          <View style={{ flex: 1 }}>
            <Text style={[styles.vehicleName, { color: theme.text }]}>
              {item.name}
            </Text>

            {vehicleDescription ? (
              <Text
                style={[
                  styles.vehicleDescription,
                  { color: theme.textSecondary },
                ]}
              >
                {vehicleDescription}
              </Text>
            ) : null}

            {item.plate_number ? (
              <Text
                style={[
                  styles.plateNumber,
                  { color: theme.textMuted },
                ]}
              >
                {item.plate_number}
              </Text>
            ) : null}
          </View>
        </View>

        <View
          style={[
            styles.divider,
            { backgroundColor: theme.borderSubtle },
          ]}
        />

        <View style={styles.dateRow}>
          <Ionicons
            name="calendar-outline"
            size={15}
            color={theme.textMuted}
          />
          <Text style={[styles.dateText, { color: theme.textMuted }]}>
            Dihapus: {formatDeletedDate(item.deleted_at)}
          </Text>
        </View>

        <View style={styles.dateRow}>
          <Ionicons
            name="time-outline"
            size={15}
            color={remaining.expired ? theme.danger : theme.warning}
          />
          <Text
            style={[
              styles.dateText,
              {
                color: remaining.expired
                  ? theme.danger
                  : theme.warningText,
                fontWeight: "700",
              },
            ]}
          >
            {remaining.label}
          </Text>
        </View>

        <Pressable
          style={({ pressed }) => [
            styles.restoreButton,
            { backgroundColor: theme.primary },
            (isRestoring || remaining.expired) && styles.disabledButton,
            pressed && { opacity: 0.85 },
          ]}
          onPress={() => handleRestore(item)}
          disabled={isRestoring || remaining.expired}
        >
          {isRestoring ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Ionicons
                name="refresh-outline"
                size={18}
                color="#FFFFFF"
              />
              <Text style={styles.restoreButtonText}>
                Pulihkan Kendaraan
              </Text>
            </>
          )}
        </Pressable>

        <Pressable
        style={({ pressed }) => [
            styles.deleteButton,
            { borderColor: theme.danger },
            deletingId === item.id && styles.disabledButton,
            pressed && { opacity: 0.8 },
        ]}
        onPress={() => handlePermanentDelete(item)}
        disabled={deletingId === item.id || isRestoring}
        >
        {deletingId === item.id ? (
            <ActivityIndicator color={theme.danger} />
        ) : (
            <>
            <Ionicons
                name="trash-outline"
                size={18}
                color={theme.danger}
            />
            <Text
                style={[
                styles.deleteButtonText,
                { color: theme.danger },
                ]}
            >
                Hapus Permanen
            </Text>
            </>
        )}
        </Pressable>

      </View>
    );
  }


async function handlePermanentDelete(vehicle: TrashedVehicle) {
  Alert.alert(
    "Hapus Permanen?",
    `Kendaraan "${vehicle.name}" beserta seluruh riwayat lokasi, notifikasi, dan keamanan akan dihapus selamanya. Tindakan ini tidak dapat dibatalkan.`,
    [
      {
        text: "Batal",
        style: "cancel",
      },
      {
        text: "Hapus Permanen",
        style: "destructive",
        onPress: async () => {
          setDeletingId(vehicle.id);

          try {
            const { error } = await supabase.rpc(
              "delete_trashed_vehicle",
              {
                p_vehicle_id: vehicle.id,
              }
            );

            if (error) {
              throw error;
            }

            setVehicles((previous) =>
              previous.filter((item) => item.id !== vehicle.id)
            );

            Alert.alert(
              "Berhasil",
              `${vehicle.name} dan seluruh riwayat terkait berhasil dihapus permanen.`
            );
          } catch (error: any) {
            Alert.alert(
              "Gagal Menghapus",
              error?.message ??
                "Terjadi kesalahan saat menghapus kendaraan."
            );
          } finally {
            setDeletingId(null);
          }
        },
      },
    ]
  );
}


  return (
    <SafeAreaView
      edges={["top"]}
      style={[
        styles.container,
        { backgroundColor: theme.background },
      ]}
    >
      <View style={styles.header}>
        <Pressable
          style={({ pressed }) => [
            styles.backButton,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
            pressed && { opacity: 0.8 },
          ]}
          onPress={() => router.back()}
        >
          <Ionicons name="arrow-back" size={22} color={theme.text} />
        </Pressable>

        <View style={{ flex: 1 }}>
          <Text style={[styles.headerTitle, { color: theme.text }]}>
            Sampah Kendaraan
          </Text>
          <Text style={[styles.headerSubtitle, { color: theme.textMuted }]}>
            {vehicles.length} kendaraan di Trash
          </Text>
        </View>

        <Pressable
          onPress={() => loadTrash(true)}
          disabled={refreshing}
          hitSlop={10}
        >
          <Ionicons
            name="refresh"
            size={22}
            color={theme.primary}
          />
        </Pressable>
      </View>

      <View
        style={[
          styles.infoBanner,
          { backgroundColor: theme.warningSoft },
        ]}
      >
        <Ionicons
          name="information-circle-outline"
          size={21}
          color={theme.warningText}
        />
        <Text
          style={[
            styles.infoText,
            { color: theme.warningText },
          ]}
        >
          Kendaraan disimpan selama 30 hari. Pulihkan sebelum waktunya
          habis agar kendaraan dan riwayatnya tetap tersedia.
        </Text>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={[styles.loadingText, { color: theme.textMuted }]}>
            Memuat kendaraan...
          </Text>
        </View>
      ) : loadError ? (
        <View style={styles.empty}>
          <Ionicons
            name="cloud-offline-outline"
            size={48}
            color={theme.textMuted}
          />
          <Text style={[styles.emptyTitle, { color: theme.text }]}>
            Gagal memuat Trash
          </Text>
          <Text style={[styles.emptyText, { color: theme.textMuted }]}>
            {loadError}
          </Text>
          <Pressable
            style={[
              styles.retryButton,
              { backgroundColor: theme.primary },
            ]}
            onPress={() => loadTrash()}
          >
            <Text style={styles.retryButtonText}>Coba Lagi</Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={vehicles}
          keyExtractor={(item) => item.id}
          renderItem={renderVehicle}
          refreshing={refreshing}
          onRefresh={() => loadTrash(true)}
          contentContainerStyle={[
            styles.list,
            vehicles.length === 0 && styles.emptyList,
          ]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Ionicons
                name="trash-outline"
                size={55}
                color={theme.textMuted}
              />
              <Text style={[styles.emptyTitle, { color: theme.text }]}>
                Trash masih kosong
              </Text>
              <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                Kendaraan yang kamu hapus akan muncul di halaman ini.
              </Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({

deleteButton: {
  height: 44,
  borderRadius: 13,
  borderWidth: 1,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 8,
  marginTop: 9,
  backgroundColor: "transparent",
},
deleteButtonText: {
  fontSize: 13,
  fontWeight: "800",
},

  container: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 14,
  },
  backButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    fontSize: 19,
    fontWeight: "800",
  },
  headerSubtitle: {
    fontSize: 11,
    marginTop: 3,
  },
  infoBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginHorizontal: 20,
    marginBottom: 12,
    padding: 13,
    borderRadius: 14,
  },
  infoText: {
    flex: 1,
    fontSize: 11,
    lineHeight: 17,
  },
  list: {
    paddingHorizontal: 20,
    paddingBottom: 30,
  },
  vehicleCard: {
    borderWidth: 1,
    borderRadius: 19,
    padding: 15,
    marginBottom: 12,
  },
  vehicleHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  vehicleIcon: {
    width: 48,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  vehicleName: {
    fontSize: 15,
    fontWeight: "800",
  },
  vehicleDescription: {
    fontSize: 12,
    marginTop: 3,
  },
  plateNumber: {
    fontSize: 11,
    marginTop: 4,
  },
  
  divider: {
    height: 1,
    marginVertical: 13,
  },
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  dateText: {
    fontSize: 11,
  },
  restoreButton: {
    height: 46,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 9,
  },
  restoreButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
  },
  disabledButton: {
    opacity: 0.45,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: {
    fontSize: 12,
    marginTop: 12,
  },
  emptyList: {
    flexGrow: 1,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 25,
    paddingVertical: 55,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
    marginTop: 15,
    textAlign: "center",
  },
  emptyText: {
    fontSize: 12,
    lineHeight: 19,
    marginTop: 7,
    textAlign: "center",
  },
  retryButton: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 18,
  },
  retryButtonText: {
    color: "#FFFFFF",
    fontWeight: "800",
  },
});
