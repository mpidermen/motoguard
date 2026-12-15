// Membungkus app.json. Peta memakai OpenStreetMap (tanpa API key).
// Menambahkan konfigurasi push notification Android (FCM) untuk Expo.
const fs = require("fs");

const hasLocalGoogleServices = fs.existsSync("./google-services.json");
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ??
  (hasLocalGoogleServices ? "./google-services.json" : undefined);

if (!googleServicesFile) {
  console.warn(
    "[MotoGuard] google-services.json tidak ditemukan. Push notification " +
      "Android tidak akan berfungsi sampai file itu ditambahkan (lihat panduan FCM)."
  );
}

// Ikon notifikasi Android harus putih/transparan (96x96). Dipakai bila ada.
const notificationIcon = fs.existsSync("./assets/images/notification-icon.png")
  ? "./assets/images/notification-icon.png"
  : undefined;

module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    // Wajib ada untuk build APK. Jika APK kamu sebelumnya sudah memakai package
    // name tertentu, tulis nama yang sama di app.json (android.package).
    package: config.android?.package ?? "com.motoguard.app",
    ...(googleServicesFile ? { googleServicesFile } : {}),
  },
  plugins: [
    ...(config.plugins ?? []),
    [
      "expo-notifications",
      {
        color: "#3978E8",
        defaultChannel: "security-alerts",
        ...(notificationIcon ? { icon: notificationIcon } : {}),
      },
    ],
  ],
});