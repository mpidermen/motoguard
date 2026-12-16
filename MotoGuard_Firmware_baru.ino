/*
  MotoGuard Firmware - ESP32 Arduino Core 3.3.5
  Board: ESP32 DOIT DevKit V1

  Hardware:
    MPU6050: SDA 21, SCL 22
    NEO-6M:  TX -> GPIO16 (RX2), RX -> GPIO17 (TX2), VCC 3V3
    SIM800L: TX -> GPIO27 (ESP32 RX), RX -> GPIO26 (ESP32 TX)
    BOOT: GPIO0 (tahan 5 detik lalu lepas = buka portal, tekan 1x = tutup)

  IMPORTANT:
  - Set a NEW BOOTSTRAP_SECRET below. Do not reuse the secret previously posted.
  - Change SETUP_AP_PASSWORD to a unique password (minimum 8 characters).
  - SIM800L power must be a separate stable supply suitable for ~2A bursts.
  - Common GND between ESP32 and SIM800L.
  - SIM800L UART logic levels must be safe for ESP32 (ESP32 TX -> SIM800L RX
    may require level shifting depending on your module board).
  - PPP/SIM800L support is prepared using Arduino-ESP32 PPP.h. Test with an
    active SIM/data plan and local 2G/GPRS coverage before relying on it.
  - This source has not been compiled on your physical board in this environment.
*/

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <TinyGPSPlus.h>
#include <PPP.h>
#include <math.h>
#include <time.h>

// =====================================================
// 1. IDENTITAS DAN RAHASIA
// =====================================================

#define DEVICE_ID "MG-88bdea99-7e2d-477e-9434-730009a65fab"

// Masukkan BOOTSTRAP SECRET BARU dari Supabase di komputer sendiri.
// Jangan kirim secret ini ke chat atau unggah ke repositori publik.
#define BOOTSTRAP_SECRET "GfSxFaYr6im1at2NDuqe0chM480P-vglIVik9GJkkwQ"

// Ganti dengan password unik milik perangkat, minimal 8 karakter.
#define SETUP_AP_PASSWORD "11222333"

static const char SUPABASE_URL[] =
  "https://eemkflbbvsgcnrgguzqj.supabase.co";
static const char CLAIM_PATH[] = "/functions/v1/claim-device-token";
static const char DEVICE_API_PATH[] = "/functions/v1/device-api";

// Sertifikat Root CA yang sebelumnya digunakan.
static const char ROOT_CA[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
MIICCjCCAZGgAwIBAgIQbkepyIuUtui7OyrYorLBmTAKBggqhkjOPQQDAzBHMQsw
CQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEU
MBIGA1UEAxMLR1RTIFJvb3QgUjQwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAw
MDAwWjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZp
Y2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjQwdjAQBgcqhkjOPQIBBgUrgQQA
IgNiAATzdHOnaItgrkO4NcWBMHtLSZ37wWHO5t5GvWvVYRg1rkDdc/eJkTBa6zzu
hXyiQHY7qca4R9gq55KRanPpsXI5nymfopjTX15YhmUPoYRlBtHci8nHc8iMai/l
xKvRHYqjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNVHRMBAf8EBTADAQH/MB0GA1Ud
DgQWBBSATNbrdP9JNqPV2Py1PsVq8JQdjDAKBggqhkjOPQQDAwNnADBkAjBqUFJ0
CMRw3J5QdCHojXohw0+WbhXRIjVhLfoIN+4Zba3bssx9BzT1YBkstTTZbyACMANx
sbqjYAuG7ZoIapVon+Kz4ZNkfF6Tpt95LY2F45TPI11xzPKwTdb+mciUqXWi4w==
-----END CERTIFICATE-----
)EOF";

// =====================================================
// 2. PIN DAN PARAMETER
// =====================================================

static constexpr int MPU_ADDR = 0x68;
static constexpr int MPU_SDA = 21;
static constexpr int MPU_SCL = 22;

static constexpr int GPS_RX = 16;
static constexpr int GPS_TX = 17;
static constexpr uint32_t GPS_BAUD = 9600;

static constexpr int MODEM_TX = 26; // ESP32 TX -> SIM800L RX
static constexpr int MODEM_RX = 27; // ESP32 RX <- SIM800L TX
static constexpr uint32_t MODEM_BAUD = 115200;
static constexpr int BOOT_BUTTON_PIN = 0;

static constexpr double ANGLE_THRESHOLD = 15.0;
static constexpr uint32_t SUSPECT_DURATION = 60000UL;
static constexpr uint32_t CONFIRMATION_WINDOW = 600000UL;
static constexpr double GPS_MOVEMENT_THRESHOLD = 30.0;
static constexpr float VIBRATION_THRESHOLD = 5000.0f;
static constexpr uint32_t GPS_FIX_MAX_AGE = 5000UL;
static constexpr double GPS_MAX_HDOP = 5.0;

static constexpr uint32_t LOCATION_INTERVAL = 15000UL;
static constexpr uint32_t HEARTBEAT_INTERVAL = 30000UL;
static constexpr uint32_t COMMAND_INTERVAL = 5000UL;
static constexpr uint32_t WIFI_RETRY_INTERVAL = 10000UL;
static constexpr uint32_t TOKEN_RETRY_INTERVAL = 15000UL;
static constexpr uint32_t EVENT_RETRY_INTERVAL = 5000UL;
static constexpr uint32_t BOOT_HOLD_MS = 5000UL;
static constexpr uint32_t BOOT_DEBOUNCE_MS = 50UL;
static constexpr double GPS_FAR_THRESHOLD = 100.0;       // pasti dibawa pergi
static constexpr uint32_t GPS_MOVE_CONFIRM_MS = 5000UL;  // saring lompatan GPS
static constexpr size_t MAX_QUEUED_EVENTS = 10;
static constexpr uint32_t RECOVERY_STABLE_DURATION = 10000UL;
volatile bool httpRequestInProgress = false;
bool bootStateSyncPending = true;
// =====================================================
// 3. OBJEK GLOBAL
// =====================================================

Preferences prefs;
WiFiClientSecure tlsClient;
HTTPClient httpClient;
WebServer webServer(80);
DNSServer dnsServer;
TinyGPSPlus gps;
HardwareSerial gpsSerial(2);

String wifiSsid;
String wifiPassword;
String simApn = "internet";
String simPin = "";
String deviceToken;

bool portalActive = false;
bool portalRoutesReady = false;
bool modemStartRequested = false;
bool modemStartFinished = false;
bool modemStartOk = false;
bool pppConnected = false;
// Pemulihan PPP jika koneksi HTTP gagal berulang kali
volatile bool pppReconnectRequested = false;
uint8_t consecutiveHttpFailures = 0;

static constexpr uint8_t PPP_HTTP_FAILURE_LIMIT = 3;
static constexpr uint32_t PPP_RECONNECT_DELAY = 5000UL;

bool wifiWasConnected = false;
bool tokenClaimInProgress = false;
bool initialSecuritySyncPending = false;
bool pendingWifiConfig = false;
String candidateSsid;
String candidatePassword;
String previousSsid;
String previousPassword;
unsigned long pendingWifiStarted = 0;

unsigned long lastWifiAttempt = 0;
unsigned long lastTokenAttempt = 0;
unsigned long lastHeartbeat = 0;
unsigned long lastCommandCheck = 0;
unsigned long lastLocation = 0;
unsigned long lastEventFlush = 0;
unsigned long bootPressedAt = 0;
bool bootHoldHandled = false;
bool setupModeRequested = false;

unsigned long bootCompletedAt = 0;

static constexpr uint32_t PPP_BOOT_GRACE_MS = 8000UL;


String portalConfigStatus = "idle";

bool portalClosePending = false;
unsigned long portalCloseAt = 0;

static constexpr uint32_t PORTAL_CLOSE_DELAY = 3000UL;

enum UplinkType { UPLINK_NONE, UPLINK_WIFI, UPLINK_PPP };
UplinkType activeUplink = UPLINK_NONE;

enum SecurityState {
  DISARMED,
  ARMED,
  SUSPECT,
  GPS_STANDBY,
  TRACKING
};
SecurityState securityState = DISARMED;
bool manualTrackingEnabled = false;

const char* stateName(SecurityState s) {
  switch (s) {
    case DISARMED: return "DISARMED";
    case ARMED: return "ARMED";
    case SUSPECT: return "SUSPECT";
    case GPS_STANDBY: return "GPS_STANDBY";
    case TRACKING: return "TRACKING";
    default: return "DISARMED";
  }
}

float basePitch = 0, baseRoll = 0;
float previousMagnitude = 0;
bool baselineReady = false;
bool suspiciousAngle = false;
float currentPitch = 0, currentRoll = 0;

double gpsAnchorLatitude = 0;
double gpsAnchorLongitude = 0;
bool hasGpsAnchor = false;
bool gpsAnchorPending = false;
bool gpsBaselineMissingReported = false;
bool confirmationTimeoutReported = false;

unsigned long suspectStarted = 0;
unsigned long confirmationStarted = 0;
unsigned long lastVibration = 0;
unsigned long recoveryStarted = 0;
bool recoveryPending = false;

// =====================================================
// 4. PREFERENCES DAN ANTREAN EVENT OFFLINE
// =====================================================

void saveSecurityState() {
  prefs.putUChar("sec_state", (uint8_t)securityState);
  prefs.putBool("has_anchor", hasGpsAnchor);
  prefs.putDouble("anchor_lat", gpsAnchorLatitude);
  prefs.putDouble("anchor_lon", gpsAnchorLongitude);
}

void loadSecurityState() {
  uint8_t saved = prefs.getUChar("sec_state", (uint8_t)DISARMED);
  bool savedAnchor = prefs.getBool("has_anchor", false);

  // Jangan pernah memulihkan sebagai aman jika perangkat restart saat
  // sedang mencurigakan. Pulihkan ke GPS_STANDBY dan tunggu verifikasi.
  if (saved == (uint8_t)DISARMED) {
    securityState = DISARMED;
    hasGpsAnchor = false;
  } else if (saved == (uint8_t)TRACKING) {
    securityState = TRACKING;
    hasGpsAnchor = savedAnchor;
  } else {
    securityState = GPS_STANDBY;
    hasGpsAnchor = savedAnchor;
    confirmationStarted = millis();
  }

  gpsAnchorLatitude = prefs.getDouble("anchor_lat", 0.0);
  gpsAnchorLongitude = prefs.getDouble("anchor_lon", 0.0);
  gpsAnchorPending = false;
  suspiciousAngle = (securityState != DISARMED && securityState != ARMED);
  baselineReady = false;

  Serial.printf("[RECOVERY] State: %s\n", stateName(securityState));
}

bool enqueueEvent(const String& body) {
  String raw = prefs.getString("event_q", "[]");
  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, raw)) {
    doc.clear();
    doc.to<JsonArray>();
  }

  JsonArray arr = doc.as<JsonArray>();
  if (arr.size() >= MAX_QUEUED_EVENTS) {
    arr.remove(0); // antrean dibatasi agar NVS tidak membesar tanpa batas
  }
  arr.add(body);

  String updated;
  serializeJson(doc, updated);
  return prefs.putString("event_q", updated) > 0;
}

bool hasQueuedEvents() {
  String raw = prefs.getString("event_q", "[]");
  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, raw)) return false;
  return doc.as<JsonArray>().size() > 0;
}

// =====================================================
// 5. KONEKSI INTERNET DAN HTTPS
// =====================================================

bool internetAvailable() {
  if (WiFi.status() == WL_CONNECTED) {
    activeUplink = UPLINK_WIFI;
    return true;
  }
  if (PPP.hasIP()) {
    activeUplink = UPLINK_PPP;
    return true;
  }
  activeUplink = UPLINK_NONE;
  return false;
}



bool postRequest(const String& path, const String& body,
                 String& response, bool authenticated) {

  if (pppReconnectRequested &&
      WiFi.status() != WL_CONNECTED) {
    Serial.println("[HTTP] Menunggu proses reconnect PPP");
    return false;
  }

  response = "";

  if (!internetAvailable()) {
    Serial.println("[HTTP] Tidak ada uplink internet");
    return false;
  }

  UplinkType requestUplink = activeUplink;

  // Tandai bahwa HTTP sedang menggunakan koneksi.
  httpRequestInProgress = true;

  WiFiClientSecure client;
  client.setCACert(ROOT_CA);
  client.setHandshakeTimeout(15);

  HTTPClient http;
  String url = String(SUPABASE_URL) + path;

  if (!http.begin(client, url)) {
    Serial.println("[HTTP] Gagal memulai HTTPS");

    httpRequestInProgress = false;

    if (requestUplink == UPLINK_PPP &&
        WiFi.status() != WL_CONNECTED) {

      consecutiveHttpFailures++;

      if (consecutiveHttpFailures >= PPP_HTTP_FAILURE_LIMIT) {
        Serial.println("[PPP] Terlalu banyak kegagalan HTTPS");
        pppReconnectRequested = true;
      }
    }

    return false;
  }

  http.setConnectTimeout(8000);
  http.setTimeout(8000);
  http.addHeader("Content-Type", "application/json");

  // Authorization hanya digunakan untuk Device API.
  if (authenticated) {

    if (deviceToken.isEmpty()) {
      http.end();
      httpRequestInProgress = false;
      return false;
    }

    http.addHeader("Authorization", "Bearer " + deviceToken);
  }

  // =====================================================
  // KIRIM HTTP POST
  // =====================================================

  int code = http.POST(body);

  // =====================================================
  // PENANGANAN ERROR KONEKSI
  // =====================================================

  if (code < 0) {

    Serial.printf(
      "[HTTP] Error detail: %s\n",
      http.errorToString(code).c_str()
    );

    Serial.println("===== PPP DIAGNOSTIC =====");

    Serial.printf("PPP hasIP : %s\n",
                  PPP.hasIP() ? "YES" : "NO");

    Serial.printf("WiFi      : %s\n",
                  WiFi.status() == WL_CONNECTED
                    ? "CONNECTED"
                    : "DISCONNECTED");

    Serial.printf("HTTP Fail : %u\n",
                  consecutiveHttpFailures);

    Serial.printf("Free Heap : %u\n",
                  ESP.getFreeHeap());

    Serial.println("==========================");

    if (requestUplink == UPLINK_PPP &&
        WiFi.status() != WL_CONNECTED) {

      consecutiveHttpFailures++;

      Serial.printf(
        "[PPP] Kegagalan HTTP berturut-turut: %u/%u\n",
        consecutiveHttpFailures,
        PPP_HTTP_FAILURE_LIMIT
      );

      if (consecutiveHttpFailures >= PPP_HTTP_FAILURE_LIMIT) {
        Serial.println("[PPP] Meminta koneksi ulang SIM800L");
        pppReconnectRequested = true;
      }
    }

  } else {
    // HTTP mendapatkan respons dari server.
    // Termasuk ketika server mengembalikan 401, 403, atau 500.
    consecutiveHttpFailures = 0;
  }

  // =====================================================
  // BACA RESPONSE SERVER
  // =====================================================

  if (code > 0) {
    response = http.getString();
  }

  Serial.printf(
    "[HTTP] Status: %d via %s\n",
    code,
    requestUplink == UPLINK_WIFI ? "WiFi" :
    requestUplink == UPLINK_PPP ? "PPP" : "none"
  );

  // Tutup koneksi HTTP.
  http.end();

  // Lepaskan penanda setelah HTTP selesai dibersihkan.
  httpRequestInProgress = false;

  if (code < 200 || code >= 300) {
    if (response.length()) {
      Serial.println(response);
    }
  }

  // =====================================================
  // DETEKSI DEVICE TOKEN DICABUT / DEVICE DI-UNPAIR
  // =====================================================

  if (authenticated &&
      path.equals(DEVICE_API_PATH) &&
      code == 401) {

    Serial.println();
    Serial.println("[TOKEN] HTTP 401 diterima!");
    Serial.println("[TOKEN] Device token lama sudah tidak valid.");
    Serial.println("[TOKEN] Membersihkan sesi pemilik sebelumnya...");

    // 1. Hapus token dari RAM.
    deviceToken = "";

    // 2. Hapus token dari NVS.
    prefs.remove("device_token");

    // 3. Hapus antrean event pemilik sebelumnya.
    prefs.putString("event_q", "[]");

    // 4. Atur ulang waktu percobaan claim.
    lastTokenAttempt = millis();

    Serial.println("[TOKEN] Device token lama dihapus.");
    Serial.println("[TOKEN] Antrean event lama dikosongkan.");
    Serial.println("[TOKEN] DEVICE_ID tetap dipertahankan.");
    Serial.println("[TOKEN] Bootstrap secret tetap dipertahankan.");
    Serial.println("[TOKEN] Menunggu claim token berikutnya.");
    Serial.println();
  }

  return code >= 200 && code < 300;
}



bool claimDeviceToken() {
  if (!deviceToken.isEmpty()) return true;

  if (String(BOOTSTRAP_SECRET).startsWith("ISI_")) {
    Serial.println("[TOKEN] Isi BOOTSTRAP_SECRET baru di firmware");
    return false;
  }

  StaticJsonDocument<512> req;
  req["device_id"] = DEVICE_ID;
  req["bootstrap_secret"] = BOOTSTRAP_SECRET;

  String body, response;
  serializeJson(req, body);

  if (!postRequest(CLAIM_PATH, body, response, false)) {
    return false;
  }

  DynamicJsonDocument res(1024);

  if (deserializeJson(res, response)) {
    return false;
  }

  if (res["success"] != true) {
    return false;
  }

  String token = res["device_token"] | "";

  if (token.length() < 20) {
    return false;
  }

  deviceToken = token;
  prefs.putString("device_token", deviceToken);

  // Tandai bahwa status awal harus disinkronkan.
  initialSecuritySyncPending = true;

  Serial.println("[TOKEN] Device token tersimpan");
  Serial.println("[EVENT] Sinkronisasi status keamanan menunggu");

  return true;
}

bool sendDeviceJson(JsonDocument& doc) {
  String body, response;
  serializeJson(doc, body);
  return postRequest(DEVICE_API_PATH, body, response, true);
}

void queueSecurityEvent(const char* eventType, const char* description) {
  StaticJsonDocument<768> doc;
  doc["device_id"] = DEVICE_ID;
  doc["action"] = "security_event";
  doc["event_type"] = eventType;
  doc["security_state"] = stateName(securityState);
  doc["description"] = description;

  if (gps.location.isValid() && gps.location.age() < GPS_FIX_MAX_AGE) {
    doc["latitude"] = gps.location.lat();
    doc["longitude"] = gps.location.lng();
  }

  String body;
  serializeJson(doc, body);

  if (!portalActive && deviceToken.length() && internetAvailable()) {
    String response;
    if (postRequest(DEVICE_API_PATH, body, response, true)) {
      Serial.println("[EVENT] Terkirim langsung");
      return;
    }
  }

  
  // Jika token sudah dihapus karena HTTP 401,
  // jangan simpan event milik pemilik sebelumnya.
  if (deviceToken.isEmpty()) {
    Serial.println("[EVENT] Tidak disimpan karena device belum memiliki token.");
    return;
  }

  enqueueEvent(body);
  Serial.println("[EVENT] Disimpan di antrean offline");
}

void syncBootSecurityState() {
  if (!bootStateSyncPending) return;

  if (portalActive) return;

  // Tunggu sampai perangkat memiliki token.
  if (deviceToken.isEmpty()) return;

  Serial.println("[BOOT] Sinkronisasi status keamanan...");

  queueSecurityEvent(
    "SECURITY_STATE_SYNC",
    "Status keamanan terakhir saat ESP32 melakukan restart"
  );

  bootStateSyncPending = false;

  Serial.printf(
    "[BOOT] Status yang disinkronkan: %s\n",
    stateName(securityState)
  );
}

void syncInitialSecurityState() {
  if (!initialSecuritySyncPending) return;

  if (deviceToken.isEmpty()) return;

  if (portalActive) return;

  if (!internetAvailable()) return;

  Serial.println("[EVENT] Mengirim sinkronisasi status awal...");

  queueSecurityEvent(
    "SECURITY_STATE_SYNC",
    "Sinkronisasi status keamanan awal perangkat setelah pairing"
  );

  // Antrean event sudah ditangani oleh queueSecurityEvent().
  initialSecuritySyncPending = false;

  Serial.println("[EVENT] Sinkronisasi status awal diproses");
}


void flushEventQueue() {
  if (!deviceToken.length() || !internetAvailable()) return;
  if (millis() - lastEventFlush < EVENT_RETRY_INTERVAL) return;
  lastEventFlush = millis();

  String raw = prefs.getString("event_q", "[]");
  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, raw)) return;

  JsonArray arr = doc.as<JsonArray>();
  if (arr.size() == 0) return;

  String body = arr[0].as<String>();
  String response;
  if (postRequest(DEVICE_API_PATH, body, response, true)) {
    arr.remove(0);
    String updated;
    serializeJson(doc, updated);
    prefs.putString("event_q", updated);
    Serial.println("[EVENT] Satu event offline berhasil dikirim");
  }
}

// =====================================================
// 6. WIFI SETUP PORTAL
// =====================================================


String htmlPage(const String& message = "") {
  String page = R"HTML(
<!doctype html>
<html lang="id">
<head>
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta charset="utf-8">
<title>MotoGuard Setup</title>
<style>
body{font-family:Arial;background:#f3f4f6;margin:0;padding:20px;color:#111827}
main{max-width:440px;margin:25px auto;background:white;padding:22px;border-radius:16px;box-shadow:0 4px 20px #0001}
h2{margin-top:0}
label{display:block;margin:14px 0 6px;font-weight:bold}
input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #cbd5e1;border-radius:8px}
button{margin-top:18px;width:100%;padding:13px;background:#166534;color:white;border:0;border-radius:8px;font-weight:bold}
small{color:#64748b}
.msg{padding:12px;background:#eff6ff;border-radius:8px;margin:10px 0}
.success{background:#dcfce7;color:#166534}
.error{background:#fee2e2;color:#991b1b}
</style>
</head>
<body>
<main>
<h2>MotoGuard Setup</h2>
<p>Konfigurasi koneksi perangkat.</p>

<div id="status" class="msg">Masukkan jaringan Wi-Fi.</div>

<form id="wifiForm" method="POST" action="/save">
<label>Nama Wi-Fi (SSID)</label>
<input name="ssid" maxlength="64" required>

<label>Password Wi-Fi</label>
<input name="password" type="password" maxlength="64">

<label>APN kartu SIM (opsional)</label>
<input name="apn" maxlength="64" placeholder="internet">

<label>PIN kartu SIM (opsional)</label>
<input name="simpin" type="password" maxlength="8">

<button id="saveButton" type="submit">Simpan Konfigurasi</button>
</form>

<p><small>Setelah berhasil terhubung, hotspot konfigurasi akan otomatis dimatikan.</small></p>
<p><small>Alamat: 192.168.4.1</small></p>

<script>
const form = document.getElementById('wifiForm');
const statusBox = document.getElementById('status');
const saveButton = document.getElementById('saveButton');

form.addEventListener('submit', function() {
  statusBox.className = 'msg';
  statusBox.textContent = 'Sedang mencoba terhubung ke Wi-Fi...';
  saveButton.disabled = true;
  saveButton.textContent = 'Menghubungkan...';
});

let checking = false;

async function checkStatus() {
  if (checking) return;
  checking = true;

  try {
    const response = await fetch('/status', {cache: 'no-store'});
    const data = await response.json();

    if (data.status === 'success') {
      statusBox.className = 'msg success';
      statusBox.textContent =
        'Wi-Fi berhasil terhubung! Hotspot akan dimatikan, halaman ini boleh ditutup.';
      form.style.display = 'none';
      setTimeout(function(){ window.close(); }, 2000);  // tidak semua browser mengizinkan
    } 
    else if (data.status === 'failed') {
      statusBox.className = 'msg error';
      statusBox.textContent =
        'Gagal terhubung ke Wi-Fi. Periksa SSID dan password, lalu coba lagi.';
      saveButton.disabled = false;
      saveButton.textContent = 'Coba Lagi';
    }
    else if (data.status === 'connecting') {
      statusBox.className = 'msg';
      statusBox.textContent = 'Sedang menguji koneksi Wi-Fi...';
    }
  } catch (e) {
    // Koneksi halaman mungkin terputus ketika hotspot dimatikan.
  }

  checking = false;
}

setInterval(checkStatus, 1000);
</script>

</main>
</body>
</html>
)HTML";

  return page;
}



void startConfigPortal() {
  if (portalActive) {
    Serial.println("[PORTAL] Portal sudah aktif");
    setupModeRequested = true;
    return;
  }

  setupModeRequested = true;

  if (String(SETUP_AP_PASSWORD).length() < 8 ||
      String(SETUP_AP_PASSWORD) == "GANTI_PASSWORD_AP_INI") {
    Serial.println("[PORTAL] Password AP harus minimal 8 karakter!");
    return;
  }

  Serial.println("[PORTAL] Membuka konfigurasi HP");

  portalConfigStatus = "idle";
  portalClosePending = false;

  // Hentikan pencarian Wi-Fi lama supaya hotspot stabil.
  WiFi.setAutoReconnect(false);
  if (WiFi.status() != WL_CONNECTED) WiFi.disconnect(false, false);
  delay(100);
  WiFi.mode(WIFI_AP_STA);

  bool apStarted = WiFi.softAP(
    "MotoGuard-Setup",
    SETUP_AP_PASSWORD
  );

  delay(500);

  if (!apStarted) {
    Serial.println("[PORTAL ERROR] Hotspot gagal dibuat!");
    setupModeRequested = false;
    WiFi.setAutoReconnect(true);
    return;
  }

  IPAddress apIP = WiFi.softAPIP();

  Serial.println("[PORTAL] Hotspot berhasil dibuat");
  Serial.print("[PORTAL] SSID: ");
  Serial.println("MotoGuard-Setup");

  Serial.print("[PORTAL] IP Address: ");
  Serial.println(apIP);

  if (!portalRoutesReady) {
  webServer.on("/", HTTP_GET, []() {
    webServer.send(
      200,
      "text/html; charset=utf-8",
      htmlPage()
    );
  });

  webServer.on("/status", HTTP_GET, []() {
    StaticJsonDocument<128> doc;
    doc["status"] = portalConfigStatus;

    String response;
    serializeJson(doc, response);

    webServer.send(
      200,
      "application/json",
      response
    );
  });

  webServer.on("/save", HTTP_POST, []() {
    String newSsid = webServer.arg("ssid");
    String newPass = webServer.arg("password");
    String newApn = webServer.arg("apn");
    String newPin = webServer.arg("simpin");

    if (newSsid.isEmpty()) {
      webServer.send(
        400,
        "text/html; charset=utf-8",
        htmlPage("SSID tidak boleh kosong")
      );
      return;
    }

    previousSsid = wifiSsid;
    previousPassword = wifiPassword;

    candidateSsid = newSsid;
    candidatePassword = newPass;

    pendingWifiConfig = true;
    pendingWifiStarted = millis();
    portalConfigStatus = "connecting";
    portalClosePending = false;

    if (!newApn.isEmpty()) {
      simApn = newApn;
      prefs.putString("sim_apn", simApn);
    }

    simPin = newPin;
    prefs.putString("sim_pin", simPin);

    webServer.send(
      200,
      "text/html; charset=utf-8",
      htmlPage("Sedang menguji Wi-Fi baru...")
    );

    WiFi.disconnect(false, false);
    delay(200);

    WiFi.begin(
      candidateSsid.c_str(),
      candidatePassword.c_str()
    );

    Serial.println("[PORTAL] Menguji Wi-Fi baru");
  });

  webServer.onNotFound([]() {
    webServer.send(200, "text/html; charset=utf-8", htmlPage());
  });
  portalRoutesReady = true;
  }

  dnsServer.start(53, "*", apIP);

  webServer.begin();

  portalActive = true;

  Serial.print("[PORTAL] Hubungkan HP ke MotoGuard-Setup, buka ");
  Serial.println(apIP);
}


void stopConfigPortal() {
  if (!portalActive) return;
  webServer.stop();
  dnsServer.stop();
  WiFi.softAPdisconnect(true);  // HP otomatis terputus dari hotspot

  portalActive = false;
  setupModeRequested = false;
  portalClosePending = false;
  pendingWifiConfig = false;
  portalConfigStatus = "idle";
  WiFi.setAutoReconnect(true);

  // Batal atau gagal: kembali ke Wi-Fi tersimpan.
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.disconnect(false, false);
    delay(100);
    beginWifi();
  }
  Serial.println("[PORTAL] Ditutup");
}

void handlePortal() {
  if (!portalActive) return;
  dnsServer.processNextRequest();
  webServer.handleClient();
}

// =====================================================
// 7. WIFI DAN SIM800L PPP
// =====================================================

void beginWifi() {
  if (wifiSsid.isEmpty()) {
    Serial.println("[WIFI] Belum ada kredensial tersimpan");
    return;
  }

  WiFi.mode(portalActive ? WIFI_AP_STA : WIFI_STA);
  WiFi.begin(wifiSsid.c_str(), wifiPassword.c_str());
  lastWifiAttempt = millis();
  Serial.println("[WIFI] Mencoba koneksi tersimpan");
}


void startPppTask(void *parameter) {
  const unsigned long RETRY_DELAY = 15000;

  for (;;) {
    Serial.println("[PPP] Memulai koneksi SIM800L...");

    // Konfigurasi ulang modem setiap percobaan
    PPP.setApn(simApn.c_str());
    PPP.setPin("");

    bool pinsOk = PPP.setPins(
      MODEM_TX,
      MODEM_RX,
      -1,
      -1,
      ESP_MODEM_FLOW_CONTROL_NONE
    );

    if (!pinsOk) {
      Serial.println("[PPP] Gagal mengatur pin UART");
      modemStartOk = false;
      modemStartFinished = true;
      vTaskDelay(pdMS_TO_TICKS(RETRY_DELAY));
      continue;
    }

    bool started = PPP.begin(PPP_MODEM_SIM800, 1, MODEM_BAUD);

    if (!started) {
      Serial.println("[PPP] PPP.begin gagal");
      modemStartOk = false;
      modemStartFinished = true;

      // Bersihkan inisialisasi yang gagal sebelum mencoba lagi
      PPP.end();

      vTaskDelay(pdMS_TO_TICKS(RETRY_DELAY));
      continue;
    }

    // Tunggu SIM800L terdaftar ke jaringan
    Serial.println("[PPP] Menunggu jaringan GSM...");

    bool attached = false;
    unsigned long attachStart = millis();

    while (millis() - attachStart < 90000) {
      if (PPP.attached()) {
        attached = true;
        break;
      }

      vTaskDelay(pdMS_TO_TICKS(1000));
    }

    if (!attached) {
      Serial.println("[PPP] Gagal terdaftar ke jaringan GSM");

      PPP.end();

      modemStartOk = false;
      modemStartFinished = true;

      vTaskDelay(pdMS_TO_TICKS(RETRY_DELAY));
      continue;
    }

    Serial.println("[PPP] GSM terdaftar, mengaktifkan mode data...");

    if (!PPP.mode(ESP_MODEM_MODE_CMUX)) {
      Serial.println("[PPP] Gagal mengaktifkan mode CMUX");

      PPP.end();

      modemStartOk = false;
      modemStartFinished = true;

      vTaskDelay(pdMS_TO_TICKS(RETRY_DELAY));
      continue;
    }

    // Tunggu alamat IP
    Serial.println("[PPP] Menunggu alamat IP...");

    bool ipOk = false;
    unsigned long ipStart = millis();

    while (millis() - ipStart < 30000) {
      if (PPP.hasIP()) {
        ipOk = true;
        break;
      }

      vTaskDelay(pdMS_TO_TICKS(500));
    }

    if (!ipOk) {
      Serial.println("[PPP] Gagal mendapatkan alamat IP");

      PPP.end();

      modemStartOk = false;
      modemStartFinished = true;

      vTaskDelay(pdMS_TO_TICKS(RETRY_DELAY));
      continue;
    }

    // Koneksi berhasil
    modemStartOk = true;
    modemStartFinished = true;

    Serial.println("[PPP] Koneksi internet berhasil!");
    Serial.print("[PPP] IP Address: ");
    Serial.println(PPP.localIP());
    // Beri waktu agar koneksi data dan routing stabil.
    Serial.println("[PPP] Menunggu stabilisasi koneksi...");
    vTaskDelay(pdMS_TO_TICKS(3000));

    
    // Pantau IP dan permintaan reconnect dari fungsi HTTP.
    while (PPP.hasIP() && !pppReconnectRequested) {
      vTaskDelay(pdMS_TO_TICKS(1000));
    }

    if (pppReconnectRequested) {
      Serial.println("[PPP] Reconnect diminta oleh HTTP");
    } else {
      Serial.println("[PPP] Koneksi PPP terputus");
    }

    Serial.println("[PPP] Membersihkan koneksi lama...");

    modemStartOk = false;
    modemStartFinished = false;

    Serial.println("[PPP] Menunggu HTTP selesai...");

    unsigned long waitStart = millis();

    while (httpRequestInProgress &&
          millis() - waitStart < 15000UL) {
      vTaskDelay(pdMS_TO_TICKS(100));
    }

    if (httpRequestInProgress) {
      Serial.println("[PPP] PERINGATAN: HTTP masih berjalan!");
    } else {
      Serial.println("[PPP] HTTP sudah selesai");
    }

    // Hentikan koneksi lama sebelum memulai ulang.
    PPP.end();

    pppConnected = false;
    pppReconnectRequested = false;
    consecutiveHttpFailures = 0;

    Serial.println("[PPP] Menunggu sebelum koneksi ulang...");

    vTaskDelay(pdMS_TO_TICKS(PPP_RECONNECT_DELAY));
  }
}



void requestPppStart() {
  if (modemStartRequested) return;

  modemStartRequested = true;
  modemStartFinished = false;
  modemStartOk = false;

  BaseType_t result = xTaskCreatePinnedToCore(
    startPppTask,
    "PPP_Start",
    8192,
    NULL,
    1,
    NULL,
    0
  );

  if (result != pdPASS) {
    Serial.println("[PPP] Gagal membuat task!");
    modemStartRequested = false;
    modemStartFinished = true;
    modemStartOk = false;
  }
}



void manageUplink() {
  bool wifiUp = WiFi.status() == WL_CONNECTED;
  bool pppUp = PPP.hasIP();

  // ==========================================
  // HASIL PENGUJIAN WIFI BARU
  // ==========================================

  if (pendingWifiConfig && wifiUp && WiFi.SSID() == candidateSsid) {

    wifiSsid = candidateSsid;
    wifiPassword = candidatePassword;

    prefs.putString("wifi_ssid", wifiSsid);
    prefs.putString("wifi_pass", wifiPassword);

    pendingWifiConfig = false;
    portalConfigStatus = "success";

    portalClosePending = true;
    portalCloseAt = millis();

    Serial.println("[WIFI] Wi-Fi baru berhasil!");
    Serial.println("[WIFI] Konfigurasi tersimpan");
    Serial.println("[PORTAL] Hotspot akan dimatikan dalam 3 detik");
  }

  // ==========================================
  // WIFI BARU GAGAL
  // ==========================================

  if (pendingWifiConfig &&
      !wifiUp &&
      millis() - pendingWifiStarted >= 20000UL) {

    pendingWifiConfig = false;
    portalConfigStatus = "failed";

    Serial.println("[WIFI] Wi-Fi baru gagal");
    Serial.println("[WIFI] Mengembalikan konfigurasi sebelumnya");

    wifiSsid = previousSsid;
    wifiPassword = previousPassword;

    // Jangan sambung ulang dulu, agar hotspot tetap stabil.
    WiFi.disconnect(false, false);
  }

  // ==========================================
  // WIFI TERHUBUNG
  // ==========================================

  if (wifiUp) {
    activeUplink = UPLINK_WIFI;

    if (!wifiWasConnected) {
      wifiWasConnected = true;

      Serial.print("[WIFI] Terhubung, IP: ");
      Serial.println(WiFi.localIP());

      configTime(0, 0, "pool.ntp.org", "time.google.com");
    }

    return;
  }

  if (wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println("[WIFI] Koneksi terputus");
  }

  // ==========================================
  // FALLBACK SIM800L
  // ==========================================

  if (pppUp) {
    activeUplink = UPLINK_PPP;
    pppConnected = true;
    return;
  }

  activeUplink = UPLINK_NONE;
  pppConnected = false;

  if (!portalActive &&
      !pppUp &&
      !modemStartRequested &&
      wifiSsid.length() &&
      millis() - lastWifiAttempt >= WIFI_RETRY_INTERVAL) {

    lastWifiAttempt = millis();
    WiFi.reconnect();
  }

  bool bootGraceFinished =
    millis() - bootCompletedAt >= PPP_BOOT_GRACE_MS;

  if (bootGraceFinished &&
      !setupModeRequested &&
      !portalActive &&
      !modemStartRequested &&
      simApn.length()) {

    Serial.println("[PPP] WiFi tidak tersedia, mencoba SIM800L");
    requestPppStart();
  }
}


void processPortalShutdown() {
  if (!portalClosePending) return;

  if (millis() - portalCloseAt >= PORTAL_CLOSE_DELAY) {
    portalClosePending = false;

    Serial.println("[PORTAL] Waktu notifikasi selesai");
    Serial.println("[PORTAL] Mematikan hotspot konfigurasi");

    stopConfigPortal();
  }
}

// =====================================================
// 8. GPS
// =====================================================

void readGPS() {
  while (gpsSerial.available()) gps.encode(gpsSerial.read());
}

bool gpsFixIsFresh() {
  if (!gps.location.isValid()) return false;
  if (gps.location.age() >= GPS_FIX_MAX_AGE) return false;
  if (gps.hdop.isValid() && gps.hdop.hdop() > GPS_MAX_HDOP) return false;
  return true;
}

double calculateDistance(double lat1, double lon1, double lat2, double lon2) {
  const double R = 6371000.0;
  double dLat = radians(lat2 - lat1);
  double dLon = radians(lon2 - lon1);
  double a = sin(dLat / 2) * sin(dLat / 2) +
             cos(radians(lat1)) * cos(radians(lat2)) *
             sin(dLon / 2) * sin(dLon / 2);
  double c = 2 * atan2(sqrt(a), sqrt(1 - a));
  return R * c;
}


void sendLocation(const char* source) {

  // Baca dahulu data GPS yang mungkin masuk ketika HTTP sebelumnya berjalan.
  readGPS();

  if (!gps.location.isValid()) {
    Serial.println("[GPS] GAGAL: Lokasi belum valid");
    return;
  }

  unsigned long fixAge = gps.location.age();

  if (fixAge >= GPS_FIX_MAX_AGE) {
    Serial.printf(
      "[GPS] GAGAL: Fix kedaluwarsa, umur %lu ms (batas %lu ms)\n",
      fixAge,
      (unsigned long)GPS_FIX_MAX_AGE
    );
    return;
  }

  if (gps.hdop.isValid() && gps.hdop.hdop() > GPS_MAX_HDOP) {
    Serial.printf(
      "[GPS] GAGAL: HDOP terlalu tinggi: %.2f\n",
      gps.hdop.hdop()
    );
    return;
  }

  if (!deviceToken.length()) {
    Serial.println("[GPS] GAGAL: Device token kosong");
    return;
  }

  if (!internetAvailable()) {
    Serial.println("[GPS] GAGAL: Internet tidak tersedia");
    return;
  }

  double latitude = gps.location.lat();
  double longitude = gps.location.lng();

  StaticJsonDocument<512> doc;

  doc["device_id"] = DEVICE_ID;
  doc["action"] = "location";
  doc["source"] = source;
  doc["latitude"] = latitude;
  doc["longitude"] = longitude;

  if (gps.hdop.isValid()) {
    doc["accuracy"] = gps.hdop.hdop() * 5.0;
  }

  if (gps.speed.isValid()) {
    doc["speed"] = gps.speed.kmph();
  }

  if (gps.altitude.isValid()) {
    doc["altitude"] = gps.altitude.meters();
  }

  Serial.printf(
    "[GPS] Mengirim koordinat: %.6f, %.6f | Umur fix: %lu ms\n",
    latitude,
    longitude,
    fixAge
  );

  bool success = sendDeviceJson(doc);

  if (success) {
    Serial.println("[GPS] Lokasi berhasil terkirim ke server");
  } else {
    Serial.println("[GPS] GAGAL mengirim lokasi ke server");
  }
}


// Selama belum ada titik awal, terus dicari (ARMED, SUSPECT, GPS_STANDBY).
void acquireGpsAnchor() {
  if (hasGpsAnchor) return;
  if (securityState == DISARMED || securityState == TRACKING) return;
  if (!gpsFixIsFresh()) return;

  gpsAnchorLatitude = gps.location.lat();
  gpsAnchorLongitude = gps.location.lng();
  hasGpsAnchor = true;
  gpsAnchorPending = false;
  saveSecurityState();

  Serial.println("[GPS] Titik awal tersimpan");
}

// -1 berarti jarak belum bisa dihitung.
double distanceFromAnchor() {
  if (!hasGpsAnchor || !gpsFixIsFresh()) return -1.0;
  return calculateDistance(gpsAnchorLatitude, gpsAnchorLongitude,
                           gps.location.lat(), gps.location.lng());
}

// =====================================================
// 9. MPU6050
// =====================================================

bool readMPU(float& pitch, float& roll, float& magnitude) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDR, 6) != 6) return false;

  int16_t axRaw = (Wire.read() << 8) | Wire.read();
  int16_t ayRaw = (Wire.read() << 8) | Wire.read();
  int16_t azRaw = (Wire.read() << 8) | Wire.read();

  float ax = axRaw / 16384.0f;
  float ay = ayRaw / 16384.0f;
  float az = azRaw / 16384.0f;

  magnitude = sqrtf(ax * ax + ay * ay + az * az);
  pitch = atan2f(ay, sqrtf(ax * ax + az * az)) * 180.0f / PI;
  roll = atan2f(-ax, az) * 180.0f / PI;
  return true;
}

// =====================================================
// 10. STATUS KEAMANAN DAN EVENT
// =====================================================

void armSecurity() {
  if (securityState != DISARMED) return;
  

  securityState = ARMED;
  baselineReady = false;
  suspiciousAngle = false;
  suspectStarted = 0;
  confirmationStarted = 0;
  lastVibration = 0;
  recoveryStarted = 0;
  recoveryPending = false;
  hasGpsAnchor = false;
  gpsAnchorLatitude = 0;
  gpsAnchorLongitude = 0;
  gpsAnchorPending = true;

  gpsBaselineMissingReported = false;
  confirmationTimeoutReported = false;

  saveSecurityState();
  Serial.println("[SECURITY] ARMED - mencari titik awal GPS");
  queueSecurityEvent("SECURITY_ARMED",
                     "Keamanan motor diaktifkan, GPS mencari titik awal");
}

void disarmSecurity() {
  securityState = DISARMED;
  suspiciousAngle = false;
  baselineReady = false;
  suspectStarted = 0;
  confirmationStarted = 0;
  lastVibration = 0;
  recoveryStarted = 0;
  recoveryPending = false;

  hasGpsAnchor = false;
  gpsAnchorPending = false;
  gpsBaselineMissingReported = false;
  confirmationTimeoutReported = false;

  saveSecurityState();
  Serial.println("[SECURITY] DISARMED");
  queueSecurityEvent("SECURITY_DISARMED",
                     "Keamanan motor dinonaktifkan");
}

void setManualTracking(bool enabled) {
  manualTrackingEnabled = enabled;
  prefs.putBool("manual_track", manualTrackingEnabled);

  if (manualTrackingEnabled) {
    // Agar pengiriman lokasi pertama setelah diaktifkan tidak menunggu 1 interval penuh.
    lastLocation = 0;
  }

  Serial.printf(
    "[GPS] Pelacakan manual %s (keamanan tetap: %s)\n",
    manualTrackingEnabled ? "AKTIF" : "NONAKTIF",
    stateName(securityState)
  );
}

void activateTracking() {
  if (securityState == TRACKING) return;
  securityState = TRACKING;
  gpsAnchorPending = false;
  saveSecurityState();

  Serial.println("[SECURITY] TRACKING AKTIF");
  queueSecurityEvent("THEFT_DETECTED",
                     "Indikasi pencurian terkonfirmasi melalui perpindahan GPS");
}

void clearSuspicion(const char* description) {
  securityState = ARMED;
  suspiciousAngle = false;
  suspectStarted = 0;
  confirmationStarted = 0;
  lastVibration = 0;

  recoveryStarted = 0;
  recoveryPending = false;

  gpsBaselineMissingReported = false;
  confirmationTimeoutReported = false;

  saveSecurityState();

  Serial.println("[SECURITY] SUSPICION CLEARED");
  Serial.println("[SECURITY] Motor stabil, kembali ARMED");

  queueSecurityEvent("SUSPICION_CLEARED", description);
}


void processSecurity() {
  if (securityState == DISARMED || securityState == TRACKING) return;

  float pitch, roll, magnitude;
  if (!readMPU(pitch, roll, magnitude)) return;

  currentPitch = pitch;
  currentRoll = roll;

  if (!baselineReady) {
    basePitch = pitch;
    baseRoll = roll;
    previousMagnitude = magnitude;
    baselineReady = true;
    Serial.println("[MPU] Baseline orientasi tersimpan");
    return;
  }

  unsigned long now = millis();

  // ==========================================
  // DETEKSI GETARAN MPU6050
  // ==========================================

  float vibration = fabsf(magnitude - previousMagnitude) * 10000.0f;
  previousMagnitude = magnitude;

  if (vibration > VIBRATION_THRESHOLD) {
    lastVibration = now;
    Serial.println("[MPU] Getaran terdeteksi");
  }

  // ==========================================
  // DETEKSI PERUBAHAN KEMIRINGAN
  // ==========================================

  float dPitch = fabsf(pitch - basePitch);
  float dRoll = fabsf(roll - baseRoll);
  if (dRoll > 180.0f) dRoll = 360.0f - dRoll;
  float tilt = fmaxf(dPitch, dRoll);

  // Histeresis: miring di atas 15 derajat, normal lagi di bawah 10.
  static bool angleChanged = false;
  if (tilt > ANGLE_THRESHOLD) angleChanged = true;
  else if (tilt < ANGLE_THRESHOLD - 5.0) angleChanged = false;

  // ==========================================
  // PERPINDAHAN GPS (harus bertahan 5 detik)
  // ==========================================

  double distance = distanceFromAnchor();
  static unsigned long movedSince = 0;
  static unsigned long farSince = 0;

  if (distance < GPS_MOVEMENT_THRESHOLD) movedSince = 0;
  else if (movedSince == 0) movedSince = now;

  if (distance < GPS_FAR_THRESHOLD) farSince = 0;
  else if (farSince == 0) farSince = now;

  bool movedAway = movedSince != 0 && now - movedSince >= GPS_MOVE_CONFIRM_MS;
  bool farAway = farSince != 0 && now - farSince >= GPS_MOVE_CONFIRM_MS;

  // Dibawa jauh: langsung lacak, miring/getaran tidak diperlukan.
  if (farAway) {
    activateTracking();
    return;
  }

  // Diangkut tanpa miring: mulai verifikasi.
  if ((securityState == ARMED || securityState == SUSPECT) && movedAway) {
    securityState = GPS_STANDBY;
    suspiciousAngle = true;
    confirmationStarted = now;
    lastVibration = 0;
    recoveryStarted = 0;
    recoveryPending = false;
    saveSecurityState();

    Serial.println("[SECURITY] Motor berpindah, GPS_STANDBY");
    queueSecurityEvent("GPS_STANDBY",
                       "Motor berpindah lebih dari 30 meter dari titik awal");
    return;
  }

  // true hanya jika ada fix GPS dan motor masih dekat titik awal.
  bool gpsAtAnchor = distance >= 0 && distance < GPS_MOVEMENT_THRESHOLD;

  // ==========================================
  // ARMED -> SUSPECT
  // ==========================================

  if (securityState == ARMED && angleChanged) {
    securityState = SUSPECT;
    suspiciousAngle = true;
    suspectStarted = now;

    recoveryStarted = 0;
    recoveryPending = false;

    gpsBaselineMissingReported = false;
    confirmationTimeoutReported = false;

    saveSecurityState();

    Serial.println("[SECURITY] SUSPECT");
    queueSecurityEvent(
      "SUSPICIOUS_POSITION",
      "Perubahan posisi atau kemiringan motor terdeteksi"
    );

    return;
  }

  // ==========================================
  // SUSPECT: VERIFIKASI PEMULIHAN 10 DETIK
  // ==========================================

  if (securityState == SUSPECT) {

    // Tegak DAN GPS membuktikan masih di titik awal
    if (!angleChanged && gpsAtAnchor) {

      if (!recoveryPending) {
        recoveryPending = true;
        recoveryStarted = now;

        Serial.println("[SECURITY] Motor kembali ke posisi awal");
        Serial.println("[SECURITY] Verifikasi stabilitas 10 detik");
      }

      // Harus stabil selama 10 detik
      if (now - recoveryStarted >= RECOVERY_STABLE_DURATION) {
        clearSuspicion(
          "Motor kembali ke posisi awal dan stabil selama 10 detik"
        );
      }

      return;
    }

    // Miring lagi atau GPS belum membuktikan aman
    if (recoveryPending) {
      recoveryPending = false;
      recoveryStarted = 0;

      Serial.println("[SECURITY] Belum bisa dipastikan aman");
      Serial.println("[SECURITY] Timer pemulihan dibatalkan");
    }

    // 60 detik belum terbukti aman
    if (now - suspectStarted >= SUSPECT_DURATION) {

      securityState = GPS_STANDBY;
      confirmationStarted = now;
      confirmationTimeoutReported = false;
      lastVibration = 0;

      saveSecurityState();

      Serial.println("[SECURITY] GPS_STANDBY");
      Serial.println("[SECURITY] Memulai verifikasi GPS + getaran");

      queueSecurityEvent(
        "GPS_STANDBY",
        "Belum terbukti aman setelah 60 detik; GPS dan getaran mulai diverifikasi"
      );
    }

    return;
  }

  // ==========================================
  // GPS_STANDBY: VERIFIKASI PENCURIAN
  // ==========================================

  if (securityState == GPS_STANDBY) {

    // ----------------------------------------
    // A. Periksa apakah motor kembali normal
    // ----------------------------------------

    if (!angleChanged && gpsAtAnchor) {

      if (!recoveryPending) {
        recoveryPending = true;
        recoveryStarted = now;

        Serial.println("[SECURITY] Posisi motor kembali normal");
        Serial.println("[SECURITY] Verifikasi stabilitas 10 detik");
      }

      if (now - recoveryStarted >= RECOVERY_STABLE_DURATION) {
        clearSuspicion(
          "Motor kembali ke posisi awal dan stabil selama 10 detik saat GPS_STANDBY"
        );
        return;
      }

    } else {

      // Jika miring lagi, timer pemulihan dibatalkan
      if (recoveryPending) {
        recoveryPending = false;
        recoveryStarted = 0;

        Serial.println("[SECURITY] Belum bisa dipastikan aman");
        Serial.println("[SECURITY] Timer pemulihan dibatalkan");
      }
    }

    // ----------------------------------------
    // B. Periksa ketersediaan GPS
    // ----------------------------------------

    if (!gpsFixIsFresh()) {
      // Jangan menggunakan koordinat GPS lama.
      // Sensor MPU tetap bekerja meskipun GPS belum mendapat fix.
    } else if (!hasGpsAnchor) {

      if (!gpsBaselineMissingReported) {
        gpsBaselineMissingReported = true;

        Serial.println("[GPS] Tidak ada titik awal untuk pembanding");

        queueSecurityEvent(
          "GPS_BASELINE_UNAVAILABLE",
          "GPS belum memiliki titik awal yang tersimpan; perpindahan belum bisa diverifikasi"
        );
      }

    } else {

      // --------------------------------------
      // C. Bandingkan posisi GPS
      // --------------------------------------

      static unsigned long lastDistanceLog = 0;
      if (now - lastDistanceLog >= 2000UL) {
        lastDistanceLog = now;
        Serial.printf("[GPS] Jarak dari titik awal: %.1f meter\n", distance);
      }

      // --------------------------------------
      // D. Periksa getaran selama konfirmasi
      // --------------------------------------

      bool vibrationConfirmed =
        lastVibration > 0 &&
        (long)(lastVibration - confirmationStarted) >= 0 &&
        now - lastVibration <= CONFIRMATION_WINDOW;

      // --------------------------------------
      // E. GPS + getaran harus terpenuhi
      // --------------------------------------

      if (movedAway && vibrationConfirmed) {

        Serial.println("[SECURITY] GPS + GETARAN TERKONFIRMASI");
        Serial.println("[SECURITY] Indikasi pencurian terdeteksi");

        activateTracking();
        return;
      }

    }

    // ----------------------------------------
    // F. Batas waktu verifikasi 10 menit
    // ----------------------------------------

    if (now - confirmationStarted >= CONFIRMATION_WINDOW) {

      Serial.println("[SECURITY] Evaluasi konfirmasi 10 menit selesai");

      if (!angleChanged && gpsAtAnchor) {
        // Normalnya sudah ditangani timer pemulihan di atas.
        // Pemeriksaan tambahan untuk menjaga keamanan logika.
        if (!recoveryPending) {
          recoveryPending = true;
          recoveryStarted = now;
        }
      } else {

        Serial.println(
          "[SECURITY] Belum aman, tetap dalam GPS_STANDBY"
        );

        queueSecurityEvent(
          "VERIFICATION_TIMEOUT",
          "Tidak ada kombinasi perpindahan GPS dan getaran selama 10 menit; perangkat tetap memantau"
        );

        // Mulai jendela evaluasi 10 menit berikutnya
        confirmationStarted = now;
        lastVibration = 0;
        confirmationTimeoutReported = false;
      }
    }

    return;
  }
}


// =====================================================
// 11. COMMAND DARI SUPABASE
// =====================================================

void acknowledgeCommand(const String& id, bool success) {
  StaticJsonDocument<256> doc;
  doc["device_id"] = DEVICE_ID;
  doc["action"] = "ack_command";
  doc["command_id"] = id;
  doc["success"] = success;
  sendDeviceJson(doc);
}

void checkCommands() {
  StaticJsonDocument<256> req;
  req["device_id"] = DEVICE_ID;
  req["action"] = "get_commands";
  String body, response;
  serializeJson(req, body);

  if (!postRequest(DEVICE_API_PATH, body, response, true)) return;

  DynamicJsonDocument res(8192);
  if (deserializeJson(res, response)) {
    Serial.println("[COMMAND] JSON tidak valid");
    return;
  }

  JsonArray commands = res["commands"].as<JsonArray>();
  for (JsonObject cmd : commands) {
    String id = cmd["id"] | "";
    String type = cmd["command_type"] | "";
    if (id.isEmpty()) continue;

    bool executed = false;
    if (type == "ARM") {
      armSecurity();
      executed = true;
    } else if (type == "DISARM") {
      disarmSecurity();
      executed = true;
    } else if (type == "ENABLE_MANUAL_TRACKING") {
      setManualTracking(true);
      executed = true;
    } else if (type == "DISABLE_MANUAL_TRACKING") {
      setManualTracking(false);
      executed = true;
    } else {
      Serial.printf("[COMMAND] Tidak dikenal: %s\n", type.c_str());
    }

    acknowledgeCommand(id, executed);
  }
}

void sendHeartbeat() {
  StaticJsonDocument<320> doc;
  doc["device_id"] = DEVICE_ID;
  doc["action"] = "heartbeat";
  doc["manual_tracking"] = manualTrackingEnabled;
  doc["gps_fix"] = gpsFixIsFresh();
  doc["security_state"] = stateName(securityState);
  sendDeviceJson(doc);
}

// =====================================================
// 12. TOMBOL BOOT
// =====================================================


void handleBootButton() {
  static bool lastPressed = false;
  bool pressed = (digitalRead(BOOT_BUTTON_PIN) == LOW);

  if (pressed && !lastPressed) {
    bootPressedAt = millis();
    bootHoldHandled = false;
  }

  if (pressed && !bootHoldHandled && !portalActive &&
      millis() - bootPressedAt >= BOOT_HOLD_MS) {
    bootHoldHandled = true;
    Serial.println("[BOOT] 5 detik tercapai, lepas tombol");
  }

  if (!pressed && lastPressed) {
    unsigned long held = millis() - bootPressedAt;

    if (portalActive) {
      if (held >= BOOT_DEBOUNCE_MS) {
        Serial.println("[BOOT] Konfigurasi dibatalkan");
        stopConfigPortal();
      }
    } else if (held >= BOOT_HOLD_MS) {
      startConfigPortal();
    }
  }

  lastPressed = pressed;
}

// =====================================================
// 13. SETUP DAN LOOP
// =====================================================

void setup() {
  Serial.begin(115200);
  delay(800);

  Serial.println();
  Serial.println("==================================");
  Serial.println("       MOTOGUARD - CORE 3.3.5");
  Serial.println("==================================");

  pinMode(BOOT_BUTTON_PIN, INPUT_PULLUP);

  prefs.begin("motoguard", false);

  wifiSsid = prefs.getString("wifi_ssid", "");
  wifiPassword = prefs.getString("wifi_pass", "");
  simApn = prefs.getString("sim_apn", "internet");
  simPin = prefs.getString("sim_pin", "");
  deviceToken = prefs.getString("device_token", "");

  loadSecurityState();
  manualTrackingEnabled = prefs.getBool("manual_track", false);
  Serial.printf("[GPS] Pelacakan manual tersimpan: %s\n",
                manualTrackingEnabled ? "AKTIF" : "NONAKTIF");

  Wire.begin(MPU_SDA, MPU_SCL);
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x6B);
  Wire.write(0x00);
  byte mpuResult = Wire.endTransmission();
  Serial.println(mpuResult == 0
    ? "[MPU] Komunikasi I2C terdeteksi"
    : "[MPU] Tidak merespons - periksa kabel");

  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX, GPS_TX);
  Serial.println("[GPS] UART2 aktif");

  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);

  if (wifiSsid.isEmpty()) {
    Serial.println("[SETUP] Belum ada Wi-Fi; membuka portal konfigurasi");
    startConfigPortal();
  } else {
    beginWifi();
  }

  // Bila perangkat sebelumnya dalam status aman DISARMED, modem tidak
  // perlu segera dinyalakan. PPP akan dicoba saat uplink Wi-Fi gagal.
  bootCompletedAt = millis();

  Serial.println("[SYSTEM] Setup selesai");
  Serial.println("[SYSTEM] Menunggu 8 detik sebelum mencoba SIM800L");
}

void loop() {
  unsigned long now = millis();

  // Bagian lokal selalu dijalankan, tidak bergantung pada internet.
  handleBootButton();
  handlePortal();
  readGPS();
  acquireGpsAnchor();
  processSecurity();

  // Pengelolaan koneksi tidak boleh menghentikan sensor.
  manageUplink();
  processPortalShutdown();

  // Klaim token jika tersedia koneksi internet.
  if (!portalActive && deviceToken.isEmpty() && internetAvailable() &&
      now - lastTokenAttempt >= TOKEN_RETRY_INTERVAL) {
    lastTokenAttempt = now;
    claimDeviceToken();
  }
  if (!portalActive && !deviceToken.isEmpty()) {
    syncBootSecurityState();
  }

  // Hanya jalankan API ketika token sudah ada.
  
  // Hanya jalankan API ketika token sudah ada.
  if (!portalActive && !deviceToken.isEmpty() && internetAvailable()) {
    syncInitialSecurityState();

    // ==========================================
    // 1. PRIORITASKAN PENGIRIMAN GPS
    // ==========================================

    unsigned long apiNow = millis();
    bool securityNeedsGps = (securityState != DISARMED);
    bool shouldSendLocation = securityNeedsGps || manualTrackingEnabled;

    if (shouldSendLocation &&
        apiNow - lastLocation >= LOCATION_INTERVAL) {

      lastLocation = apiNow;

      // GPS dikirim sebelum request API lainnya.
      // Keamanan selalu diprioritaskan ('gps'); mode manual saat DISARMED memakai 'manual'.
      sendLocation(securityNeedsGps ? "gps" : "manual");
    }

    // ==========================================
    // 2. CEK PERINTAH
    // ==========================================

    apiNow = millis();

    if (apiNow - lastCommandCheck >= COMMAND_INTERVAL) {
      lastCommandCheck = apiNow;
      checkCommands();
    }

    // ==========================================
    // 3. HEARTBEAT
    // ==========================================

    apiNow = millis();

    if (apiNow - lastHeartbeat >= HEARTBEAT_INTERVAL) {
      lastHeartbeat = apiNow;
      sendHeartbeat();
    }

    // ==========================================
    // 4. KIRIM ANTREAN EVENT OFFLINE
    // ==========================================

    flushEventQueue();
  }


  delay(5);
}