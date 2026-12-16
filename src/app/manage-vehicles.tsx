
import React, { useCallback, useState } from "react";
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  Alert,
  ActivityIndicator,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import * as Clipboard from "expo-clipboard";

import { supabase } from "../lib/supabase";
import { useAppTheme } from "../contexts/theme-context";
import {
  getSelectedVehicleId,
  setSelectedVehicleId,
} from "../lib/selected-vehicle";

type Vehicle = {
  id: string;
  name: string;
  brand: string | null;
  model: string | null;
  plate_number: string | null;
};

type ArchiveResult = {
  success?: boolean;
  pairing_code?: string;
  device_id?: string;
  expires_in_hours?: number;
  message?: string;
};

export default function ManageVehiclesScreen() {
  const { theme } = useAppTheme();

  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [loading, setLoading] = useState(true);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  const loadVehicles = useCallback(async () => {
    setLoading(true);

    const { data, error } = await supabase
      .from("vehicles")
      .select("id, name, brand, model, plate_number")
      .is("deleted_at", null)
      .order("created_at", { ascending: false });

    if (error) {
      Alert.alert("Gagal memuat kendaraan", error.message);
      setVehicles([]);
    } else {
      setVehicles((data ?? []) as Vehicle[]);
    }

    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadVehicles();
    }, [loadVehicles])
  );

  async function copyPairingCode(code: string) {
    await Clipboard.setStringAsync(code);
    Alert.alert(
      "Berhasil disalin",
      "Pairing code sudah disalin. Simpan kode ini karena kode hanya berlaku selama 24 jam."
    );
  }

  async function archiveVehicle(vehicle: Vehicle) {
    setArchivingId(vehicle.id);

    const { data, error } = await supabase.rpc(
      "unpair_or_archive_vehicle",
      {
        p_vehicle_id: vehicle.id,
        p_action: "ARCHIVE",
      }
    );

    setArchivingId(null);

    if (error) {
      Alert.alert(
        "Gagal mengarsipkan kendaraan",
        error.message
      );
      return;
    }

    const result = data as ArchiveResult;

    if (!result?.success) {
      Alert.alert(
        "Proses tidak berhasil",
        result?.message ?? "Kendaraan belum berhasil diarsipkan."
      );
      return;
    }

    if (getSelectedVehicleId() === vehicle.id) {
      setSelectedVehicleId(null);
    }

    await loadVehicles();

    if (result.pairing_code) {
      Alert.alert(
        "Kendaraan berhasil diarsipkan",
        `ESP32 berhasil dilepaskan dari kendaraan ini.\n\nDevice ID: ${result.device_id ?? "-"}\n\nPairing code baru:\n${result.pairing_code}\n\nKode berlaku selama ${result.expires_in_hours ?? 24} jam. Salin dan simpan kode ini untuk pairing berikutnya.`,
        [
          {
            text: "Salin pairing code",
            onPress: () => copyPairingCode(result.pairing_code!),
          },
          {
            text: "Nanti",
            style: "cancel",
          },
        ]
      );
    } else {
      Alert.alert(
        "Berhasil",
        "Kendaraan berhasil dipindahkan ke Sampah. Riwayatnya akan disimpan selama 30 hari."
      );
    }
  }

  function confirmArchive(vehicle: Vehicle) {
    Alert.alert(
      "Pindahkan ke Sampah?",
      `Kendaraan "${vehicle.name}" akan dikeluarkan dari daftar aktif.\n\nData dan riwayatnya tetap disimpan selama 30 hari. Kamu masih bisa memulihkannya melalui menu Sampah Kendaraan.`,
      [
        {
          text: "Batal",
          style: "cancel",
        },
        {
          text: "Pindahkan",
          style: "destructive",
          onPress: () => archiveVehicle(vehicle),
        },
      ]
    );
  }

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.container, { backgroundColor: theme.background }]}
    >
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} hitSlop={12}>
          <Ionicons
            name="arrow-back"
            size={24}
            color={theme.text}
          />
        </Pressable>

        <Text style={[styles.title, { color: theme.text }]}>
          Kelola Kendaraan
        </Text>

        <View style={{ width: 24 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.infoCard,
            {
              backgroundColor: theme.infoSoft,
              borderColor: theme.primaryBorder,
            },
          ]}
        >
          <Ionicons
            name="information-circle-outline"
            size={22}
            color={theme.primary}
          />
          <Text style={[styles.infoText, { color: theme.text }]}>
            Kendaraan yang dipindahkan ke Sampah masih dapat dipulihkan
            selama 30 hari. Setelah masa tersebut, data kendaraan dan
            riwayat terkait akan dibersihkan otomatis.
          </Text>
        </View>

        {loading ? (
          <ActivityIndicator
            size="large"
            color={theme.primary}
            style={{ marginTop: 40 }}
          />
        ) : vehicles.length === 0 ? (
          <View style={styles.empty}>
            <Ionicons
              name="bicycle-outline"
              size={48}
              color={theme.textMuted}
            />
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              Belum ada kendaraan aktif
            </Text>
            <Text style={[styles.emptyText, { color: theme.textMuted }]}>
              Kendaraan yang masih aktif akan muncul di sini.
            </Text>
          </View>
        ) : (
          vehicles.map((vehicle) => (
            <View
              key={vehicle.id}
              style={[
                styles.vehicleCard,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={styles.vehicleTop}>
                <View
                  style={[
                    styles.vehicleIcon,
                    { backgroundColor: theme.primarySoft },
                  ]}
                >
                  <Ionicons
                    name="bicycle"
                    size={23}
                    color={theme.primary}
                  />
                </View>

                <View style={{ flex: 1 }}>
                  <Text
                    style={[styles.vehicleName, { color: theme.text }]}
                  >
                    {vehicle.name}
                  </Text>

                  <Text
                    style={[
                      styles.vehicleDetail,
                      { color: theme.textMuted },
                    ]}
                  >
                    {[vehicle.brand, vehicle.model]
                      .filter(Boolean)
                      .join(" ") || "Motor"}
                  </Text>

                  {vehicle.plate_number ? (
                    <Text
                      style={[
                        styles.vehiclePlate,
                        { color: theme.textSecondary },
                      ]}
                    >
                      {vehicle.plate_number}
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

              <Pressable
                style={({ pressed }) => [
                  styles.archiveButton,
                  {
                    backgroundColor: theme.dangerSoft,
                    borderColor: theme.danger,
                  },
                  pressed && { opacity: 0.75 },
                ]}
                onPress={() => confirmArchive(vehicle)}
                disabled={archivingId !== null}
              >
                {archivingId === vehicle.id ? (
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
                        styles.archiveText,
                        { color: theme.danger },
                      ]}
                    >
                      Pindahkan ke Sampah
                    </Text>
                  </>
                )}
              </Pressable>
            </View>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingVertical: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    fontSize: 19,
    fontWeight: "800",
  },
  content: {
    padding: 20,
    paddingBottom: 40,
    gap: 14,
  },
  infoCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  infoText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 19,
  },
  vehicleCard: {
    padding: 15,
    borderRadius: 17,
    borderWidth: 1,
  },
  vehicleTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
  },
  vehicleIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  vehicleName: {
    fontSize: 15,
    fontWeight: "800",
  },
  vehicleDetail: {
    fontSize: 12,
    marginTop: 4,
  },
  vehiclePlate: {
    fontSize: 11,
    marginTop: 3,
    fontWeight: "700",
  },
  divider: {
    height: 1,
    marginVertical: 14,
  },
  archiveButton: {
    minHeight: 43,
    borderRadius: 11,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  archiveText: {
    fontSize: 12,
    fontWeight: "800",
  },
  empty: {
    alignItems: "center",
    paddingVertical: 55,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "800",
  },
  emptyText: {
    fontSize: 12,
    textAlign: "center",
  },
});
