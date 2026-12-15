import { useSyncExternalStore } from "react";

// Penyimpan kecil (di memori) untuk kendaraan yang sedang dipilih,
// supaya tab Beranda, Peta, dan Riwayat memakai kendaraan yang sama.
let selectedId: string | null = null;
const listeners = new Set<() => void>();

export function getSelectedVehicleId(): string | null {
  return selectedId;
}

export function setSelectedVehicleId(id: string | null) {
  if (id === selectedId) return;
  selectedId = id;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSelectedVehicleId(): string | null {
  return useSyncExternalStore(subscribe, getSelectedVehicleId, getSelectedVehicleId);
}
