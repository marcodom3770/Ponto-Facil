import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  CompanionThemePayload,
  DEFAULT_COMPANION_THEME,
  normalizeCompanionCode,
  sanitizeWebAppUrl,
} from './companion-bridge';

export interface ZipEntryInput {
  name: string;
  content: string | Buffer;
}

/**
 * Pure TypeScript PKZIP archive generator (CRC-32 + Deflate/Store)
 * with zero external dependencies for bundling the Android Companion project.
 */
export function buildZipArchive(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.content)
      ? entry.content
      : Buffer.from(entry.content, 'utf8');
    const compressed = zlib.deflateRawSync(rawBuf);
    const useDeflate = compressed.length < rawBuf.length;
    const dataBuf = useDeflate ? compressed : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = zlib.crc32(rawBuf) >>> 0;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, dataBuf);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endOfCentral = Buffer.alloc(22);
  endOfCentral.writeUInt32LE(0x06054b50, 0);
  endOfCentral.writeUInt16LE(0, 4);
  endOfCentral.writeUInt16LE(0, 6);
  endOfCentral.writeUInt16LE(entries.length, 8);
  endOfCentral.writeUInt16LE(entries.length, 10);
  endOfCentral.writeUInt32LE(centralDir.length, 12);
  endOfCentral.writeUInt32LE(offset, 16);
  endOfCentral.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, endOfCentral]);
}

/**
 * Generates a pure-native Android Companion App project (Kotlin, NO WebView):
 * - Mirrors Web App visual themes (24+ palettes, light/dark, 14 animated backdrops, corner radius)
 * - Quiet standby mode before the 1st punch of the day (no overlays / active alerts until 1st punch)
 * - Real-time SSE + HTTP sync with the Web App backend (/api/companion/stream, /state, /preferences)
 * - Automatic Screen Overlay (SYSTEM_ALERT_WINDOW) during lunch with Detalhado / Simplificado modes & auto-dismiss on return punch
 * - Live remaining workload countdown in notifications (recalculated right after lunch return) + 1h Banco de Horas alarm
 * - Dynamically themed Native Home Screen Widget (AppWidgetProvider)
 */
export function buildAndroidNativeWrapperZip(
  appUrl: string,
  pairCode = 'PF-000000',
  initialTheme: CompanionThemePayload = DEFAULT_COMPANION_THEME
): Buffer {
  const safeUrl = sanitizeWebAppUrl(appUrl).replace(/"/g, '');
  const safePairCode = (normalizeCompanionCode(pairCode) || 'PF-000000').replace(/"/g, '');
  const theme: CompanionThemePayload = { ...DEFAULT_COMPANION_THEME, ...initialTheme };

  const settingsGradle = `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "PontoFacilAndroid"
include(":app")
`;

  const rootBuildGradle = `plugins {
    id("com.android.application") version "8.5.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.20" apply false
}
`;

  const appBuildGradle = `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.pontofacil.pernambucanas"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.pontofacil.pernambucanas"
        minSdk = 26
        targetSdk = 35
        versionCode = 6
        versionName = "6.0-companion"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
}
`;

  const manifestXml = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
    <uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.USE_EXACT_ALARM" />
    <uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_SPECIAL_USE" />
    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />
    <uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:label="PontoFácil Companion"
        android:supportsRtl="true"
        android:theme="@style/Theme.AppCompat.DayNight.NoActionBar"
        android:usesCleartextTraffic="true">

        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:launchMode="singleTop"
            android:showWhenLocked="true"
            android:turnScreenOn="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data
                    android:scheme="pontofacil"
                    android:host="pair" />
            </intent-filter>
        </activity>

        <service
            android:name=".CompanionSyncService"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Real-time workday status notification and lunch alert sync with PontoFacil web app" />
        </service>

        <service
            android:name=".OverlayStatusService"
            android:exported="false"
            android:foregroundServiceType="specialUse">
            <property
                android:name="android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE"
                android:value="Floating lunch countdown overlay requested by PontoFacil web app" />
        </service>

        <receiver
            android:name=".SyncWatchdogReceiver"
            android:exported="false" />

        <receiver
            android:name=".LunchAlarmReceiver"
            android:exported="false" />

        <receiver
            android:name=".StatusAlarmReceiver"
            android:exported="false" />

        <receiver
            android:name=".BootCompletedReceiver"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>

        <receiver
            android:name=".PontoWidgetProvider"
            android:exported="true"
            android:label="PontoFácil · Status &amp; Ponto">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="com.pontofacil.pernambucanas.WIDGET_REFRESH" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/ponto_widget_info" />
        </receiver>
    </application>
</manifest>
`;

  const companionPrefsKt = `package com.pontofacil.pernambucanas

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.widget.Toast
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class CompanionThemeSnapshot(
    val themeColor: String,
    val themeName: String,
    val accentHex: String,
    val accentFgHex: String,
    val bgHex: String,
    val surfaceHex: String,
    val surfaceMutedHex: String,
    val textHex: String,
    val textSecondaryHex: String,
    val isDarkMode: Boolean,
    val backgroundStyle: String,
    val radiusStyle: String,
    val backdropSpeed: String
)

data class CompanionSnapshot(
    val code: String,
    val webAppUrl: String,
    val hasFirstPunchToday: Boolean,
    val shiftEndedToday: Boolean,
    val lunchActive: Boolean,
    val lunchStartEpoch: Long,
    val lunchTargetEpoch: Long,
    val expectedLunchEndStr: String,
    val overlayMode: String,
    val workedText: String,
    val workedMinutes: Int,
    val expectedMinutes: Int,
    val remainingWorkMinutes: Int,
    val remainingWorkText: String,
    val predictedExitStr: String,
    val workloadPercent: Int,
    val workloadReached: Boolean,
    val workloadTargetEpoch: Long,
    val shiftActiveNow: Boolean,
    val hourlyBankReminderEnabled: Boolean,
    val nextHourlyBankEpoch: Long,
    val bankText: String,
    val nextPunchLabel: String,
    val todayPunchesSummary: String,
    val lastPunchType: String,
    val lastPunchShortTime: String,
    val autoOpenWebOnLunchEnd: Boolean,
    val suppressWebNotifications: Boolean,
    val theme: CompanionThemeSnapshot,
    val eventSeq: Int,
    val lastSyncEpoch: Long
)

object CompanionPrefs {
    private const val PREF_NAME = "pontofacil_companion_prefs_v2"
    const val DEFAULT_WEB_URL = "${safeUrl}"
    const val DEFAULT_PAIR_CODE = "${safePairCode}"

    val DEFAULT_THEME = CompanionThemeSnapshot(
        themeColor = "${theme.themeColor.replace(/"/g, '')}",
        themeName = "${theme.themeName.replace(/"/g, '')}",
        accentHex = "${theme.accentHex.replace(/"/g, '')}",
        accentFgHex = "${theme.accentFgHex.replace(/"/g, '')}",
        bgHex = "${theme.bgHex.replace(/"/g, '')}",
        surfaceHex = "${theme.surfaceHex.replace(/"/g, '')}",
        surfaceMutedHex = "${theme.surfaceMutedHex.replace(/"/g, '')}",
        textHex = "${theme.textHex.replace(/"/g, '')}",
        textSecondaryHex = "${theme.textSecondaryHex.replace(/"/g, '')}",
        isDarkMode = ${theme.isDarkMode ? 'true' : 'false'},
        backgroundStyle = "${theme.backgroundStyle.replace(/"/g, '')}",
        radiusStyle = "${theme.radiusStyle.replace(/"/g, '')}",
        backdropSpeed = "${theme.backdropSpeed.replace(/"/g, '')}"
    )

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    fun parseColorSafe(hex: String, fallbackHex: String): Int {
        return try {
            Color.parseColor(hex)
        } catch (_: Exception) {
            try {
                Color.parseColor(fallbackHex)
            } catch (_: Exception) {
                Color.WHITE
            }
        }
    }

    fun withAlpha(color: Int, alphaFraction: Float): Int {
        val a = (alphaFraction.coerceIn(0f, 1f) * 255).toInt()
        return Color.argb(a, Color.red(color), Color.green(color), Color.blue(color))
    }

    fun formatDurationPt(totalMinutes: Int): String {
        val m = totalMinutes.coerceAtLeast(0)
        val h = m / 60
        val min = m % 60
        return String.format("%02dh %02dm", h, min)
    }

    fun savePairing(ctx: Context, code: String, webUrl: String) {
        val cleanCode = code.trim().uppercase().ifEmpty { DEFAULT_PAIR_CODE }
        val cleanUrl = webUrl.trim().trimEnd('/').ifEmpty { DEFAULT_WEB_URL }
        prefs(ctx).edit()
            .putString("code", cleanCode)
            .putString("webAppUrl", cleanUrl)
            .apply()
    }

    fun setOverlayMode(ctx: Context, mode: String): CompanionSnapshot {
        val normalized = if (mode == "simplified") "simplified" else "detailed"
        prefs(ctx).edit().putString("overlayMode", normalized).apply()
        return load(ctx)
    }

    fun pushOverlayModeToServerAsync(ctx: Context, mode: String) {
        val snap = load(ctx)
        Thread {
            try {
                val base = snap.webAppUrl.trim().trimEnd('/')
                val conn = (URL("\${base}/api/companion/preferences").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 6_000
                    readTimeout = 6_000
                    setRequestProperty("Content-Type", "application/json")
                }
                val payload = JSONObject().apply {
                    put("code", snap.code)
                    put("overlayMode", if (mode == "simplified") "simplified" else "detailed")
                }
                conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
                conn.responseCode
                conn.disconnect()
            } catch (_: Exception) {}
        }.start()
    }

    fun getLastHandledLaunchTarget(ctx: Context): Long =
        prefs(ctx).getLong("lastAutoLaunchedLunchTarget", 0L)

    fun setLastHandledLaunchTarget(ctx: Context, targetEpoch: Long) {
        prefs(ctx).edit().putLong("lastAutoLaunchedLunchTarget", targetEpoch).apply()
    }

    fun getLastHandledPreLunchTarget(ctx: Context): Long =
        prefs(ctx).getLong("lastPreLunchTarget", 0L)

    fun setLastHandledPreLunchTarget(ctx: Context, targetEpoch: Long) {
        prefs(ctx).edit().putLong("lastPreLunchTarget", targetEpoch).apply()
    }

    fun getLastHandledWorkloadTarget(ctx: Context): Long =
        prefs(ctx).getLong("lastWorkloadTarget", 0L)

    fun setLastHandledWorkloadTarget(ctx: Context, targetEpoch: Long) {
        prefs(ctx).edit().putLong("lastWorkloadTarget", targetEpoch).apply()
    }

    fun getLastHandledHourlyTarget(ctx: Context): Long =
        prefs(ctx).getLong("lastHourlyTarget", 0L)

    fun setLastHandledHourlyTarget(ctx: Context, targetEpoch: Long) {
        prefs(ctx).edit().putLong("lastHourlyTarget", targetEpoch).apply()
    }

    fun updateFromJson(ctx: Context, json: JSONObject): CompanionSnapshot {
        val current = load(ctx)
        val themeJson = json.optJSONObject("theme")
        val t = if (themeJson != null) {
            CompanionThemeSnapshot(
                themeColor = themeJson.optString("themeColor", current.theme.themeColor).ifBlank { current.theme.themeColor },
                themeName = themeJson.optString("themeName", current.theme.themeName).ifBlank { current.theme.themeName },
                accentHex = themeJson.optString("accentHex", current.theme.accentHex).ifBlank { current.theme.accentHex },
                accentFgHex = themeJson.optString("accentFgHex", current.theme.accentFgHex).ifBlank { current.theme.accentFgHex },
                bgHex = themeJson.optString("bgHex", current.theme.bgHex).ifBlank { current.theme.bgHex },
                surfaceHex = themeJson.optString("surfaceHex", current.theme.surfaceHex).ifBlank { current.theme.surfaceHex },
                surfaceMutedHex = themeJson.optString("surfaceMutedHex", current.theme.surfaceMutedHex).ifBlank { current.theme.surfaceMutedHex },
                textHex = themeJson.optString("textHex", current.theme.textHex).ifBlank { current.theme.textHex },
                textSecondaryHex = themeJson.optString("textSecondaryHex", current.theme.textSecondaryHex).ifBlank { current.theme.textSecondaryHex },
                isDarkMode = themeJson.optBoolean("isDarkMode", current.theme.isDarkMode),
                backgroundStyle = themeJson.optString("backgroundStyle", current.theme.backgroundStyle).ifBlank { current.theme.backgroundStyle },
                radiusStyle = themeJson.optString("radiusStyle", current.theme.radiusStyle).ifBlank { current.theme.radiusStyle },
                backdropSpeed = themeJson.optString("backdropSpeed", current.theme.backdropSpeed).ifBlank { current.theme.backdropSpeed }
            )
        } else current.theme

        val snap = CompanionSnapshot(
            code = json.optString("code", current.code).ifBlank { current.code },
            webAppUrl = json.optString("webAppUrl", current.webAppUrl)
                .trim()
                .trimEnd('/')
                .ifBlank { current.webAppUrl },
            hasFirstPunchToday = json.optBoolean("hasFirstPunchToday", false),
            shiftEndedToday = json.optBoolean("shiftEndedToday", false),
            lunchActive = json.optBoolean("lunchActive", false),
            lunchStartEpoch = if (json.isNull("lunchStartEpoch")) 0L else json.optLong("lunchStartEpoch", 0L),
            lunchTargetEpoch = if (json.isNull("lunchTargetEpoch")) 0L else json.optLong("lunchTargetEpoch", 0L),
            expectedLunchEndStr = json.optString("expectedLunchEndStr", "--:--"),
            overlayMode = if (json.optString("overlayMode", current.overlayMode) == "simplified") "simplified" else "detailed",
            workedText = json.optString("workedText", "00h 00m"),
            workedMinutes = json.optInt("workedMinutes", 0),
            expectedMinutes = json.optInt("expectedMinutes", 0),
            remainingWorkMinutes = json.optInt("remainingWorkMinutes", 0),
            remainingWorkText = json.optString("remainingWorkText", "Aguardando 1ª marcação"),
            predictedExitStr = json.optString("predictedExitStr", "--:--"),
            workloadPercent = json.optInt("workloadPercent", 0),
            workloadReached = json.optBoolean("workloadReached", false),
            workloadTargetEpoch = if (json.isNull("workloadTargetEpoch")) 0L else json.optLong("workloadTargetEpoch", 0L),
            shiftActiveNow = json.optBoolean("shiftActiveNow", false),
            hourlyBankReminderEnabled = json.optBoolean("hourlyBankReminderEnabled", true),
            nextHourlyBankEpoch = if (json.isNull("nextHourlyBankEpoch")) 0L else json.optLong("nextHourlyBankEpoch", 0L),
            bankText = json.optString("bankText", "00h 00m"),
            nextPunchLabel = json.optString("nextPunchLabel", "Entrada"),
            todayPunchesSummary = json.optString("todayPunchesSummary", "Sem batidas hoje"),
            lastPunchType = json.optString("lastPunchType", ""),
            lastPunchShortTime = json.optString("lastPunchShortTime", ""),
            autoOpenWebOnLunchEnd = json.optBoolean("autoOpenWebOnLunchEnd", true),
            suppressWebNotifications = json.optBoolean("suppressWebNotifications", true),
            theme = t,
            eventSeq = json.optInt("eventSeq", current.eventSeq),
            lastSyncEpoch = System.currentTimeMillis()
        )

        prefs(ctx).edit()
            .putString("code", snap.code)
            .putString("webAppUrl", snap.webAppUrl)
            .putBoolean("hasFirstPunchToday", snap.hasFirstPunchToday)
            .putBoolean("shiftEndedToday", snap.shiftEndedToday)
            .putBoolean("lunchActive", snap.lunchActive)
            .putLong("lunchStartEpoch", snap.lunchStartEpoch)
            .putLong("lunchTargetEpoch", snap.lunchTargetEpoch)
            .putString("expectedLunchEndStr", snap.expectedLunchEndStr)
            .putString("overlayMode", snap.overlayMode)
            .putString("workedText", snap.workedText)
            .putInt("workedMinutes", snap.workedMinutes)
            .putInt("expectedMinutes", snap.expectedMinutes)
            .putInt("remainingWorkMinutes", snap.remainingWorkMinutes)
            .putString("remainingWorkText", snap.remainingWorkText)
            .putString("predictedExitStr", snap.predictedExitStr)
            .putInt("workloadPercent", snap.workloadPercent)
            .putBoolean("workloadReached", snap.workloadReached)
            .putLong("workloadTargetEpoch", snap.workloadTargetEpoch)
            .putBoolean("shiftActiveNow", snap.shiftActiveNow)
            .putBoolean("hourlyBankReminderEnabled", snap.hourlyBankReminderEnabled)
            .putLong("nextHourlyBankEpoch", snap.nextHourlyBankEpoch)
            .putString("bankText", snap.bankText)
            .putString("nextPunchLabel", snap.nextPunchLabel)
            .putString("todayPunchesSummary", snap.todayPunchesSummary)
            .putString("lastPunchType", snap.lastPunchType)
            .putString("lastPunchShortTime", snap.lastPunchShortTime)
            .putBoolean("autoOpenWebOnLunchEnd", snap.autoOpenWebOnLunchEnd)
            .putBoolean("suppressWebNotifications", snap.suppressWebNotifications)
            .putString("t_themeColor", t.themeColor)
            .putString("t_themeName", t.themeName)
            .putString("t_accentHex", t.accentHex)
            .putString("t_accentFgHex", t.accentFgHex)
            .putString("t_bgHex", t.bgHex)
            .putString("t_surfaceHex", t.surfaceHex)
            .putString("t_surfaceMutedHex", t.surfaceMutedHex)
            .putString("t_textHex", t.textHex)
            .putString("t_textSecondaryHex", t.textSecondaryHex)
            .putBoolean("t_isDarkMode", t.isDarkMode)
            .putString("t_backgroundStyle", t.backgroundStyle)
            .putString("t_radiusStyle", t.radiusStyle)
            .putString("t_backdropSpeed", t.backdropSpeed)
            .putInt("eventSeq", snap.eventSeq)
            .putLong("lastSyncEpoch", snap.lastSyncEpoch)
            .apply()

        return snap
    }

    fun load(ctx: Context): CompanionSnapshot {
        val p = prefs(ctx)
        val t = CompanionThemeSnapshot(
            themeColor = p.getString("t_themeColor", DEFAULT_THEME.themeColor) ?: DEFAULT_THEME.themeColor,
            themeName = p.getString("t_themeName", DEFAULT_THEME.themeName) ?: DEFAULT_THEME.themeName,
            accentHex = p.getString("t_accentHex", DEFAULT_THEME.accentHex) ?: DEFAULT_THEME.accentHex,
            accentFgHex = p.getString("t_accentFgHex", DEFAULT_THEME.accentFgHex) ?: DEFAULT_THEME.accentFgHex,
            bgHex = p.getString("t_bgHex", DEFAULT_THEME.bgHex) ?: DEFAULT_THEME.bgHex,
            surfaceHex = p.getString("t_surfaceHex", DEFAULT_THEME.surfaceHex) ?: DEFAULT_THEME.surfaceHex,
            surfaceMutedHex = p.getString("t_surfaceMutedHex", DEFAULT_THEME.surfaceMutedHex) ?: DEFAULT_THEME.surfaceMutedHex,
            textHex = p.getString("t_textHex", DEFAULT_THEME.textHex) ?: DEFAULT_THEME.textHex,
            textSecondaryHex = p.getString("t_textSecondaryHex", DEFAULT_THEME.textSecondaryHex) ?: DEFAULT_THEME.textSecondaryHex,
            isDarkMode = p.getBoolean("t_isDarkMode", DEFAULT_THEME.isDarkMode),
            backgroundStyle = p.getString("t_backgroundStyle", DEFAULT_THEME.backgroundStyle) ?: DEFAULT_THEME.backgroundStyle,
            radiusStyle = p.getString("t_radiusStyle", DEFAULT_THEME.radiusStyle) ?: DEFAULT_THEME.radiusStyle,
            backdropSpeed = p.getString("t_backdropSpeed", DEFAULT_THEME.backdropSpeed) ?: DEFAULT_THEME.backdropSpeed
        )
        return CompanionSnapshot(
            code = p.getString("code", DEFAULT_PAIR_CODE) ?: DEFAULT_PAIR_CODE,
            webAppUrl = p.getString("webAppUrl", DEFAULT_WEB_URL) ?: DEFAULT_WEB_URL,
            hasFirstPunchToday = p.getBoolean("hasFirstPunchToday", false),
            shiftEndedToday = p.getBoolean("shiftEndedToday", false),
            lunchActive = p.getBoolean("lunchActive", false),
            lunchStartEpoch = p.getLong("lunchStartEpoch", 0L),
            lunchTargetEpoch = p.getLong("lunchTargetEpoch", 0L),
            expectedLunchEndStr = p.getString("expectedLunchEndStr", "--:--") ?: "--:--",
            overlayMode = p.getString("overlayMode", "detailed") ?: "detailed",
            workedText = p.getString("workedText", "00h 00m") ?: "00h 00m",
            workedMinutes = p.getInt("workedMinutes", 0),
            expectedMinutes = p.getInt("expectedMinutes", 0),
            remainingWorkMinutes = p.getInt("remainingWorkMinutes", 0),
            remainingWorkText = p.getString("remainingWorkText", "Aguardando 1ª marcação") ?: "Aguardando 1ª marcação",
            predictedExitStr = p.getString("predictedExitStr", "--:--") ?: "--:--",
            workloadPercent = p.getInt("workloadPercent", 0),
            workloadReached = p.getBoolean("workloadReached", false),
            workloadTargetEpoch = p.getLong("workloadTargetEpoch", 0L),
            shiftActiveNow = p.getBoolean("shiftActiveNow", false),
            hourlyBankReminderEnabled = p.getBoolean("hourlyBankReminderEnabled", true),
            nextHourlyBankEpoch = p.getLong("nextHourlyBankEpoch", 0L),
            bankText = p.getString("bankText", "00h 00m") ?: "00h 00m",
            nextPunchLabel = p.getString("nextPunchLabel", "Entrada") ?: "Entrada",
            todayPunchesSummary = p.getString("todayPunchesSummary", "Sem batidas hoje") ?: "Sem batidas hoje",
            lastPunchType = p.getString("lastPunchType", "") ?: "",
            lastPunchShortTime = p.getString("lastPunchShortTime", "") ?: "",
            autoOpenWebOnLunchEnd = p.getBoolean("autoOpenWebOnLunchEnd", true),
            suppressWebNotifications = p.getBoolean("suppressWebNotifications", true),
            theme = t,
            eventSeq = p.getInt("eventSeq", 0),
            lastSyncEpoch = p.getLong("lastSyncEpoch", 0L)
        )
    }

    fun isShiftEnded(snap: CompanionSnapshot): Boolean {
        return snap.shiftEndedToday ||
            (snap.hasFirstPunchToday && !snap.shiftActiveNow && !snap.lunchActive && snap.lastPunchType == "saida")
    }

    fun shouldKeepActiveForeground(snap: CompanionSnapshot): Boolean {
        return snap.hasFirstPunchToday && !isShiftEnded(snap)
    }

    fun computeLiveRemainingMinutes(snap: CompanionSnapshot, nowMs: Long = System.currentTimeMillis()): Int {
        if (!snap.hasFirstPunchToday) return snap.expectedMinutes
        if (snap.workloadReached || isShiftEnded(snap)) return 0
        if (!snap.shiftActiveNow || snap.lunchActive || snap.lastSyncEpoch <= 0L) {
            return snap.remainingWorkMinutes.coerceAtLeast(0)
        }
        val elapsedMins = ((nowMs - snap.lastSyncEpoch).coerceAtLeast(0L) / 60_000L).toInt()
        return (snap.remainingWorkMinutes - elapsedMins).coerceAtLeast(0)
    }

    fun buildWebPunchIntent(ctx: Context, fromSource: String): Intent {
        val snap = load(ctx)
        val baseUrl = snap.webAppUrl.trim().trimEnd('/').ifBlank { DEFAULT_WEB_URL }
        val url = "$baseUrl/?action=bater_ponto&from=$fromSource&code=\${Uri.encode(snap.code)}"
        return Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra("com.android.browser.application_id", ctx.packageName)
        }
    }

    fun openWebAppToPunch(ctx: Context, fromSource: String) {
        try {
            ctx.startActivity(buildWebPunchIntent(ctx, fromSource))
        } catch (_: Exception) {
            Toast.makeText(
                ctx,
                "Abra o App Web PontoFácil no navegador para bater o ponto.",
                Toast.LENGTH_LONG
            ).show()
        }
    }
}
`;

  const mainActivityKt = `package com.pontofacil.pernambucanas

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin
import kotlin.random.Random

class CompanionBackdropView(context: Context) : View(context) {
    private var theme = CompanionPrefs.load(context).theme
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val handler = Handler(Looper.getMainLooper())
    private var phase = 0f
    private var animating = false

    private data class Drop(var x: Float, var y: Float, var len: Float, var vy: Float, var hue: Float)
    private data class Particle(var x: Float, var y: Float, var vx: Float, var vy: Float, var r: Float)
    private data class Bolt(var pts: FloatArray, var alpha: Float)

    private val drops = MutableList(48) {
        Drop(Random.nextFloat(), Random.nextFloat(), 28f + Random.nextFloat() * 44f, 0.012f + Random.nextFloat() * 0.016f, (it * 27f) % 360f)
    }
    private val particles = MutableList(36) {
        Particle(Random.nextFloat(), Random.nextFloat(), (Random.nextFloat() - 0.5f) * 0.005f, (Random.nextFloat() - 0.5f) * 0.005f, 3f + Random.nextFloat() * 4f)
    }
    private var activeBolt: Bolt? = null
    private var boltCounter = 0

    private val tick = object : Runnable {
        override fun run() {
            if (!animating) return
            val speed = when (theme.backdropSpeed) {
                "slow" -> 0.55f
                "fast" -> 1.65f
                else -> 1.0f
            }
            phase += 0.045f * speed
            if (theme.backgroundStyle == "lightning") {
                boltCounter++
                if (boltCounter % 22 == 0) {
                    val sx = 0.15f + Random.nextFloat() * 0.7f
                    val arr = FloatArray(16)
                    var cx = sx
                    var cy = 0f
                    for (i in 0 until 8) {
                        arr[i * 2] = cx
                        arr[i * 2 + 1] = cy
                        cx += (Random.nextFloat() - 0.5f) * 0.12f
                        cy += 0.12f
                    }
                    activeBolt = Bolt(arr, 1f)
                }
                activeBolt?.let {
                    it.alpha -= 0.08f * speed
                    if (it.alpha <= 0f) activeBolt = null
                }
            }
            invalidate()
            handler.postDelayed(this, 40L)
        }
    }

    fun updateTheme(next: CompanionThemeSnapshot) {
        theme = next
        invalidate()
    }

    fun startAnim() {
        if (animating) return
        animating = true
        handler.post(tick)
    }

    fun stopAnim() {
        animating = false
        handler.removeCallbacks(tick)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val w = width.toFloat()
        val h = height.toFloat()
        if (w <= 0f || h <= 0f) return

        val bg = CompanionPrefs.parseColorSafe(theme.bgHex, "#07090D")
        canvas.drawColor(bg)
        val accent = CompanionPrefs.parseColorSafe(theme.accentHex, "#FACC15")
        val style = theme.backgroundStyle
        if (style == "minimal") return

        val speed = when (theme.backdropSpeed) {
            "slow" -> 0.6f
            "fast" -> 1.6f
            else -> 1.0f
        }

        when (style) {
            "color_rain" -> {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 3.5f
                paint.strokeCap = Paint.Cap.ROUND
                for (d in drops) {
                    d.y += d.vy * speed
                    d.hue = (d.hue + 1.2f) % 360f
                    if (d.y > 1.15f) {
                        d.y = -0.1f
                        d.x = Random.nextFloat()
                    }
                    paint.color = Color.HSVToColor(150, floatArrayOf(d.hue, 0.88f, if (theme.isDarkMode) 0.95f else 0.72f))
                    val px = d.x * w
                    val py = d.y * h
                    canvas.drawLine(px, py - d.len, px, py, paint)
                }
            }
            "lightning" -> {
                activeBolt?.let { b ->
                    paint.color = CompanionPrefs.withAlpha(accent, (b.alpha * 0.14f).coerceIn(0f, 0.25f))
                    paint.style = Paint.Style.FILL
                    canvas.drawRect(0f, 0f, w, h, paint)

                    paint.style = Paint.Style.STROKE
                    paint.strokeWidth = 4.5f
                    paint.color = if (theme.isDarkMode) CompanionPrefs.withAlpha(Color.WHITE, b.alpha) else CompanionPrefs.withAlpha(accent, b.alpha)
                    val path = Path()
                    for (i in 0 until 8) {
                        val px = b.pts[i * 2] * w
                        val py = b.pts[i * 2 + 1] * h
                        if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
                    }
                    canvas.drawPath(path, paint)
                }
            }
            "prism_waves", "waves" -> {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 3f
                val path = Path()
                for (l in 0 until 7) {
                    path.reset()
                    val baseY = h * (0.18f + l * 0.11f)
                    if (style == "prism_waves") {
                        val hue = ((phase * 35f) + l * 42f) % 360f
                        paint.color = Color.HSVToColor(125, floatArrayOf(hue, 0.85f, if (theme.isDarkMode) 0.92f else 0.7f))
                    } else {
                        paint.color = CompanionPrefs.withAlpha(accent, 0.22f + l * 0.05f)
                    }
                    var x = 0f
                    while (x <= w) {
                        val y = baseY + sin(x * 0.008f + phase + l * 0.6f) * 32f
                        if (x == 0f) path.moveTo(x, y) else path.lineTo(x, y)
                        x += 28f
                    }
                    canvas.drawPath(path, paint)
                }
            }
            "radar" -> {
                val cx = w / 2f
                val cy = h / 2f
                val maxR = minOf(w, h) * 0.44f
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 2f
                for (ring in 1..4) {
                    paint.color = CompanionPrefs.withAlpha(accent, 0.22f)
                    canvas.drawCircle(cx, cy, (maxR / 4f) * ring, paint)
                }
                paint.color = CompanionPrefs.withAlpha(accent, 0.65f)
                paint.strokeWidth = 3.5f
                canvas.drawLine(cx, cy, cx + cos(phase) * maxR, cy + sin(phase) * maxR, paint)
            }
            "meteors" -> {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 3.2f
                for (idx in 0 until 14) {
                    val prog = ((phase * 0.18f + idx * 0.13f) % 1.3f)
                    val mx = w * (1.1f - prog * 0.95f)
                    val my = h * (-0.1f + prog * 0.95f)
                    paint.color = CompanionPrefs.withAlpha(accent, 0.55f)
                    canvas.drawLine(mx, my, mx + 64f, my - 52f, paint)
                }
            }
            "grid" -> {
                paint.style = Paint.Style.STROKE
                paint.strokeWidth = 1.5f
                paint.color = CompanionPrefs.withAlpha(accent, 0.12f)
                val step = 64f
                var x = 0f
                while (x < w) { canvas.drawLine(x, 0f, x, h, paint); x += step }
                var y = 0f
                while (y < h) { canvas.drawLine(0f, y, w, y, paint); y += step }
            }
            else -> {
                paint.style = Paint.Style.FILL
                for (i in particles.indices) {
                    val p = particles[i]
                    p.x = (p.x + p.vx * speed + 1f) % 1f
                    p.y = (p.y + p.vy * speed + 1f) % 1f
                    val alpha = if (style == "fireflies") {
                        0.25f + ((sin(phase * 1.4f + i) + 1f) * 0.35f)
                    } else 0.42f
                    paint.color = CompanionPrefs.withAlpha(accent, alpha)
                    canvas.drawCircle(p.x * w, p.y * h, p.r * 1.5f, paint)
                }
            }
        }
    }
}

class MainActivity : AppCompatActivity() {

    private lateinit var backdropView: CompanionBackdropView
    private lateinit var rootLayout: LinearLayout
    private lateinit var statusCard: LinearLayout
    private lateinit var pairCard: LinearLayout
    private lateinit var permCard: LinearLayout

    private lateinit var titleTv: TextView
    private lateinit var subtitleTv: TextView
    private lateinit var standbyBadgeTv: TextView
    private lateinit var linkBadgeTv: TextView
    private lateinit var statusHeader: TextView
    private lateinit var workloadTv: TextView
    private lateinit var remainingTv: TextView
    private lateinit var lunchTv: TextView
    private lateinit var bankTv: TextView
    private lateinit var punchesTv: TextView
    private lateinit var themeSyncTv: TextView
    private lateinit var syncTimeTv: TextView

    private lateinit var openWebBtn: Button
    private lateinit var syncNowBtn: Button
    private lateinit var overlayBtn: Button
    private lateinit var detailedModeBtn: Button
    private lateinit var simplifiedModeBtn: Button
    private lateinit var savePairBtn: Button
    private lateinit var overlayPermBtn: Button
    private lateinit var notifPermBtn: Button
    private lateinit var alarmPermBtn: Button
    private lateinit var batteryPermBtn: Button

    private lateinit var pairHeader: TextView
    private lateinit var permHeader: TextView
    private lateinit var codeLbl: TextView
    private lateinit var urlLbl: TextView
    private lateinit var widgetHintTv: TextView
    private lateinit var overlayModeLbl: TextView
    private lateinit var codeInput: EditText
    private lateinit var urlInput: EditText

    private val stateUpdatedReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            refreshDashboard()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ensureNotificationChannels()
        requestPostNotificationsIfNeeded()
        handleIncomingDeepLink(intent)

        buildCompanionUi()
        startCompanionSyncService()
        refreshDashboard()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingDeepLink(intent)
        refreshDashboard()
    }

    override fun onResume() {
        super.onResume()
        backdropView.startAnim()
        val filter = IntentFilter(CompanionSyncService.BROADCAST_STATE_UPDATED)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(stateUpdatedReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            registerReceiver(stateUpdatedReceiver, filter)
        }
        refreshDashboard()
    }

    override fun onPause() {
        super.onPause()
        backdropView.stopAnim()
        try {
            unregisterReceiver(stateUpdatedReceiver)
        } catch (_: Exception) {}
    }

    private fun handleIncomingDeepLink(incoming: Intent?) {
        val data = incoming?.data ?: return
        if (data.scheme == "pontofacil" && data.host == "pair") {
            val code = data.getQueryParameter("code") ?: ""
            val url = data.getQueryParameter("url") ?: ""
            if (code.isNotBlank() || url.isNotBlank()) {
                val prev = CompanionPrefs.load(this)
                CompanionPrefs.savePairing(
                    this,
                    code.ifBlank { prev.code },
                    url.ifBlank { prev.webAppUrl }
                )
                Toast.makeText(
                    this,
                    "Vínculo atualizado com o App Web!",
                    Toast.LENGTH_SHORT
                ).show()
                startCompanionSyncService(forceSync = true)
            }
        }
    }

    private fun startCompanionSyncService(forceSync: Boolean = false) {
        val snap = CompanionPrefs.load(this)
        if (CompanionPrefs.shouldKeepActiveForeground(snap)) {
            val svc = Intent(this, CompanionSyncService::class.java).apply {
                action = if (forceSync) CompanionSyncService.ACTION_FORCE_SYNC else CompanionSyncService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(svc)
            } else {
                startService(svc)
            }
        }
        SyncWatchdogReceiver.checkNowAsync(this)
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        v.toFloat(),
        resources.displayMetrics
    ).toInt()

    private fun radiusPx(style: String, control: Boolean = false): Float {
        return when (style) {
            "sharp" -> dp(if (control) 6 else 8).toFloat()
            "soft" -> dp(if (control) 16 else 24).toFloat()
            else -> dp(if (control) 12 else 16).toFloat()
        }
    }

    private fun cardBg(theme: CompanionThemeSnapshot, accentStroke: Boolean = false): GradientDrawable {
        val surf = CompanionPrefs.parseColorSafe(theme.surfaceHex, "#11141C")
        val accent = CompanionPrefs.parseColorSafe(theme.accentHex, "#FACC15")
        val strokeColor = if (accentStroke) CompanionPrefs.withAlpha(accent, 0.55f)
        else CompanionPrefs.withAlpha(if (theme.isDarkMode) Color.WHITE else Color.BLACK, 0.14f)
        return GradientDrawable().apply {
            setColor(CompanionPrefs.withAlpha(surf, if (theme.isDarkMode) 0.90f else 0.94f))
            cornerRadius = radiusPx(theme.radiusStyle)
            setStroke(dp(1), strokeColor)
        }
    }

    private fun buttonStyle(btn: Button, bgColor: Int, fgColor: Int, radiusStyle: String, strokeColor: Int? = null) {
        btn.background = GradientDrawable().apply {
            setColor(bgColor)
            cornerRadius = radiusPx(radiusStyle, control = true)
            if (strokeColor != null) setStroke(dp(1), strokeColor)
        }
        btn.setTextColor(fgColor)
        btn.isAllCaps = false
        btn.setTypeface(null, Typeface.BOLD)
        btn.textSize = 13f
        btn.setPadding(dp(12), dp(9), dp(12), dp(9))
    }

    private fun buildCompanionUi() {
        val snap = CompanionPrefs.load(this)
        val frame = FrameLayout(this)
        backdropView = CompanionBackdropView(this)
        frame.addView(backdropView, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            isFillViewport = true
        }

        rootLayout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(22), dp(16), dp(28))
        }

        titleTv = TextView(this).apply {
            text = "PONTOFÁCIL · COMPANION ANDROID"
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
        }
        subtitleTv = TextView(this).apply {
            text = "Extensão nativa do App Web (Tema, Notificações, Sobreposição & Widgets)"
            textSize = 16.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(4), 0, dp(8))
        }
        standbyBadgeTv = TextView(this).apply {
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(6), dp(10), dp(6))
        }
        linkBadgeTv = TextView(this).apply {
            textSize = 12f
            setPadding(0, dp(6), 0, dp(12))
        }
        rootLayout.addView(titleTv)
        rootLayout.addView(subtitleTv)
        rootLayout.addView(standbyBadgeTv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        rootLayout.addView(linkBadgeTv)

        statusCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        statusHeader = TextView(this).apply {
            text = "ESTADO SINCRONIZADO COM O APP WEB"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, 0, dp(8))
        }
        workloadTv = TextView(this).apply {
            textSize = 14.5f
            setTypeface(null, Typeface.BOLD)
        }
        remainingTv = TextView(this).apply {
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(3), 0, 0)
        }
        lunchTv = TextView(this).apply {
            textSize = 12.5f
            setPadding(0, dp(4), 0, 0)
        }
        bankTv = TextView(this).apply {
            textSize = 13.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(4), 0, 0)
        }
        punchesTv = TextView(this).apply {
            textSize = 12f
            setPadding(0, dp(5), 0, 0)
        }
        themeSyncTv = TextView(this).apply {
            textSize = 11f
            setPadding(0, dp(4), 0, 0)
        }
        syncTimeTv = TextView(this).apply {
            textSize = 11f
            setPadding(0, dp(3), 0, dp(10))
        }

        overlayModeLbl = TextView(this).apply {
            text = "Modo da Sobreposição na Tela:"
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, 0, dp(6))
        }
        val modeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, 0, 0, dp(10))
        }
        detailedModeBtn = Button(this).apply {
            text = "Detalhado"
            setOnClickListener {
                CompanionPrefs.setOverlayMode(this@MainActivity, "detailed")
                CompanionPrefs.pushOverlayModeToServerAsync(this@MainActivity, "detailed")
                refreshOverlayIfShowing()
                refreshDashboard()
            }
        }
        simplifiedModeBtn = Button(this).apply {
            text = "Simplificado"
            setOnClickListener {
                CompanionPrefs.setOverlayMode(this@MainActivity, "simplified")
                CompanionPrefs.pushOverlayModeToServerAsync(this@MainActivity, "simplified")
                refreshOverlayIfShowing()
                refreshDashboard()
            }
        }
        modeRow.addView(detailedModeBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        modeRow.addView(simplifiedModeBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        openWebBtn = Button(this).apply {
            text = "Abrir App Web para Bater Ponto"
            setOnClickListener {
                CompanionPrefs.openWebAppToPunch(this@MainActivity, "companion_dashboard")
            }
        }

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(10), 0, 0)
        }
        syncNowBtn = Button(this).apply {
            text = "Sincronizar"
            setOnClickListener {
                startCompanionSyncService(forceSync = true)
                Toast.makeText(this@MainActivity, "Buscando dados e tema do App Web...", Toast.LENGTH_SHORT).show()
            }
        }
        overlayBtn = Button(this).apply {
            text = "Testar Sobreposição"
            setOnClickListener {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this@MainActivity)) {
                    openOverlaySettings()
                    return@setOnClickListener
                }
                val svc = Intent(this@MainActivity, OverlayStatusService::class.java).apply {
                    action = OverlayStatusService.ACTION_SHOW_MANUAL
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc)
                } else {
                    startService(svc)
                }
            }
        }
        actionRow.addView(syncNowBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
            marginEnd = dp(8)
        })
        actionRow.addView(overlayBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

        statusCard.addView(statusHeader)
        statusCard.addView(workloadTv)
        statusCard.addView(remainingTv)
        statusCard.addView(lunchTv)
        statusCard.addView(bankTv)
        statusCard.addView(punchesTv)
        statusCard.addView(themeSyncTv)
        statusCard.addView(syncTimeTv)
        statusCard.addView(overlayModeLbl)
        statusCard.addView(modeRow)
        statusCard.addView(openWebBtn)
        statusCard.addView(actionRow)
        rootLayout.addView(statusCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        pairCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        pairHeader = TextView(this).apply {
            text = "VÍNCULO COM O APP WEB"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, 0, dp(8))
        }
        codeLbl = TextView(this).apply {
            text = "Código de Vínculo (aba Widget do App Web):"
            textSize = 12f
        }
        codeInput = EditText(this).apply {
            setText(snap.code)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        urlLbl = TextView(this).apply {
            text = "URL do App Web:"
            textSize = 12f
            setPadding(0, dp(10), 0, 0)
        }
        urlInput = EditText(this).apply {
            setText(snap.webAppUrl)
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }
        savePairBtn = Button(this).apply {
            text = "Salvar Vínculo & Reconectar"
            setOnClickListener {
                CompanionPrefs.savePairing(
                    this@MainActivity,
                    codeInput.text.toString(),
                    urlInput.text.toString()
                )
                startCompanionSyncService(forceSync = true)
                refreshDashboard()
                Toast.makeText(this@MainActivity, "Vínculo salvo e reconectando...", Toast.LENGTH_SHORT).show()
            }
        }

        pairCard.addView(pairHeader)
        pairCard.addView(codeLbl)
        pairCard.addView(codeInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(4)
        })
        pairCard.addView(urlLbl)
        pairCard.addView(urlInput, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = dp(4)
            bottomMargin = dp(10)
        })
        pairCard.addView(savePairBtn)
        rootLayout.addView(pairCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        permCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        permHeader = TextView(this).apply {
            text = "PERMISSÕES NO ANDROID (FUNÇÕES NATIVAS)"
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, 0, dp(8))
        }
        overlayPermBtn = Button(this).apply {
            setOnClickListener { openOverlaySettings() }
        }
        notifPermBtn = Button(this).apply {
            setOnClickListener { requestPostNotificationsIfNeeded(forceSettings = true) }
        }
        alarmPermBtn = Button(this).apply {
            setOnClickListener { openExactAlarmSettings() }
        }
        batteryPermBtn = Button(this).apply {
            setOnClickListener { openBatteryOptimizationSettings() }
        }
        widgetHintTv = TextView(this).apply {
            text = "Dica: Segure o dedo na tela inicial > Widgets > PontoFácil para fixar o widget com o mesmo tema do App Web."
            textSize = 11.5f
            setPadding(0, dp(8), 0, 0)
        }

        permCard.addView(permHeader)
        permCard.addView(overlayPermBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })
        permCard.addView(notifPermBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })
        permCard.addView(alarmPermBtn, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(8)
        })
        permCard.addView(batteryPermBtn)
        permCard.addView(widgetHintTv)
        rootLayout.addView(permCard)

        scroll.addView(rootLayout)
        frame.addView(scroll)
        setContentView(frame)
    }

    private fun refreshOverlayIfShowing() {
        if (OverlayStatusService.isShowing) {
            val svc = Intent(this, OverlayStatusService::class.java).apply {
                action = OverlayStatusService.ACTION_UPDATE
            }
            startService(svc)
        }
    }

    private fun refreshDashboard() {
        val snap = CompanionPrefs.load(this)
        val t = snap.theme
        backdropView.updateTheme(t)

        val accent = CompanionPrefs.parseColorSafe(t.accentHex, "#FACC15")
        val accentFg = CompanionPrefs.parseColorSafe(t.accentFgHex, "#09090B")
        val muted = CompanionPrefs.parseColorSafe(t.surfaceMutedHex, "#181D28")
        val textMain = CompanionPrefs.parseColorSafe(t.textHex, "#F8FAFC")
        val textSec = CompanionPrefs.parseColorSafe(t.textSecondaryHex, "#CBD5E1")

        if (codeInput.text.toString() != snap.code) codeInput.setText(snap.code)
        if (urlInput.text.toString() != snap.webAppUrl) urlInput.setText(snap.webAppUrl)

        titleTv.setTextColor(accent)
        subtitleTv.setTextColor(textMain)
        statusHeader.setTextColor(accent)
        pairHeader.setTextColor(accent)
        permHeader.setTextColor(accent)
        codeLbl.setTextColor(textSec)
        urlLbl.setTextColor(textSec)
        overlayModeLbl.setTextColor(textSec)
        widgetHintTv.setTextColor(textSec)
        syncTimeTv.setTextColor(textSec)
        punchesTv.setTextColor(textSec)
        themeSyncTv.setTextColor(textSec)

        statusCard.background = cardBg(t, accentStroke = true)
        pairCard.background = cardBg(t)
        permCard.background = cardBg(t)

        val inputBg = GradientDrawable().apply {
            setColor(muted)
            cornerRadius = radiusPx(t.radiusStyle, control = true)
            setStroke(dp(1), CompanionPrefs.withAlpha(accent, 0.28f))
        }
        codeInput.background = inputBg
        codeInput.setTextColor(textMain)
        urlInput.background = inputBg
        urlInput.setTextColor(textMain)

        val isActiveShift = CompanionPrefs.shouldKeepActiveForeground(snap)
        val isShiftDone = CompanionPrefs.isShiftEnded(snap)
        standbyBadgeTv.background = GradientDrawable().apply {
            setColor(
                if (isActiveShift) Color.parseColor("#2210B981")
                else CompanionPrefs.withAlpha(accent, 0.16f)
            )
            cornerRadius = radiusPx(t.radiusStyle, control = true)
            setStroke(dp(1), if (isActiveShift) Color.parseColor("#10B981") else accent)
        }
        standbyBadgeTv.setTextColor(if (isActiveShift) Color.parseColor("#34D399") else accent)
        standbyBadgeTv.text = when {
            isActiveShift -> "● MONITORAMENTO ATIVO · 1ª marcação confirmada"
            isShiftDone -> "✓ JORNADA ENCERRADA · Notificação liberada"
            else -> "○ MODO ESPERA · Aguardando 1ª marcação do dia"
        }

        linkBadgeTv.setTextColor(textSec)
        linkBadgeTv.text = "Vínculo: \${snap.code} · Seq #\${snap.eventSeq}"

        if (!snap.hasFirstPunchToday) {
            workloadTv.text = "Carga hoje: Aguardando 1ª batida"
            remainingTv.text = "Sem notificações ou sobreposição até o 1º ponto do dia"
            remainingTv.setTextColor(textSec)
        } else {
            val liveRem = CompanionPrefs.computeLiveRemainingMinutes(snap)
            val remStr = if (liveRem <= 0) "Meta diária concluída!" else "Falta \${CompanionPrefs.formatDurationPt(liveRem)} (Saída ~\${snap.predictedExitStr})"
            workloadTv.text = "Trabalhado: \${snap.workedText} (\${snap.workloadPercent}%)"
            remainingTv.text = remStr
            remainingTv.setTextColor(if (liveRem <= 0) Color.parseColor("#34D399") else accent)
        }
        workloadTv.setTextColor(textMain)

        lunchTv.setTextColor(textSec)
        lunchTv.text = if (snap.lunchActive) {
            "Almoço ATIVO · Retorno previsto às \${snap.expectedLunchEndStr}"
        } else {
            "Almoço: Inativo · Próx: \${snap.nextPunchLabel}"
        }
        bankTv.setTextColor(Color.parseColor("#10B981"))
        bankTv.text = "Banco de Horas: \${snap.bankText}"
        punchesTv.text = "Hoje: \${snap.todayPunchesSummary}"
        themeSyncTv.text = "Tema sincronizado: \${t.themeName} (\${t.backgroundStyle})"
        syncTimeTv.text = if (snap.lastSyncEpoch > 0L) {
            val fmt = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
            "Última sincronização: \${fmt.format(Date(snap.lastSyncEpoch))}"
        } else {
            "Aguardando primeira sincronização com o App Web"
        }

        val isSimpl = snap.overlayMode == "simplified"
        buttonStyle(detailedModeBtn, if (!isSimpl) accent else muted, if (!isSimpl) accentFg else textMain, t.radiusStyle, if (!isSimpl) null else CompanionPrefs.withAlpha(accent, 0.3f))
        buttonStyle(simplifiedModeBtn, if (isSimpl) accent else muted, if (isSimpl) accentFg else textMain, t.radiusStyle, if (isSimpl) null else CompanionPrefs.withAlpha(accent, 0.3f))

        buttonStyle(openWebBtn, accent, accentFg, t.radiusStyle)
        buttonStyle(syncNowBtn, muted, textMain, t.radiusStyle, CompanionPrefs.withAlpha(accent, 0.3f))
        buttonStyle(overlayBtn, muted, accent, t.radiusStyle, CompanionPrefs.withAlpha(accent, 0.4f))
        buttonStyle(savePairBtn, Color.parseColor("#10B981"), Color.parseColor("#022C22"), t.radiusStyle)

        val hasOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)
        overlayPermBtn.text = if (hasOverlay) "✓ Exibir sobre outros apps: ATIVADO" else "Liberar: Exibir sobre outros apps"
        buttonStyle(overlayPermBtn, if (hasOverlay) Color.parseColor("#064E3B") else accent, if (hasOverlay) Color.parseColor("#6EE7B7") else accentFg, t.radiusStyle)

        val hasNotif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else true
        notifPermBtn.text = if (hasNotif) "✓ Notificações no Android: ATIVADAS" else "Liberar Notificações"
        buttonStyle(notifPermBtn, if (hasNotif) Color.parseColor("#064E3B") else muted, if (hasNotif) Color.parseColor("#6EE7B7") else textMain, t.radiusStyle)

        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val hasExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        alarmPermBtn.text = if (hasExact) "✓ Alarmes Exatos: ATIVADOS" else "Liberar Alarmes Exatos"
        buttonStyle(alarmPermBtn, if (hasExact) Color.parseColor("#064E3B") else muted, if (hasExact) Color.parseColor("#6EE7B7") else textMain, t.radiusStyle)

        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        val hasBattery = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || pm.isIgnoringBatteryOptimizations(packageName)
        batteryPermBtn.text = if (hasBattery) "✓ Sem restrição de bateria em 2º plano" else "Manter ativo em 2º plano (Bateria)"
        buttonStyle(batteryPermBtn, if (hasBattery) Color.parseColor("#064E3B") else muted, if (hasBattery) Color.parseColor("#6EE7B7") else textMain, t.radiusStyle)
    }

    private fun openOverlaySettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }
    }

    private fun openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
        }
    }

    private fun openBatteryOptimizationSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            } catch (_: Exception) {
                startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            }
        }
    }

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
            val standbyChannel = NotificationChannel(
                "pontofacil_standby",
                "Monitoramento em Espera",
                NotificationManager.IMPORTANCE_MIN
            ).apply {
                description = "Aguarda silenciosamente a primeira marcação do dia no App Web."
                setShowBadge(false)
            }
            val lunchChannel = NotificationChannel(
                "pontofacil_lunch_alarm",
                "Alarme de Retorno do Almoço",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Abre o App Web automaticamente quando o almoço terminar."
                enableVibration(true)
            }
            val statusChannel = NotificationChannel(
                "pontofacil_overlay_status",
                "Jornada em Tempo Real",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Exibe em tempo real quanto tempo falta para encerrar a carga horária do dia."
            }
            val punchChannel = NotificationChannel(
                "pontofacil_punch_events",
                "Alertas e Batidas Sincronizadas",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Confirmações de batida, pré-aviso do almoço, conclusão da carga e Banco de Horas."
                enableVibration(true)
            }
            nm.createNotificationChannel(standbyChannel)
            nm.createNotificationChannel(lunchChannel)
            nm.createNotificationChannel(statusChannel)
            nm.createNotificationChannel(punchChannel)
        }
    }

    private fun requestPostNotificationsIfNeeded(forceSettings: Boolean = false) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 100)
            } else if (forceSettings) {
                val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                }
                startActivity(intent)
            }
        }
    }
}
`;

  const companionSyncServiceKt = `package com.pontofacil.pernambucanas

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class CompanionSyncService : Service() {

    companion object {
        const val ACTION_START = "com.pontofacil.pernambucanas.COMPANION_START"
        const val ACTION_FORCE_SYNC = "com.pontofacil.pernambucanas.COMPANION_FORCE_SYNC"
        const val ACTION_WATCHDOG_PING = "com.pontofacil.pernambucanas.COMPANION_WATCHDOG_PING"
        const val BROADCAST_STATE_UPDATED = "com.pontofacil.pernambucanas.STATE_UPDATED"
        const val FG_NOTIF_ID = 3100
        const val WATCHDOG_ACTIVE_MS = 8 * 60_000L
        const val WATCHDOG_IDLE_MS = 10 * 60_000L
    }

    private val running = AtomicBoolean(false)
    private val executor = Executors.newSingleThreadExecutor()
    private val pollExecutor = Executors.newSingleThreadScheduledExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var sseLoopStarted = false
    private var lastNotifiedPunchStamp = ""
    private var networkCallbackRegistered = false

    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            if (running.get()) {
                executor.execute { fetchStateOnce() }
            }
        }
    }

    private val liveStatusTick = object : Runnable {
        override fun run() {
            if (running.get()) {
                val snap = CompanionPrefs.load(this@CompanionSyncService)
                if (!CompanionPrefs.shouldKeepActiveForeground(snap)) {
                    stopForegroundAndIdle(snap)
                    return
                }
                ensureNotificationStillVisible(snap)
                mainHandler.postDelayed(this, 60_000L)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running.set(true)
        registerNetworkWatcher()
    }

    private fun registerNetworkWatcher() {
        if (networkCallbackRegistered) return
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                cm.registerDefaultNetworkCallback(networkCallback)
                networkCallbackRegistered = true
            }
        } catch (_: Throwable) {}
    }

    private fun unregisterNetworkWatcher() {
        if (!networkCallbackRegistered) return
        try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.unregisterNetworkCallback(networkCallback)
        } catch (_: Throwable) {}
        networkCallbackRegistered = false
    }

    private fun startForegroundTyped(notif: Notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(FG_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(FG_NOTIF_ID, notif)
            }
        } catch (_: Exception) {
            try {
                startForeground(FG_NOTIF_ID, notif)
            } catch (_: Exception) {}
        }
    }

    private fun removeForegroundNotificationCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {}
        try {
            NotificationManagerCompat.from(this).cancel(FG_NOTIF_ID)
        } catch (_: Exception) {}
    }

    private fun stopForegroundAndIdle(snap: CompanionSnapshot) {
        running.set(false)
        mainHandler.removeCallbacks(liveStatusTick)
        cancelExactLunchAlarm()
        cancelStatusAlarm(4010)
        cancelStatusAlarm(4020)
        if (OverlayStatusService.isShowing && !OverlayStatusService.isManualPreview) {
            try {
                startService(Intent(this, OverlayStatusService::class.java).apply {
                    action = OverlayStatusService.ACTION_DISMISS_LUNCH
                })
            } catch (_: Exception) {}
        }
        removeForegroundNotificationCompat()
        SyncWatchdogReceiver.scheduleNext(this, WATCHDOG_IDLE_MS)
        stopSelf()
    }

    private fun ensureNotificationStillVisible(snap: CompanionSnapshot) {
        val notif = buildForegroundNotification(snap)
        var missing = false
        try {
            val nm = getSystemService(NotificationManager::class.java)
            missing = nm.activeNotifications.none { it.id == FG_NOTIF_ID }
        } catch (_: Exception) {}
        if (missing) {
            startForegroundTyped(notif)
        } else {
            refreshForegroundNotification(snap)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val snap = CompanionPrefs.load(this)
        if (!CompanionPrefs.shouldKeepActiveForeground(snap)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundTyped(buildForegroundNotification(snap))
            }
            stopForegroundAndIdle(snap)
            return START_NOT_STICKY
        }

        running.set(true)
        startForegroundTyped(buildForegroundNotification(snap))
        SyncWatchdogReceiver.scheduleNext(this, WATCHDOG_ACTIVE_MS)

        if (!sseLoopStarted) {
            sseLoopStarted = true
            startSseLoop()
            startFallbackPollLoop()
            mainHandler.removeCallbacks(liveStatusTick)
            mainHandler.postDelayed(liveStatusTick, 60_000L)
        }

        if (intent?.action == ACTION_FORCE_SYNC || intent?.action == ACTION_WATCHDOG_PING) {
            executor.execute { fetchStateOnce() }
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        val snap = CompanionPrefs.load(this)
        if (CompanionPrefs.shouldKeepActiveForeground(snap)) {
            SyncWatchdogReceiver.scheduleNext(this, 3_000L)
        } else {
            SyncWatchdogReceiver.scheduleNext(this, WATCHDOG_IDLE_MS)
        }
    }

    private fun buildForegroundNotification(snap: CompanionSnapshot): Notification {
        val accent = CompanionPrefs.parseColorSafe(snap.theme.accentHex, "#FACC15")
        if (!CompanionPrefs.shouldKeepActiveForeground(snap)) {
            val openMain = PendingIntent.getActivity(
                this,
                3100,
                Intent(this, MainActivity::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            return NotificationCompat.Builder(this, "pontofacil_standby")
                .setSmallIcon(android.R.drawable.ic_menu_recent_history)
                .setColor(accent)
                .setContentTitle("PontoFácil · Sincronizando")
                .setContentText("Verificando estado da jornada")
                .setSilent(true)
                .setOnlyAlertOnce(true)
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setContentIntent(openMain)
                .build()
        }

        val openWebPending = PendingIntent.getActivity(
            this,
            3100,
            CompanionPrefs.buildWebPunchIntent(this, "ongoing_status"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val liveRem = CompanionPrefs.computeLiveRemainingMinutes(snap)
        val remText = CompanionPrefs.formatDurationPt(liveRem)
        val title = if (snap.lunchActive) {
            "🍽️ Almoço ativo · Retorno às \${snap.expectedLunchEndStr}"
        } else if (liveRem <= 0) {
            "✅ Carga horária concluída (\${snap.workedText})"
        } else {
            "⏱️ Falta \$remText p/ encerrar · Saída ~\${snap.predictedExitStr}"
        }
        val body = "Trabalhado: \${snap.workedText} · Banco: \${snap.bankText} · Hoje: \${snap.todayPunchesSummary}"

        return NotificationCompat.Builder(this, "pontofacil_overlay_status")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setColor(accent)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openWebPending)
            .build()
    }

    private fun refreshForegroundNotification(snap: CompanionSnapshot) {
        if (!CompanionPrefs.shouldKeepActiveForeground(snap)) {
            removeForegroundNotificationCompat()
            return
        }
        try {
            NotificationManagerCompat.from(this).notify(FG_NOTIF_ID, buildForegroundNotification(snap))
        } catch (_: SecurityException) {}
    }

    private fun startSseLoop() {
        Thread {
            while (running.get()) {
                var conn: HttpURLConnection? = null
                try {
                    val snap = CompanionPrefs.load(this)
                    val base = snap.webAppUrl.trim().trimEnd('/')
                    val streamUrl = "$base/api/companion/stream?code=\${Uri.encode(snap.code)}"
                    conn = (URL(streamUrl).openConnection() as HttpURLConnection).apply {
                        requestMethod = "GET"
                        connectTimeout = 10_000
                        readTimeout = 45_000
                        setRequestProperty("Accept", "text/event-stream")
                    }
                    if (conn.responseCode in 200..299) {
                        BufferedReader(InputStreamReader(conn.inputStream)).use { reader ->
                            var line: String?
                            while (running.get()) {
                                line = reader.readLine() ?: break
                                if (line.startsWith("data:")) {
                                    val jsonText = line.removePrefix("data:").trim()
                                    if (jsonText.startsWith("{")) {
                                        handleStatePayload(JSONObject(jsonText))
                                    }
                                }
                            }
                        }
                    }
                } catch (_: Throwable) {
                } finally {
                    try {
                        conn?.disconnect()
                    } catch (_: Throwable) {}
                }

                if (!running.get()) break
                try {
                    Thread.sleep(4_000L)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }.start()
    }

    private fun startFallbackPollLoop() {
        pollExecutor.scheduleWithFixedDelay(
            { if (running.get()) fetchStateOnce() },
            5,
            30,
            TimeUnit.SECONDS
        )
    }

    private fun fetchStateOnce() {
        var conn: HttpURLConnection? = null
        try {
            val snap = CompanionPrefs.load(this)
            val base = snap.webAppUrl.trim().trimEnd('/')
            val url = "$base/api/companion/state?code=\${Uri.encode(snap.code)}"
            conn = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8_000
                readTimeout = 8_000
            }
            if (conn.responseCode in 200..299) {
                val body = conn.inputStream.bufferedReader().readText()
                val root = JSONObject(body)
                val stateJson = root.optJSONObject("state") ?: root
                if (stateJson.has("code")) {
                    handleStatePayload(stateJson)
                }
            }
        } catch (_: Throwable) {
        } finally {
            try {
                conn?.disconnect()
            } catch (_: Throwable) {}
        }
    }

    private fun handleStatePayload(stateJson: JSONObject) {
        val prev = CompanionPrefs.load(this)
        val snap = CompanionPrefs.updateFromJson(this, stateJson)

        mainHandler.post {
            PontoWidgetProvider.updateAllWidgets(this)
            sendBroadcast(Intent(BROADCAST_STATE_UPDATED).setPackage(packageName))

            val stamp = "\${snap.lastPunchType}@\${snap.lastPunchShortTime}"
            if (snap.hasFirstPunchToday &&
                snap.lastPunchShortTime.isNotBlank() &&
                stamp != lastNotifiedPunchStamp &&
                (prev.lastPunchShortTime != snap.lastPunchShortTime || prev.lastPunchType != snap.lastPunchType)
            ) {
                lastNotifiedPunchStamp = stamp
                notifyWebPunchConfirmed(snap)
            }

            if (!CompanionPrefs.shouldKeepActiveForeground(snap)) {
                if (!snap.hasFirstPunchToday) {
                    try {
                        NotificationManagerCompat.from(this).apply {
                            cancel(3205)
                            cancel(4002)
                            cancel(2001)
                            cancel(2002)
                        }
                    } catch (_: Exception) {}
                }
                stopForegroundAndIdle(snap)
                return@post
            }

            ensureNotificationStillVisible(snap)
            SyncWatchdogReceiver.scheduleNext(this, WATCHDOG_ACTIVE_MS)

            if (snap.lunchActive && snap.lunchTargetEpoch > 0L) {
                scheduleExactLunchAlarm(snap.lunchTargetEpoch, snap.expectedLunchEndStr)
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                    val overlaySvc = Intent(this, OverlayStatusService::class.java).apply {
                        action = OverlayStatusService.ACTION_AUTO_LUNCH
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        startForegroundService(overlaySvc)
                    } else {
                        startService(overlaySvc)
                    }
                }
            } else {
                cancelExactLunchAlarm()
                if (OverlayStatusService.isShowing) {
                    val overlaySvc = Intent(this, OverlayStatusService::class.java).apply {
                        action = if (OverlayStatusService.isManualPreview) {
                            OverlayStatusService.ACTION_UPDATE
                        } else {
                            OverlayStatusService.ACTION_DISMISS_LUNCH
                        }
                    }
                    startService(overlaySvc)
                }
            }

            if (snap.shiftActiveNow && !snap.workloadReached && snap.workloadTargetEpoch > System.currentTimeMillis() + 5_000L) {
                scheduleStatusAlarm(
                    requestCode = 4010,
                    targetEpochMs = snap.workloadTargetEpoch,
                    alarmKind = "workload",
                    summaryText = "Meta diária concluída (\${snap.workedText}). Saída prevista às \${snap.predictedExitStr} · Banco: \${snap.bankText}"
                )
            } else {
                cancelStatusAlarm(4010)
            }

            if (snap.hourlyBankReminderEnabled && snap.nextHourlyBankEpoch > System.currentTimeMillis() + 5_000L) {
                scheduleStatusAlarm(
                    requestCode = 4020,
                    targetEpochMs = snap.nextHourlyBankEpoch,
                    alarmKind = "hourly_bank",
                    summaryText = "Banco atual: \${snap.bankText} · Falta \${snap.remainingWorkText} (Saída ~\${snap.predictedExitStr})"
                )
            } else {
                cancelStatusAlarm(4020)
            }
        }

        sendAck(snap.code, snap.webAppUrl, snap.eventSeq)
    }

    private fun sendAck(code: String, webAppUrl: String, eventSeq: Int) {
        try {
            val base = webAppUrl.trim().trimEnd('/')
            val conn = (URL("$base/api/companion/ack").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 6_000
                readTimeout = 6_000
                setRequestProperty("Content-Type", "application/json")
            }
            val payload = JSONObject().apply {
                put("code", code)
                put("eventSeq", eventSeq)
                put("deviceLabel", "\${Build.MANUFACTURER} \${Build.MODEL}".trim())
            }
            conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            conn.responseCode
            conn.disconnect()
        } catch (_: Exception) {}
    }

    private fun scheduleExactLunchAlarm(targetEpochMs: Long, expectedEndStr: String) {
        val now = System.currentTimeMillis()
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager

        val preEpoch = targetEpochMs - 60_000L
        if (preEpoch > now + 2_000L) {
            val preIntent = Intent(this, LunchAlarmReceiver::class.java).apply {
                putExtra("expectedEndStr", expectedEndStr)
                putExtra("targetEpochMs", targetEpochMs)
                putExtra("isPreAlert", true)
            }
            val prePending = PendingIntent.getBroadcast(
                this,
                1002,
                preIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, preEpoch, prePending)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, preEpoch, prePending)
            }
        }

        if (targetEpochMs > now - 10_000L) {
            val intent = Intent(this, LunchAlarmReceiver::class.java).apply {
                putExtra("expectedEndStr", expectedEndStr)
                putExtra("targetEpochMs", targetEpochMs)
                putExtra("isPreAlert", false)
            }
            val pending = PendingIntent.getBroadcast(
                this,
                1001,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, targetEpochMs, pending)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, targetEpochMs, pending)
            }
        }
    }

    private fun cancelExactLunchAlarm() {
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (reqCode in listOf(1001, 1002)) {
            val pending = PendingIntent.getBroadcast(
                this,
                reqCode,
                Intent(this, LunchAlarmReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.cancel(pending)
        }
    }

    private fun scheduleStatusAlarm(requestCode: Int, targetEpochMs: Long, alarmKind: String, summaryText: String) {
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(this, StatusAlarmReceiver::class.java).apply {
            putExtra("alarmKind", alarmKind)
            putExtra("summaryText", summaryText)
            putExtra("targetEpochMs", targetEpochMs)
        }
        val pending = PendingIntent.getBroadcast(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, targetEpochMs, pending)
        } else {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, targetEpochMs, pending)
        }
    }

    private fun cancelStatusAlarm(requestCode: Int) {
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = PendingIntent.getBroadcast(
            this,
            requestCode,
            Intent(this, StatusAlarmReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        am.cancel(pending)
    }

    private fun notifyWebPunchConfirmed(snap: CompanionSnapshot) {
        val accent = CompanionPrefs.parseColorSafe(snap.theme.accentHex, "#FACC15")
        val openWebPending = PendingIntent.getActivity(
            this,
            3205,
            CompanionPrefs.buildWebPunchIntent(this, "punch_sync"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val title = when (snap.lastPunchType) {
            "almoco_ida" -> "🍽️ Almoço iniciado às \${snap.lastPunchShortTime}"
            "almoco_volta" -> "✅ Retorno do almoço às \${snap.lastPunchShortTime}"
            "saida" -> "🏁 Saída registrada às \${snap.lastPunchShortTime}"
            else -> "⏱️ Entrada registrada às \${snap.lastPunchShortTime}"
        }
        val body = if (snap.lunchActive) {
            "Sobreposição ativa! Retorno às \${snap.expectedLunchEndStr}. Falta da carga: \${snap.remainingWorkText}"
        } else if (snap.lastPunchType == "almoco_volta") {
            "Carga recalculada: falta \${snap.remainingWorkText} (Saída ~\${snap.predictedExitStr}) · Banco: \${snap.bankText}"
        } else if (snap.lastPunchType == "saida") {
            "Jornada encerrada · Trabalhado: \${snap.workedText} · Banco: \${snap.bankText}"
        } else {
            "Falta \${snap.remainingWorkText} (Saída ~\${snap.predictedExitStr}) · Banco: \${snap.bankText}"
        }
        val notif = NotificationCompat.Builder(this, "pontofacil_punch_events")
            .setSmallIcon(android.R.drawable.ic_menu_today)
            .setColor(accent)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setOngoing(false)
            .setAutoCancel(true)
            .setContentIntent(openWebPending)
            .build()
        try {
            NotificationManagerCompat.from(this).notify(3205, notif)
        } catch (_: SecurityException) {}
    }

    override fun onDestroy() {
        super.onDestroy()
        running.set(false)
        mainHandler.removeCallbacks(liveStatusTick)
        unregisterNetworkWatcher()
        executor.shutdownNow()
        pollExecutor.shutdownNow()
    }
}
`;

  const syncWatchdogReceiverKt = `package com.pontofacil.pernambucanas

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

class SyncWatchdogReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        Thread {
            val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
            val wakeLock = pm.newWakeLock(
                PowerManager.PARTIAL_WAKE_LOCK,
                "PontoFacil::WatchdogWake"
            )
            try {
                wakeLock.acquire(12_000L)
                performBackgroundSync(context)
            } catch (_: Throwable) {
            } finally {
                try {
                    if (wakeLock.isHeld) wakeLock.release()
                } catch (_: Exception) {}
                pending.finish()
            }
        }.start()
    }

    companion object {
        private const val REQUEST_CODE = 3900

        fun scheduleNext(ctx: Context, delayMs: Long) {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(ctx, SyncWatchdogReceiver::class.java)
            val pending = PendingIntent.getBroadcast(
                ctx,
                REQUEST_CODE,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val triggerAt = System.currentTimeMillis() + delayMs.coerceAtLeast(3_000L)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAt, pending)
                }
            } catch (_: SecurityException) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pending)
            }
        }

        fun checkNowAsync(ctx: Context) {
            val appCtx = ctx.applicationContext
            Thread {
                try {
                    performBackgroundSync(appCtx)
                } catch (_: Throwable) {}
            }.start()
        }

        fun performBackgroundSync(ctx: Context) {
            val prev = CompanionPrefs.load(ctx)
            var latest = prev
            var conn: HttpURLConnection? = null
            try {
                val base = prev.webAppUrl.trim().trimEnd('/')
                val url = "$base/api/companion/state?code=\${Uri.encode(prev.code)}"
                conn = (URL(url).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 8_000
                    readTimeout = 8_000
                }
                if (conn.responseCode in 200..299) {
                    val body = conn.inputStream.bufferedReader().readText()
                    val root = JSONObject(body)
                    val stateJson = root.optJSONObject("state") ?: root
                    if (stateJson.has("code")) {
                        latest = CompanionPrefs.updateFromJson(ctx, stateJson)
                    }
                }
            } catch (_: Throwable) {
            } finally {
                try {
                    conn?.disconnect()
                } catch (_: Throwable) {}
            }

            Handler(Looper.getMainLooper()).post {
                PontoWidgetProvider.updateAllWidgets(ctx)
                ctx.sendBroadcast(Intent(CompanionSyncService.BROADCAST_STATE_UPDATED).setPackage(ctx.packageName))
            }

            if (CompanionPrefs.shouldKeepActiveForeground(latest)) {
                val svc = Intent(ctx, CompanionSyncService::class.java).apply {
                    action = CompanionSyncService.ACTION_WATCHDOG_PING
                }
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        ctx.startForegroundService(svc)
                    } else {
                        ctx.startService(svc)
                    }
                } catch (_: Exception) {}
                scheduleNext(ctx, CompanionSyncService.WATCHDOG_ACTIVE_MS)
            } else {
                try {
                    NotificationManagerCompat.from(ctx).cancel(CompanionSyncService.FG_NOTIF_ID)
                } catch (_: Exception) {}
                if (latest.hasFirstPunchToday && CompanionPrefs.isShiftEnded(latest) &&
                    prev.lastPunchShortTime.isNotBlank() &&
                    (prev.lastPunchShortTime != latest.lastPunchShortTime || prev.lastPunchType != latest.lastPunchType)
                ) {
                    val accent = CompanionPrefs.parseColorSafe(latest.theme.accentHex, "#FACC15")
                    val openPending = PendingIntent.getActivity(
                        ctx,
                        3205,
                        CompanionPrefs.buildWebPunchIntent(ctx, "punch_sync"),
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                    val exitNotif = NotificationCompat.Builder(ctx, "pontofacil_punch_events")
                        .setSmallIcon(android.R.drawable.ic_menu_today)
                        .setColor(accent)
                        .setContentTitle("🏁 Saída registrada às \${latest.lastPunchShortTime}")
                        .setContentText("Jornada encerrada · Trabalhado: \${latest.workedText} · Banco: \${latest.bankText}")
                        .setPriority(NotificationCompat.PRIORITY_HIGH)
                        .setOngoing(false)
                        .setAutoCancel(true)
                        .setContentIntent(openPending)
                        .build()
                    try {
                        NotificationManagerCompat.from(ctx).notify(3205, exitNotif)
                    } catch (_: SecurityException) {}
                }
                scheduleNext(ctx, CompanionSyncService.WATCHDOG_IDLE_MS)
            }
        }
    }
}
`;

  const receiverKt = `package com.pontofacil.pernambucanas

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

class LunchAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val snap = CompanionPrefs.load(context)
        if (!snap.hasFirstPunchToday || !snap.lunchActive) return

        val isPreAlert = intent.getBooleanExtra("isPreAlert", false)
        val expectedEndStr = intent.getStringExtra("expectedEndStr") ?: snap.expectedLunchEndStr
        val targetEpochMs = intent.getLongExtra("targetEpochMs", snap.lunchTargetEpoch)
        val accent = CompanionPrefs.parseColorSafe(snap.theme.accentHex, "#FACC15")

        if (isPreAlert) {
            if (targetEpochMs > 0L && CompanionPrefs.getLastHandledPreLunchTarget(context) == targetEpochMs) return
            if (targetEpochMs > 0L) CompanionPrefs.setLastHandledPreLunchTarget(context, targetEpochMs)

            val prePending = PendingIntent.getActivity(
                context,
                2002,
                CompanionPrefs.buildWebPunchIntent(context, "lunch_pre_alert"),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val preNotif = NotificationCompat.Builder(context, "pontofacil_punch_events")
                .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
                .setColor(accent)
                .setContentTitle("⏳ Falta 1 minuto para encerrar o almoço")
                .setContentText("Prepare-se para bater a volta às $expectedEndStr no App Web.")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(prePending)
                .build()
            try {
                NotificationManagerCompat.from(context).notify(2002, preNotif)
            } catch (_: SecurityException) {}
            return
        }

        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "PontoFacil::LunchWakeLock"
        )
        wakeLock.acquire(15_000L)

        val openWebIntent = CompanionPrefs.buildWebPunchIntent(context, "lunch_alarm")

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)) {
            if (snap.autoOpenWebOnLunchEnd &&
                (targetEpochMs == 0L || CompanionPrefs.getLastHandledLaunchTarget(context) != targetEpochMs)
            ) {
                if (targetEpochMs > 0L) CompanionPrefs.setLastHandledLaunchTarget(context, targetEpochMs)
                CompanionPrefs.openWebAppToPunch(context, "lunch_alarm")
            }
        }

        val fullScreenPending = PendingIntent.getActivity(
            context,
            2001,
            openWebIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, "pontofacil_lunch_alarm")
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setColor(accent)
            .setContentTitle("⏰ Fim do Almoço ($expectedEndStr)")
            .setContentText("Toque para abrir o App Web PontoFácil e bater seu ponto de retorno.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setContentIntent(fullScreenPending)
            .setFullScreenIntent(fullScreenPending, true)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(2001, notification)
        } catch (_: SecurityException) {}
    }
}
`;

  const overlayStatusServiceKt = `package com.pontofacil.pernambucanas

import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.app.NotificationCompat

class OverlayStatusService : Service() {

    companion object {
        const val ACTION_UPDATE = "com.pontofacil.pernambucanas.OVERLAY_UPDATE"
        const val ACTION_SHOW_MANUAL = "com.pontofacil.pernambucanas.OVERLAY_SHOW_MANUAL"
        const val ACTION_AUTO_LUNCH = "com.pontofacil.pernambucanas.OVERLAY_AUTO_LUNCH"
        const val ACTION_DISMISS_LUNCH = "com.pontofacil.pernambucanas.OVERLAY_DISMISS_LUNCH"
        const val NOTIF_ID = 3001

        @Volatile
        var isShowing: Boolean = false
        @Volatile
        var isManualPreview: Boolean = false
    }

    private var windowManager: WindowManager? = null
    private var overlayView: LinearLayout? = null
    private var headerRow: LinearLayout? = null
    private var titleTv: TextView? = null
    private var modeToggleTv: TextView? = null
    private var countdownTv: TextView? = null
    private var workloadTv: TextView? = null
    private var bankTv: TextView? = null
    private var closeTv: TextView? = null
    private var punchWebBtn: Button? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private val tickerHandler = Handler(Looper.getMainLooper())

    private val tickRunnable = object : Runnable {
        override fun run() {
            renderOverlaySnapshot()
            if (isShowing) {
                tickerHandler.postDelayed(this, 1000L)
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val snap = CompanionPrefs.load(this)
        when (intent?.action) {
            ACTION_SHOW_MANUAL -> isManualPreview = true
            ACTION_AUTO_LUNCH -> isManualPreview = false
            ACTION_DISMISS_LUNCH -> {
                if (!snap.lunchActive && !isManualPreview) {
                    stopSelf()
                    return START_NOT_STICKY
                }
            }
        }

        if (!isManualPreview && (!snap.hasFirstPunchToday || !snap.lunchActive || CompanionPrefs.isShiftEnded(snap))) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            }
            stopSelf()
            return START_NOT_STICKY
        }

        val accent = CompanionPrefs.parseColorSafe(snap.theme.accentHex, "#FACC15")
        val openWebPending = PendingIntent.getActivity(
            this,
            3001,
            CompanionPrefs.buildWebPunchIntent(this, "overlay_notif"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val fgNotif = NotificationCompat.Builder(this, "pontofacil_overlay_status")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setColor(accent)
            .setContentTitle(
                if (snap.lunchActive) "🍽️ Almoço até \${snap.expectedLunchEndStr}" else "PontoFácil · \${snap.bankText}"
            )
            .setContentText("\${snap.remainingWorkText} · Toque para abrir o App Web")
            .setOngoing(true)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openWebPending)
            .build()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIF_ID, fgNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIF_ID, fgNotif)
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
            ensureOverlayCreated()
            isShowing = true
            tickerHandler.removeCallbacks(tickRunnable)
            tickerHandler.post(tickRunnable)
        }
        return START_STICKY
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        v.toFloat(),
        resources.displayMetrics
    ).toInt()

    private fun radiusPx(style: String, control: Boolean = false): Float {
        return when (style) {
            "sharp" -> dp(if (control) 6 else 8).toFloat()
            "soft" -> dp(if (control) 14 else 22).toFloat()
            else -> dp(if (control) 10 else 16).toFloat()
        }
    }

    private fun toggleOverlayMode() {
        val cur = CompanionPrefs.load(this@OverlayStatusService)
        val nextMode = if (cur.overlayMode == "simplified") "detailed" else "simplified"
        CompanionPrefs.setOverlayMode(this@OverlayStatusService, nextMode)
        CompanionPrefs.pushOverlayModeToServerAsync(this@OverlayStatusService, nextMode)
        sendBroadcast(Intent(CompanionSyncService.BROADCAST_STATE_UPDATED).setPackage(packageName))
        renderOverlaySnapshot()
    }

    private fun ensureOverlayCreated() {
        if (overlayView != null) return
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(9), dp(12), dp(9))
        }

        val hRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        headerRow = hRow

        titleTv = TextView(this).apply {
            textSize = 10f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, dp(8), 0)
        }

        modeToggleTv = TextView(this).apply {
            textSize = 9.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(6), dp(2), dp(6), dp(2))
            setOnClickListener { toggleOverlayMode() }
        }

        closeTv = TextView(this).apply {
            text = "✕"
            textSize = 13f
            setPadding(dp(8), 0, dp(2), 0)
            setOnClickListener {
                isManualPreview = false
                stopSelf()
            }
        }

        hRow.addView(titleTv, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        hRow.addView(modeToggleTv, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            marginEnd = dp(4)
        })
        hRow.addView(closeTv)
        container.addView(hRow)

        countdownTv = TextView(this).apply {
            textSize = 20f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setPadding(0, dp(3), 0, dp(2))
        }
        workloadTv = TextView(this).apply {
            textSize = 11f
        }
        bankTv = TextView(this).apply {
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(2), 0, dp(7))
        }
        punchWebBtn = Button(this).apply {
            textSize = 11f
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            setPadding(dp(10), dp(5), dp(10), dp(5))
            setOnClickListener {
                CompanionPrefs.openWebAppToPunch(this@OverlayStatusService, "overlay_button")
            }
        }

        container.addView(countdownTv)
        container.addView(workloadTv)
        container.addView(bankTv)
        container.addView(punchWebBtn)

        val typeFlag = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            typeFlag,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = dp(14)
            y = dp(96)
        }

        container.setOnTouchListener(object : View.OnTouchListener {
            private var startX = 0
            private var startY = 0
            private var touchX = 0f
            private var touchY = 0f
            private var moved = false
            private var longPressed = false
            private val longPressHandler = Handler(Looper.getMainLooper())
            private val longPressRunnable = Runnable {
                if (!moved) {
                    longPressed = true
                    toggleOverlayMode()
                    Toast.makeText(
                        this@OverlayStatusService,
                        if (CompanionPrefs.load(this@OverlayStatusService).overlayMode == "simplified")
                            "Sobreposição: Somente contagem"
                        else "Sobreposição: Detalhada",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }

            override fun onTouch(v: View?, event: MotionEvent): Boolean {
                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        startX = params.x
                        startY = params.y
                        touchX = event.rawX
                        touchY = event.rawY
                        moved = false
                        longPressed = false
                        longPressHandler.postDelayed(longPressRunnable, 480L)
                        return true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = (event.rawX - touchX).toInt()
                        val dy = (event.rawY - touchY).toInt()
                        if (kotlin.math.abs(dx) > 6 || kotlin.math.abs(dy) > 6) {
                            moved = true
                            longPressHandler.removeCallbacks(longPressRunnable)
                        }
                        params.x = startX + dx
                        params.y = startY + dy
                        windowManager?.updateViewLayout(container, params)
                        return true
                    }
                    MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                        longPressHandler.removeCallbacks(longPressRunnable)
                        if (!moved && !longPressed && event.action == MotionEvent.ACTION_UP) {
                            CompanionPrefs.openWebAppToPunch(this@OverlayStatusService, "overlay_tap")
                        }
                        return true
                    }
                }
                return false
            }
        })

        layoutParams = params
        overlayView = container
        windowManager?.addView(container, params)
    }

    private fun renderOverlaySnapshot() {
        val snap = CompanionPrefs.load(this)
        val container = overlayView ?: return
        val t = snap.theme
        val now = System.currentTimeMillis()

        if (!isManualPreview && (!snap.hasFirstPunchToday || !snap.lunchActive || CompanionPrefs.isShiftEnded(snap))) {
            stopSelf()
            return
        }

        val accent = CompanionPrefs.parseColorSafe(t.accentHex, "#FACC15")
        val accentFg = CompanionPrefs.parseColorSafe(t.accentFgHex, "#09090B")
        val surface = CompanionPrefs.parseColorSafe(t.surfaceHex, "#11141C")
        val textMain = CompanionPrefs.parseColorSafe(t.textHex, "#F8FAFC")
        val textSec = CompanionPrefs.parseColorSafe(t.textSecondaryHex, "#CBD5E1")
        val isSimplified = snap.overlayMode == "simplified"

        val isLunchUrgent = snap.lunchActive && snap.lunchTargetEpoch > 0L && (snap.lunchTargetEpoch - now) <= 0L
        val borderColor = if (isLunchUrgent) Color.parseColor("#EF4444") else accent

        container.background = GradientDrawable().apply {
            setColor(CompanionPrefs.withAlpha(surface, 0.94f))
            cornerRadius = if (isSimplified) radiusPx(t.radiusStyle, control = true) else radiusPx(t.radiusStyle)
            setStroke(if (isSimplified) dp(1) else dp(2), borderColor)
        }

        if (isSimplified) {
            // Ultra-compact mode: strictly ONLY the countdown digits, nothing else
            headerRow?.visibility = View.GONE
            workloadTv?.visibility = View.GONE
            bankTv?.visibility = View.GONE
            punchWebBtn?.visibility = View.GONE
            container.setPadding(dp(8), dp(3), dp(8), dp(3))
            countdownTv?.setPadding(0, 0, 0, 0)
            countdownTv?.textSize = 14.5f
            countdownTv?.gravity = Gravity.CENTER

            if (snap.lunchActive && snap.lunchTargetEpoch > 0L) {
                val diffSec = ((snap.lunchTargetEpoch - now) / 1000L)
                if (diffSec > 0L) {
                    val mins = diffSec / 60L
                    val secs = diffSec % 60L
                    countdownTv?.text = String.format("%02d:%02d", mins, secs)
                    countdownTv?.setTextColor(accent)
                } else {
                    countdownTv?.text = "00:00"
                    countdownTv?.setTextColor(Color.parseColor("#F87171"))
                    if (snap.autoOpenWebOnLunchEnd &&
                        CompanionPrefs.getLastHandledLaunchTarget(this) != snap.lunchTargetEpoch
                    ) {
                        CompanionPrefs.setLastHandledLaunchTarget(this, snap.lunchTargetEpoch)
                        CompanionPrefs.openWebAppToPunch(this, "lunch_overlay_zero")
                    }
                }
            } else {
                val liveRem = CompanionPrefs.computeLiveRemainingMinutes(snap, now)
                countdownTv?.text = if (!snap.hasFirstPunchToday) {
                    "--:--"
                } else if (liveRem <= 0) {
                    "00:00"
                } else {
                    String.format("%02d:%02d", liveRem / 60, liveRem % 60)
                }
                countdownTv?.setTextColor(if (liveRem <= 0 && snap.hasFirstPunchToday) Color.parseColor("#34D399") else accent)
            }
            return
        }

        headerRow?.visibility = View.VISIBLE
        workloadTv?.visibility = View.VISIBLE
        bankTv?.visibility = View.VISIBLE
        punchWebBtn?.visibility = View.VISIBLE
        container.setPadding(dp(13), dp(10), dp(13), dp(10))
        countdownTv?.setPadding(0, dp(3), 0, dp(2))
        countdownTv?.textSize = 20f
        countdownTv?.gravity = Gravity.START

        modeToggleTv?.apply {
            text = "Simples"
            setTextColor(accent)
            background = GradientDrawable().apply {
                setColor(CompanionPrefs.withAlpha(accent, 0.14f))
                cornerRadius = dp(6).toFloat()
                setStroke(dp(1), CompanionPrefs.withAlpha(accent, 0.45f))
            }
        }
        closeTv?.setTextColor(textSec)

        punchWebBtn?.background = GradientDrawable().apply {
            setColor(if (isLunchUrgent) Color.parseColor("#EF4444") else accent)
            cornerRadius = radiusPx(t.radiusStyle, control = true)
        }
        punchWebBtn?.setTextColor(if (isLunchUrgent) Color.WHITE else accentFg)

        if (snap.lunchActive && snap.lunchTargetEpoch > 0L) {
            val diffSec = ((snap.lunchTargetEpoch - now) / 1000L)
            if (diffSec > 0L) {
                val mins = diffSec / 60L
                val secs = diffSec % 60L
                titleTv?.text = "🍽️ ALMOÇO · VOLTA \${snap.expectedLunchEndStr}"
                titleTv?.setTextColor(accent)
                countdownTv?.text = String.format("%02d:%02d", mins, secs)
                countdownTv?.setTextColor(accent)
                punchWebBtn?.text = "Abrir App Web (\${snap.nextPunchLabel})"
            } else {
                titleTv?.text = "⏰ ALMOÇO CONCLUÍDO!"
                titleTv?.setTextColor(Color.parseColor("#F87171"))
                countdownTv?.text = "00:00 · BATER"
                countdownTv?.setTextColor(Color.parseColor("#F87171"))
                punchWebBtn?.text = "BATER PONTO NO WEB"

                if (snap.autoOpenWebOnLunchEnd &&
                    CompanionPrefs.getLastHandledLaunchTarget(this) != snap.lunchTargetEpoch
                ) {
                    CompanionPrefs.setLastHandledLaunchTarget(this, snap.lunchTargetEpoch)
                    CompanionPrefs.openWebAppToPunch(this, "lunch_overlay_zero")
                }
            }
        } else {
            val liveRem = CompanionPrefs.computeLiveRemainingMinutes(snap, now)
            titleTv?.text = "PONTOFÁCIL · AO VIVO"
            titleTv?.setTextColor(accent)
            countdownTv?.text = if (!snap.hasFirstPunchToday) {
                "Em espera"
            } else if (liveRem <= 0) {
                "Meta OK!"
            } else {
                "Falta \${CompanionPrefs.formatDurationPt(liveRem)}"
            }
            countdownTv?.setTextColor(textMain)
            punchWebBtn?.text = "Bater Ponto no Web"
        }

        val liveRem = CompanionPrefs.computeLiveRemainingMinutes(snap, now)
        workloadTv?.text = if (!snap.hasFirstPunchToday) {
            "Aguardando 1ª marcação do dia"
        } else {
            "Trab: \${snap.workedText} · Falta \${CompanionPrefs.formatDurationPt(liveRem)} (~\${snap.predictedExitStr})"
        }
        workloadTv?.setTextColor(
            if (snap.workloadReached) Color.parseColor("#10B981") else textSec
        )
        bankTv?.text = "Banco: \${snap.bankText}"
        bankTv?.setTextColor(Color.parseColor("#10B981"))
    }

    override fun onDestroy() {
        super.onDestroy()
        isShowing = false
        isManualPreview = false
        tickerHandler.removeCallbacks(tickRunnable)
        overlayView?.let { v ->
            try {
                windowManager?.removeView(v)
            } catch (_: Exception) {}
        }
        overlayView = null
    }
}
`;

  const statusAlarmReceiverKt = `package com.pontofacil.pernambucanas

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

class StatusAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val snap = CompanionPrefs.load(context)
        if (!CompanionPrefs.shouldKeepActiveForeground(snap)) return

        val kind = intent.getStringExtra("alarmKind") ?: "hourly_bank"
        val targetEpochMs = intent.getLongExtra("targetEpochMs", 0L)
        if (kind == "workload") {
            if (targetEpochMs > 0L && CompanionPrefs.getLastHandledWorkloadTarget(context) == targetEpochMs) return
            if (targetEpochMs > 0L) CompanionPrefs.setLastHandledWorkloadTarget(context, targetEpochMs)
        } else {
            if (targetEpochMs > 0L && CompanionPrefs.getLastHandledHourlyTarget(context) == targetEpochMs) return
            if (targetEpochMs > 0L) CompanionPrefs.setLastHandledHourlyTarget(context, targetEpochMs)
        }

        val accent = CompanionPrefs.parseColorSafe(snap.theme.accentHex, "#FACC15")
        val openPending = PendingIntent.getActivity(
            context,
            4001,
            CompanionPrefs.buildWebPunchIntent(context, "status_alarm"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = if (kind == "workload") {
            "✅ Carga Horária do Dia Concluída!"
        } else {
            "⏱️ Banco de Horas & Carga (1h)"
        }
        val body = intent.getStringExtra("summaryText")
            ?: "Banco: \${snap.bankText} · Falta: \${snap.remainingWorkText}"

        val notif = NotificationCompat.Builder(context, "pontofacil_punch_events")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setColor(accent)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setAutoCancel(true)
            .setContentIntent(openPending)
            .build()
        try {
            NotificationManagerCompat.from(context).notify(4002, notif)
        } catch (_: SecurityException) {}
    }
}
`;

  const bootCompletedReceiverKt = `package com.pontofacil.pernambucanas

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            SyncWatchdogReceiver.checkNowAsync(context)
        }
    }
}
`;

  const widgetProviderKt = `package com.pontofacil.pernambucanas

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.widget.RemoteViews

class PontoWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (appWidgetId in appWidgetIds) {
            updateSingleWidget(context, appWidgetManager, appWidgetId)
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == "com.pontofacil.pernambucanas.WIDGET_REFRESH") {
            SyncWatchdogReceiver.checkNowAsync(context)
            updateAllWidgets(context)
        }
    }

    companion object {
        fun updateAllWidgets(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                ComponentName(context, PontoWidgetProvider::class.java)
            )
            for (id in ids) {
                updateSingleWidget(context, manager, id)
            }
        }

        private fun createRoundedCardBitmap(
            widthPx: Int,
            heightPx: Int,
            fillColor: Int,
            strokeColor: Int?,
            radiusPx: Float
        ): Bitmap {
            val bmp = Bitmap.createBitmap(widthPx, heightPx, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            val rect = RectF(2f, 2f, widthPx - 2f, heightPx - 2f)
            val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                style = Paint.Style.FILL
                color = fillColor
            }
            canvas.drawRoundRect(rect, radiusPx, radiusPx, fillPaint)
            if (strokeColor != null) {
                val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = 3f
                    color = strokeColor
                }
                canvas.drawRoundRect(rect, radiusPx, radiusPx, strokePaint)
            }
            return bmp
        }

        private fun updateSingleWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int
        ) {
            val snap = CompanionPrefs.load(context)
            val t = snap.theme
            val views = RemoteViews(context.packageName, R.layout.ponto_widget)

            val accent = CompanionPrefs.parseColorSafe(t.accentHex, "#FACC15")
            val accentFg = CompanionPrefs.parseColorSafe(t.accentFgHex, "#09090B")
            val surface = CompanionPrefs.parseColorSafe(t.surfaceHex, "#11141C")
            val muted = CompanionPrefs.parseColorSafe(t.surfaceMutedHex, "#181D28")
            val textMain = CompanionPrefs.parseColorSafe(t.textHex, "#F8FAFC")
            val textSec = CompanionPrefs.parseColorSafe(t.textSecondaryHex, "#CBD5E1")

            val cardRad = when (t.radiusStyle) {
                "sharp" -> 14f
                "soft" -> 42f
                else -> 28f
            }
            val btnRad = when (t.radiusStyle) {
                "sharp" -> 10f
                "soft" -> 22f
                else -> 16f
            }

            views.setImageViewBitmap(
                R.id.widget_bg_img,
                createRoundedCardBitmap(480, 260, CompanionPrefs.withAlpha(surface, 0.94f), CompanionPrefs.withAlpha(accent, 0.55f), cardRad)
            )
            views.setImageViewBitmap(
                R.id.widget_punch_bg_img,
                createRoundedCardBitmap(320, 68, accent, null, btnRad)
            )
            views.setImageViewBitmap(
                R.id.widget_refresh_bg_img,
                createRoundedCardBitmap(140, 68, muted, CompanionPrefs.withAlpha(accent, 0.3f), btnRad)
            )

            views.setTextColor(R.id.widget_brand_title, accent)
            views.setTextColor(R.id.widget_worked_text, textMain)
            views.setTextColor(R.id.widget_lunch_text, textSec)
            views.setTextColor(R.id.widget_punches_text, textSec)
            views.setTextColor(R.id.widget_punch_text, accentFg)
            views.setTextColor(R.id.widget_refresh_text, textMain)

            views.setTextViewText(R.id.widget_bank_text, snap.bankText)
            if (!snap.hasFirstPunchToday) {
                views.setTextViewText(R.id.widget_worked_text, "Em espera · Aguardando 1ª marcação")
                views.setTextViewText(R.id.widget_lunch_text, "Próximo: \${snap.nextPunchLabel}")
            } else {
                val liveRem = CompanionPrefs.computeLiveRemainingMinutes(snap)
                views.setTextViewText(
                    R.id.widget_worked_text,
                    if (liveRem <= 0) "Meta OK (\${snap.workedText})"
                    else "Falta \${CompanionPrefs.formatDurationPt(liveRem)} · Saída ~\${snap.predictedExitStr}"
                )
                views.setTextViewText(
                    R.id.widget_lunch_text,
                    if (snap.lunchActive) {
                        "🍽️ Almoço ativo · Volta às \${snap.expectedLunchEndStr}"
                    } else {
                        "Trabalhado: \${snap.workedText} · Próx: \${snap.nextPunchLabel}"
                    }
                )
            }
            views.setTextViewText(R.id.widget_punches_text, snap.todayPunchesSummary)

            val punchPending = PendingIntent.getActivity(
                context,
                5001,
                CompanionPrefs.buildWebPunchIntent(context, "home_widget"),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_punch_btn, punchPending)

            val refreshIntent = Intent(context, PontoWidgetProvider::class.java).apply {
                action = "com.pontofacil.pernambucanas.WIDGET_REFRESH"
            }
            val refreshPending = PendingIntent.getBroadcast(
                context,
                5002,
                refreshIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_refresh_btn, refreshPending)

            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}
`;

  const widgetInfoXml = `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="250dp"
    android:minHeight="110dp"
    android:targetCellWidth="4"
    android:targetCellHeight="2"
    android:updatePeriodMillis="1800000"
    android:initialLayout="@layout/ponto_widget"
    android:resizeMode="horizontal|vertical"
    android:widgetCategory="home_screen" />
`;

  const widgetLayoutXml = `<?xml version="1.0" encoding="utf-8"?>
<FrameLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent">

    <ImageView
        android:id="@+id/widget_bg_img"
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:scaleType="fitXY"
        android:contentDescription="" />

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="match_parent"
        android:orientation="vertical"
        android:padding="12dp">

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:orientation="horizontal"
            android:gravity="center_vertical">

            <TextView
                android:id="@+id/widget_brand_title"
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="PONTOFÁCIL · HOJE"
                android:textColor="#FACC15"
                android:textSize="10sp"
                android:textStyle="bold" />

            <TextView
                android:id="@+id/widget_bank_text"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="+00h 00m"
                android:textColor="#10B981"
                android:textSize="11sp"
                android:textStyle="bold" />
        </LinearLayout>

        <TextView
            android:id="@+id/widget_worked_text"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="4dp"
            android:text="Em espera · Aguardando 1ª marcação"
            android:textColor="#FFFFFF"
            android:textSize="13sp"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/widget_lunch_text"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="2dp"
            android:text="Próximo: Entrada"
            android:textColor="#CBD5E1"
            android:textSize="11sp" />

        <TextView
            android:id="@+id/widget_punches_text"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="3dp"
            android:maxLines="1"
            android:ellipsize="end"
            android:text="Sem batidas hoje"
            android:textColor="#94A3B8"
            android:textSize="10sp" />

        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="8dp"
            android:orientation="horizontal">

            <FrameLayout
                android:id="@+id/widget_punch_btn"
                android:layout_width="0dp"
                android:layout_height="34dp"
                android:layout_weight="1"
                android:layout_marginEnd="6dp">

                <ImageView
                    android:id="@+id/widget_punch_bg_img"
                    android:layout_width="match_parent"
                    android:layout_height="match_parent"
                    android:scaleType="fitXY"
                    android:contentDescription="" />

                <TextView
                    android:id="@+id/widget_punch_text"
                    android:layout_width="match_parent"
                    android:layout_height="match_parent"
                    android:gravity="center"
                    android:text="Bater Ponto no Web"
                    android:textColor="#09090B"
                    android:textSize="11sp"
                    android:textStyle="bold" />
            </FrameLayout>

            <FrameLayout
                android:id="@+id/widget_refresh_btn"
                android:layout_width="86dp"
                android:layout_height="34dp">

                <ImageView
                    android:id="@+id/widget_refresh_bg_img"
                    android:layout_width="match_parent"
                    android:layout_height="match_parent"
                    android:scaleType="fitXY"
                    android:contentDescription="" />

                <TextView
                    android:id="@+id/widget_refresh_text"
                    android:layout_width="match_parent"
                    android:layout_height="match_parent"
                    android:gravity="center"
                    android:text="Atualizar"
                    android:textColor="#F8FAFC"
                    android:textSize="10sp"
                    android:textStyle="bold" />
            </FrameLayout>
        </LinearLayout>
    </LinearLayout>
</FrameLayout>
`;

  const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.enableJetifier=false
kotlin.code.style=official
`;

  const githubActionYml = `name: Gerar APK PontoFacil Companion

on:
  workflow_dispatch:
  push:
    branches: [ main, master ]

jobs:
  build-apk:
    runs-on: ubuntu-latest
    steps:
      - name: Baixar codigo
        uses: actions/checkout@v4

      - name: Configurar Java 17
        uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'

      - name: Configurar Android SDK
        uses: android-actions/setup-android@v3

      - name: Configurar Gradle
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.7'

      - name: Compilar APK Debug
        run: |
          if [ -f "PontoFacilAndroid/settings.gradle.kts" ]; then
            cd PontoFacilAndroid
          fi
          gradle assembleDebug --no-daemon

      - name: Publicar APK para Download
        uses: actions/upload-artifact@v4
        with:
          name: PontoFacil-Companion-APK
          path: "**/app/build/outputs/apk/debug/app-debug.apk"
`;

  const readmeTxt = `PontoFácil Pernambucanas — Companion Android (Extensão do App Web)
==================================================================

App Web vinculado: ${safeUrl}
Código de Vínculo: ${safePairCode}

COMO ESTE APP FUNCIONA (EXTENSÃO NATIVA DO APP WEB):
1. Aguarda em modo espera silencioso até a sua 1ª marcação do dia no App Web;
2. Espelha ao vivo as cores, tema claro/escuro e fundo animado configurados no App Web;
3. Exibe notificação contínua com quanto tempo falta para encerrar a carga diária (recalculado após a volta do almoço);
4. Abre automaticamente a sobreposição de tela durante o almoço (com alternância Detalhado / Simplificado) e fecha assim que você confirma a volta no App Web;
5. Atualiza o Widget da Tela Inicial com o mesmo tema do App Web.
`;

  const zipEntries: ZipEntryInput[] = [
    { name: 'PontoFacilAndroid/gradle.properties', content: gradleProperties },
    { name: 'PontoFacilAndroid/settings.gradle.kts', content: settingsGradle },
    { name: 'PontoFacilAndroid/build.gradle.kts', content: rootBuildGradle },
    { name: 'PontoFacilAndroid/app/build.gradle.kts', content: appBuildGradle },
    { name: 'PontoFacilAndroid/app/src/main/AndroidManifest.xml', content: manifestXml },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/CompanionPrefs.kt',
      content: companionPrefsKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/MainActivity.kt',
      content: mainActivityKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/CompanionSyncService.kt',
      content: companionSyncServiceKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/SyncWatchdogReceiver.kt',
      content: syncWatchdogReceiverKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/LunchAlarmReceiver.kt',
      content: receiverKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/OverlayStatusService.kt',
      content: overlayStatusServiceKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/StatusAlarmReceiver.kt',
      content: statusAlarmReceiverKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/BootCompletedReceiver.kt',
      content: bootCompletedReceiverKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/PontoWidgetProvider.kt',
      content: widgetProviderKt,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/res/xml/ponto_widget_info.xml',
      content: widgetInfoXml,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/res/layout/ponto_widget.xml',
      content: widgetLayoutXml,
    },
    { name: 'PontoFacilAndroid/.github/workflows/build-apk.yml', content: githubActionYml },
    { name: 'PontoFacilAndroid/README-ANDROID.txt', content: readmeTxt },
  ];

  // Include crisp launcher icon if available in public/
  const iconCandidate = path.resolve(process.cwd(), 'public', 'pwa-192x192.png');
  if (fs.existsSync(iconCandidate)) {
    const iconBuf = fs.readFileSync(iconCandidate);
    zipEntries.push({
      name: 'PontoFacilAndroid/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png',
      content: iconBuf,
    });
  }

  return buildZipArchive(zipEntries);
}
