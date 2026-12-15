import React, { useEffect, useRef, useState } from "react";
import { View, Text, StyleSheet } from "react-native";
import { WebView as RNWebView } from "react-native-webview";
import { useAppTheme } from "../contexts/theme-context";

// react-native-webview v14 mendeklarasikan tipe props sebagai gabungan props
// iOS & Android & Windows yang saling bertabrakan, sehingga TypeScript
// menganggap semua props bertipe `never`. Kita deklarasikan sendiri props
// yang dipakai di sini agar tetap aman secara tipe.
type WebViewHandle = { injectJavaScript: (script: string) => void };

type WebViewMessage = { nativeEvent: { data: string } };

type SimpleWebViewProps = {
  ref?: React.Ref<WebViewHandle>;
  style?: object;
  originWhitelist?: string[];
  source: { html: string; baseUrl?: string };
  javaScriptEnabled?: boolean;
  domStorageEnabled?: boolean;
  onMessage?: (event: WebViewMessage) => void;
  onError?: () => void;
  setSupportMultipleWindows?: boolean;
  overScrollMode?: "always" | "content" | "never";
};

const WebView = RNWebView as unknown as React.ComponentType<SimpleWebViewProps>;

// Peta OpenStreetMap (gratis, tanpa API key) memakai Leaflet di dalam WebView.
// Membutuhkan koneksi internet untuk memuat Leaflet dan tile peta.

const LEAFLET_JS = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js";
const LEAFLET_CSS = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css";

const HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
<link rel="stylesheet" href="${LEAFLET_CSS}" />
<style>
  html, body, #map { height: 100%; margin: 0; padding: 0; background: #E5EAF1; transition: background 0.25s ease; }
  body.dark, body.dark #map { background: #0B1220; }
  body.dark .leaflet-tile-pane {
    filter: invert(100%) hue-rotate(180deg) brightness(93%) contrast(90%);
  }
  body.dark .leaflet-control-attribution {
    background: rgba(15, 23, 42, 0.82) !important;
    color: #94A3B8 !important;
  }
  body.dark .leaflet-control-attribution a { color: #60A5FA !important; }
  .pin-wrap { position: relative; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center; }
  .pin-pulse {
    position: absolute; width: 28px; height: 28px; border-radius: 50%;
    background: rgba(43, 107, 230, 0.28);
    animation: pulse 2s ease-out infinite;
  }
  .pin {
    position: relative;
    width: 20px; height: 20px; border-radius: 50%;
    background: #2B6BE6; border: 3px solid #FFFFFF;
    box-shadow: 0 2px 8px rgba(15, 31, 61, 0.45);
  }
  .pin.stale { background: #64748B; }
  @keyframes pulse {
    0% { transform: scale(0.8); opacity: 0.9; }
    100% { transform: scale(1.8); opacity: 0; }
  }
  .leaflet-control-attribution { font-size: 9px; }
</style>
</head>
<body>
<div id="map"></div>
<script src="${LEAFLET_JS}"></script>
<script>
  function post(msg) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(msg);
  }

  window.setDarkMode = function (dark) {
    if (dark) document.body.classList.add('dark');
    else document.body.classList.remove('dark');
  };

  if (typeof L === 'undefined') {
    post('error');
  } else {
    var map = L.map('map', { zoomControl: false }).setView([-2.5, 118], 4);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(map);

    var marker = null;
    var firstFix = true;

    function pinIcon(stale) {
      var pulse = stale ? '' : '<div class="pin-pulse"></div>';
      return L.divIcon({
        className: '',
        html: '<div class="pin-wrap">' + pulse + '<div class="pin' + (stale ? ' stale' : '') + '"></div></div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14]
      });
    }

    window.updateLocation = function (lat, lng, stale, recenter) {
      var pos = [lat, lng];
      if (!marker) {
        marker = L.marker(pos, { icon: pinIcon(stale) }).addTo(map);
      } else {
        marker.setLatLng(pos);
        marker.setIcon(pinIcon(stale));
      }
      if (firstFix) {
        map.setView(pos, 17);
        firstFix = false;
      } else if (recenter) {
        map.setView(pos, map.getZoom() < 15 ? 17 : map.getZoom(), { animate: true });
      }
    };

    // Dipanggil saat kendaraan belum punya lokasi: hapus marker, tampilkan
    // peta umum Indonesia (BUKAN lokasi kendaraan), dan zoom saat fix pertama.
    window.clearMarker = function () {
      if (marker) { map.removeLayer(marker); marker = null; }
      firstFix = true;
      map.setView([-2.5, 118], 4);
    };

    map.on('dragstart', function () { post('pan'); });
    post('ready');
  }
</script>
</body>
</html>`;

type Props = {
  // null = ESP32 belum mengirim lokasi: peta tampil tanpa marker.
  latitude: number | null;
  longitude: number | null;
  stale: boolean;
  // true: peta ikut berpindah mengikuti kendaraan saat lokasi baru masuk.
  follow: boolean;
  // Naikkan nilainya untuk memaksa peta memusatkan ke kendaraan sekarang.
  centerToken: number;
  onUserPan: () => void;
};

export default function OsmMap({
  latitude,
  longitude,
  stale,
  follow,
  centerToken,
  onUserPan,
}: Props) {
  const { theme, isDark } = useAppTheme();
  const webRef = useRef<WebViewHandle | null>(null);
  const lastTokenRef = useRef(centerToken);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!ready) return;
    webRef.current?.injectJavaScript(`window.setDarkMode(${isDark}); true;`);
  }, [ready, isDark]);

  useEffect(() => {
    if (!ready) return;

    if (
      latitude === null ||
      longitude === null ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude)
    ) {
      lastTokenRef.current = centerToken;
      webRef.current?.injectJavaScript("window.clearMarker(); true;");
      return;
    }

    const tokenChanged = lastTokenRef.current !== centerToken;
    lastTokenRef.current = centerToken;
    const recenter = follow || tokenChanged;

    webRef.current?.injectJavaScript(
      `window.updateLocation(${latitude}, ${longitude}, ${stale}, ${recenter}); true;`
    );
  }, [ready, latitude, longitude, stale, follow, centerToken]);

  function handleMessage(event: WebViewMessage) {
    const message = event.nativeEvent.data;
    if (message === "ready") setReady(true);
    else if (message === "pan") onUserPan();
    else if (message === "error") setFailed(true);
  }

  if (failed) {
    return (
      <View style={[styles.error, { backgroundColor: theme.surface }]}>
        <Text style={[styles.errorTitle, { color: theme.text }]}>
          Peta tidak dapat dimuat
        </Text>
        <Text style={[styles.errorText, { color: theme.textMuted }]}>
          Periksa koneksi internet kamu, lalu buka ulang halaman ini.
        </Text>
      </View>
    );
  }

  return (
    <WebView
      ref={webRef}
      style={[styles.web, { backgroundColor: theme.mapPlaceholder }]}
      originWhitelist={["*"]}
      // baseUrl memberi Referer pada permintaan tile (dibutuhkan OSM).
      source={{ html: HTML, baseUrl: "https://motoguard.local/" }}
      javaScriptEnabled
      domStorageEnabled
      onMessage={handleMessage}
      onError={() => setFailed(true)}
      setSupportMultipleWindows={false}
      overScrollMode="never"
    />
  );
}

const styles = StyleSheet.create({
  web: { flex: 1 },
  error: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  errorTitle: { fontSize: 15, fontWeight: "700" },
  errorText: {
    fontSize: 12,
    textAlign: "center",
    marginTop: 8,
    lineHeight: 18,
  },
});
