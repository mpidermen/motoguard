import React from "react";
import {
  Modal,
  View,
  Text,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { IconName } from "../lib/security-events";
import { useAppTheme } from "../contexts/theme-context";

// Dialog konfirmasi bertema MotoGuard (mendukung Light & Dark Mode).
type Props = {
  visible: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  icon?: IconName;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

export default function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  cancelLabel = "Batal",
  icon = "trash-outline",
  destructive = true,
  loading = false,
  onConfirm,
  onCancel,
}: Props) {
  const { theme } = useAppTheme();
  const accent = destructive ? theme.danger : theme.primary;
  const accentBg = destructive ? theme.dangerSoft : theme.primarySoft;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {
        if (!loading) onCancel();
      }}
    >
      <View style={[styles.backdrop, { backgroundColor: theme.backdrop }]}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={() => {
            if (!loading) onCancel();
          }}
        />

        <View
          style={[
            styles.card,
            {
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          <View style={[styles.iconCircle, { backgroundColor: accentBg }]}>
            <Ionicons name={icon} size={28} color={accent} />
          </View>

          <Text style={[styles.title, { color: theme.text }]}>{title}</Text>
          <Text style={[styles.message, { color: theme.textSecondary }]}>
            {message}
          </Text>

          <View style={styles.buttonRow}>
            <Pressable
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: theme.surfaceAlt, borderWidth: 1, borderColor: theme.border },
                pressed && { opacity: 0.8 },
              ]}
              onPress={onCancel}
              disabled={loading}
            >
              <Text style={[styles.cancelText, { color: theme.text }]}>
                {cancelLabel}
              </Text>
            </Pressable>

            <Pressable
              style={({ pressed }) => [
                styles.button,
                { backgroundColor: accent },
                loading && { opacity: 0.75 },
                pressed && { opacity: 0.85 },
              ]}
              onPress={onConfirm}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.confirmText}>{confirmLabel}</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    borderRadius: 24,
    padding: 22,
    alignItems: "center",
    borderWidth: 1,
  },
  iconCircle: {
    width: 62,
    height: 62,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    fontSize: 18,
    fontWeight: "800",
    marginTop: 16,
    textAlign: "center",
  },
  message: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
    marginTop: 10,
  },
  buttonRow: { flexDirection: "row", gap: 10, marginTop: 22, width: "100%" },
  button: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelText: { fontWeight: "700", fontSize: 14 },
  confirmText: { color: "#FFFFFF", fontWeight: "800", fontSize: 14 },
});
