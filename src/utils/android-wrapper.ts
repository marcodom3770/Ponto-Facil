import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { normalizeCompanionCode, sanitizeWebAppUrl } from './companion-bridge';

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
 * - Real-time SSE + HTTP sync with the Web App backend (/api/companion/stream & /api/companion/state)
 * - Automatic Screen Overlay (SYSTEM_ALERT_WINDOW) during lunch with 1s live countdown
 * - Direct Web App redirect (<webAppUrl>/?action=bater_ponto) on lunch finish or overlay/widget tap
 * - Native Android Home Screen Widget (AppWidgetProvider) + High-priority notifications + Exact AlarmManager
 */
export function buildAndroidNativeWrapperZip(appUrl: string, pairCode = 'PF-000000'): Buffer {
  const safeUrl = sanitizeWebAppUrl(appUrl).replace(/"/g, '');
  const safePairCode = (normalizeCompanionCode(pairCode) || 'PF-000000').replace(/"/g, '');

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
        versionCode = 4
        versionName = "4.0-companion"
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
            android:foregroundServiceType="specialUse" />

        <service
            android:name=".OverlayStatusService"
            android:exported="false"
            android:foregroundServiceType="specialUse" />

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
import android.net.Uri
import android.widget.Toast
import org.json.JSONObject

data class CompanionSnapshot(
    val code: String,
    val webAppUrl: String,
    val lunchActive: Boolean,
    val lunchStartEpoch: Long,
    val lunchTargetEpoch: Long,
    val expectedLunchEndStr: String,
    val workedText: String,
    val workloadReached: Boolean,
    val bankText: String,
    val nextPunchLabel: String,
    val todayPunchesSummary: String,
    val lastPunchType: String,
    val lastPunchShortTime: String,
    val autoOpenWebOnLunchEnd: Boolean,
    val eventSeq: Int,
    val lastSyncEpoch: Long
)

object CompanionPrefs {
    private const val PREF_NAME = "pontofacil_companion_prefs_v1"
    const val DEFAULT_WEB_URL = "${safeUrl}"
    const val DEFAULT_PAIR_CODE = "${safePairCode}"

    private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)

    fun savePairing(ctx: Context, code: String, webUrl: String) {
        val cleanCode = code.trim().uppercase().ifEmpty { DEFAULT_PAIR_CODE }
        val cleanUrl = webUrl.trim().trimEnd('/').ifEmpty { DEFAULT_WEB_URL }
        prefs(ctx).edit()
            .putString("code", cleanCode)
            .putString("webAppUrl", cleanUrl)
            .apply()
    }

    fun getLastHandledLaunchTarget(ctx: Context): Long =
        prefs(ctx).getLong("lastAutoLaunchedLunchTarget", 0L)

    fun setLastHandledLaunchTarget(ctx: Context, targetEpoch: Long) {
        prefs(ctx).edit().putLong("lastAutoLaunchedLunchTarget", targetEpoch).apply()
    }

    fun updateFromJson(ctx: Context, json: JSONObject): CompanionSnapshot {
        val current = load(ctx)
        val snap = CompanionSnapshot(
            code = json.optString("code", current.code).ifBlank { current.code },
            webAppUrl = json.optString("webAppUrl", current.webAppUrl)
                .trim()
                .trimEnd('/')
                .ifBlank { current.webAppUrl },
            lunchActive = json.optBoolean("lunchActive", false),
            lunchStartEpoch = if (json.isNull("lunchStartEpoch")) 0L else json.optLong("lunchStartEpoch", 0L),
            lunchTargetEpoch = if (json.isNull("lunchTargetEpoch")) 0L else json.optLong("lunchTargetEpoch", 0L),
            expectedLunchEndStr = json.optString("expectedLunchEndStr", "--:--"),
            workedText = json.optString("workedText", "00h 00m"),
            workloadReached = json.optBoolean("workloadReached", false),
            bankText = json.optString("bankText", "00h 00m"),
            nextPunchLabel = json.optString("nextPunchLabel", "Entrada"),
            todayPunchesSummary = json.optString("todayPunchesSummary", "Sem batidas hoje"),
            lastPunchType = json.optString("lastPunchType", ""),
            lastPunchShortTime = json.optString("lastPunchShortTime", ""),
            autoOpenWebOnLunchEnd = json.optBoolean("autoOpenWebOnLunchEnd", true),
            eventSeq = json.optInt("eventSeq", current.eventSeq),
            lastSyncEpoch = System.currentTimeMillis()
        )

        prefs(ctx).edit()
            .putString("code", snap.code)
            .putString("webAppUrl", snap.webAppUrl)
            .putBoolean("lunchActive", snap.lunchActive)
            .putLong("lunchStartEpoch", snap.lunchStartEpoch)
            .putLong("lunchTargetEpoch", snap.lunchTargetEpoch)
            .putString("expectedLunchEndStr", snap.expectedLunchEndStr)
            .putString("workedText", snap.workedText)
            .putBoolean("workloadReached", snap.workloadReached)
            .putString("bankText", snap.bankText)
            .putString("nextPunchLabel", snap.nextPunchLabel)
            .putString("todayPunchesSummary", snap.todayPunchesSummary)
            .putString("lastPunchType", snap.lastPunchType)
            .putString("lastPunchShortTime", snap.lastPunchShortTime)
            .putBoolean("autoOpenWebOnLunchEnd", snap.autoOpenWebOnLunchEnd)
            .putInt("eventSeq", snap.eventSeq)
            .putLong("lastSyncEpoch", snap.lastSyncEpoch)
            .apply()

        return snap
    }

    fun load(ctx: Context): CompanionSnapshot {
        val p = prefs(ctx)
        return CompanionSnapshot(
            code = p.getString("code", DEFAULT_PAIR_CODE) ?: DEFAULT_PAIR_CODE,
            webAppUrl = p.getString("webAppUrl", DEFAULT_WEB_URL) ?: DEFAULT_WEB_URL,
            lunchActive = p.getBoolean("lunchActive", false),
            lunchStartEpoch = p.getLong("lunchStartEpoch", 0L),
            lunchTargetEpoch = p.getLong("lunchTargetEpoch", 0L),
            expectedLunchEndStr = p.getString("expectedLunchEndStr", "--:--") ?: "--:--",
            workedText = p.getString("workedText", "00h 00m") ?: "00h 00m",
            workloadReached = p.getBoolean("workloadReached", false),
            bankText = p.getString("bankText", "00h 00m") ?: "00h 00m",
            nextPunchLabel = p.getString("nextPunchLabel", "Entrada") ?: "Entrada",
            todayPunchesSummary = p.getString("todayPunchesSummary", "Sem batidas hoje") ?: "Sem batidas hoje",
            lastPunchType = p.getString("lastPunchType", "") ?: "",
            lastPunchShortTime = p.getString("lastPunchShortTime", "") ?: "",
            autoOpenWebOnLunchEnd = p.getBoolean("autoOpenWebOnLunchEnd", true),
            eventSeq = p.getInt("eventSeq", 0),
            lastSyncEpoch = p.getLong("lastSyncEpoch", 0L)
        )
    }

    fun buildWebPunchIntent(ctx: Context, fromSource: String): Intent {
        val snap = load(ctx)
        val baseUrl = snap.webAppUrl.trim().trimEnd('/').ifBlank { DEFAULT_WEB_URL }
        val url = "$baseUrl/?action=bater_ponto&from=$fromSource&code=\${Uri.encode(snap.code)}"
        return Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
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
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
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

class MainActivity : AppCompatActivity() {

    private lateinit var codeInput: EditText
    private lateinit var urlInput: EditText
    private lateinit var linkBadgeTv: TextView
    private lateinit var workloadTv: TextView
    private lateinit var lunchTv: TextView
    private lateinit var bankTv: TextView
    private lateinit var punchesTv: TextView
    private lateinit var syncTimeTv: TextView
    private lateinit var overlayPermBtn: Button
    private lateinit var notifPermBtn: Button
    private lateinit var alarmPermBtn: Button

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
        val svc = Intent(this, CompanionSyncService::class.java).apply {
            action = if (forceSync) CompanionSyncService.ACTION_FORCE_SYNC else CompanionSyncService.ACTION_START
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startForegroundService(svc)
        } else {
            startService(svc)
        }
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        v.toFloat(),
        resources.displayMetrics
    ).toInt()

    private fun cardBg(strokeColor: Int = Color.parseColor("#26FFFFFF")): GradientDrawable {
        return GradientDrawable().apply {
            setColor(Color.parseColor("#11141C"))
            cornerRadius = dp(16).toFloat()
            setStroke(dp(1), strokeColor)
        }
    }

    private fun buttonStyle(btn: Button, bgHex: String, fgHex: String) {
        btn.background = GradientDrawable().apply {
            setColor(Color.parseColor(bgHex))
            cornerRadius = dp(12).toFloat()
        }
        btn.setTextColor(Color.parseColor(fgHex))
        btn.isAllCaps = false
        btn.setTypeface(null, Typeface.BOLD)
        btn.textSize = 13f
        btn.setPadding(dp(14), dp(10), dp(14), dp(10))
    }

    private fun buildCompanionUi() {
        val snap = CompanionPrefs.load(this)
        val scroll = ScrollView(this).apply {
            setBackgroundColor(Color.parseColor("#07090D"))
            isFillViewport = true
        }

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(22), dp(16), dp(28))
        }

        // Header
        val titleTv = TextView(this).apply {
            text = "PONTOFÁCIL · COMPANION ANDROID"
            setTextColor(Color.parseColor("#FACC15"))
            textSize = 12f
            setTypeface(null, Typeface.BOLD)
        }
        val subtitleTv = TextView(this).apply {
            text = "Notificações, Sobreposição de Tela & Widgets vinculados ao App Web"
            setTextColor(Color.parseColor("#E2E8F0"))
            textSize = 17f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(4), 0, dp(10))
        }
        linkBadgeTv = TextView(this).apply {
            text = "Sincronizando com o App Web..."
            setTextColor(Color.parseColor("#34D399"))
            textSize = 12f
            setPadding(0, 0, 0, dp(14))
        }
        root.addView(titleTv)
        root.addView(subtitleTv)
        root.addView(linkBadgeTv)

        // Live Synced Status Card
        val statusCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg(Color.parseColor("#55FACC15"))
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        val statusHeader = TextView(this).apply {
            text = "ESTADO RECEBIDO DO APP WEB"
            setTextColor(Color.parseColor("#FACC15"))
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, 0, dp(8))
        }
        workloadTv = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
        }
        lunchTv = TextView(this).apply {
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 13f
            setPadding(0, dp(4), 0, 0)
        }
        bankTv = TextView(this).apply {
            setTextColor(Color.parseColor("#34D399"))
            textSize = 14f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(4), 0, 0)
        }
        punchesTv = TextView(this).apply {
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 12f
            setPadding(0, dp(6), 0, 0)
        }
        syncTimeTv = TextView(this).apply {
            setTextColor(Color.parseColor("#64748B"))
            textSize = 11f
            setPadding(0, dp(4), 0, dp(12))
        }

        val openWebBtn = Button(this).apply {
            text = "Abrir App Web para Bater Ponto Agora"
            buttonStyle(this, "#FACC15", "#09090B")
            setOnClickListener {
                CompanionPrefs.openWebAppToPunch(this@MainActivity, "companion_dashboard")
            }
        }

        val actionRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(0, dp(10), 0, 0)
        }
        val syncNowBtn = Button(this).apply {
            text = "Sincronizar Agora"
            buttonStyle(this, "#1E293B", "#F8FAFC")
            setOnClickListener {
                startCompanionSyncService(forceSync = true)
                Toast.makeText(this@MainActivity, "Buscando dados do App Web...", Toast.LENGTH_SHORT).show()
            }
        }
        val overlayBtn = Button(this).apply {
            text = "Mostrar Sobreposição"
            buttonStyle(this, "#1E293B", "#FACC15")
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
        statusCard.addView(lunchTv)
        statusCard.addView(bankTv)
        statusCard.addView(punchesTv)
        statusCard.addView(syncTimeTv)
        statusCard.addView(openWebBtn)
        statusCard.addView(actionRow)
        root.addView(statusCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        // Pairing Configuration Card
        val pairCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg()
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        val pairHeader = TextView(this).apply {
            text = "VÍNCULO COM O APP WEB"
            setTextColor(Color.parseColor("#FACC15"))
            textSize = 11f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, 0, dp(8))
        }
        val codeLbl = TextView(this).apply {
            text = "Código de Vínculo (aparece na aba Widget do App Web):"
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 12f
        }
        codeInput = EditText(this).apply {
            setText(snap.code)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#181D28"))
                cornerRadius = dp(10).toFloat()
            }
        }
        val urlLbl = TextView(this).apply {
            text = "URL do App Web (Railway / Produção):"
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 12f
            setPadding(0, dp(10), 0, 0)
        }
        urlInput = EditText(this).apply {
            setText(snap.webAppUrl)
            setTextColor(Color.WHITE)
            setHintTextColor(Color.parseColor("#64748B"))
            inputType = InputType.TYPE_TEXT_VARIATION_URI
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#181D28"))
                cornerRadius = dp(10).toFloat()
            }
        }
        val savePairBtn = Button(this).apply {
            text = "Salvar Vínculo & Reconectar"
            buttonStyle(this, "#10B981", "#022C22")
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
        root.addView(pairCard, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            bottomMargin = dp(14)
        })

        // Permissions Card
        val permCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = cardBg()
            setPadding(dp(16), dp(14), dp(16), dp(14))
        }
        val permHeader = TextView(this).apply {
            text = "PERMISSÕES NECESSÁRIAS NO ANDROID"
            setTextColor(Color.parseColor("#FACC15"))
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
        val widgetHintTv = TextView(this).apply {
            text = "Dica: Segure o dedo na tela inicial do celular > Widgets > PontoFácil para fixar seu widget ao vivo."
            setTextColor(Color.parseColor("#94A3B8"))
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
        permCard.addView(alarmPermBtn)
        permCard.addView(widgetHintTv)
        root.addView(permCard)

        scroll.addView(root)
        setContentView(scroll)
    }

    private fun refreshDashboard() {
        val snap = CompanionPrefs.load(this)
        if (codeInput.text.toString() != snap.code) codeInput.setText(snap.code)
        if (urlInput.text.toString() != snap.webAppUrl) urlInput.setText(snap.webAppUrl)

        linkBadgeTv.text = "Código vinculado: \${snap.code} · Seq #\${snap.eventSeq}"
        workloadTv.text = "Carga: \${snap.workedText}"
        lunchTv.text = if (snap.lunchActive) {
            "Almoço ATIVO · Retorno previsto: \${snap.expectedLunchEndStr}"
        } else {
            "Almoço: Inativo (\${snap.nextPunchLabel})"
        }
        bankTv.text = "Banco de Horas: \${snap.bankText}"
        punchesTv.text = "Hoje: \${snap.todayPunchesSummary}"
        syncTimeTv.text = if (snap.lastSyncEpoch > 0L) {
            val fmt = SimpleDateFormat("HH:mm:ss", Locale.getDefault())
            "Última sincronização: \${fmt.format(Date(snap.lastSyncEpoch))}"
        } else {
            "Aguardando primeira batida ou sincronização do App Web"
        }

        val hasOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)
        overlayPermBtn.text = if (hasOverlay) {
            "✓ Exibir sobre outros apps: ATIVADO"
        } else {
            "Liberar: Exibir sobre outros apps"
        }
        buttonStyle(
            overlayPermBtn,
            if (hasOverlay) "#064E3B" else "#FACC15",
            if (hasOverlay) "#6EE7B7" else "#09090B"
        )

        val hasNotif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else true
        notifPermBtn.text = if (hasNotif) {
            "✓ Notificações no Android: ATIVADAS"
        } else {
            "Liberar Notificações"
        }
        buttonStyle(
            notifPermBtn,
            if (hasNotif) "#064E3B" else "#1E293B",
            if (hasNotif) "#6EE7B7" else "#F8FAFC"
        )

        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val hasExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
        alarmPermBtn.text = if (hasExact) {
            "✓ Alarmes Exatos de Almoço: ATIVADOS"
        } else {
            "Liberar Alarmes Exatos"
        }
        buttonStyle(
            alarmPermBtn,
            if (hasExact) "#064E3B" else "#1E293B",
            if (hasExact) "#6EE7B7" else "#F8FAFC"
        )
    }

    private fun openOverlaySettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            startActivity(intent)
        }
    }

    private fun openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val intent = Intent(
                Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                Uri.parse("package:$packageName")
            )
            startActivity(intent)
        }
    }

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java)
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
                "Vínculo em Tempo Real & Sobreposição",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Mantém o Companion conectado ao App Web e exibe alertas de batidas."
            }
            val punchChannel = NotificationChannel(
                "pontofacil_punch_events",
                "Batidas Sincronizadas do App Web",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Notifica imediatamente quando uma batida é confirmada no App Web."
                enableVibration(true)
            }
            nm.createNotificationChannel(lunchChannel)
            nm.createNotificationChannel(statusChannel)
            nm.createNotificationChannel(punchChannel)
        }
    }

    private fun requestPostNotificationsIfNeeded(forceSettings: Boolean = false) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    100
                )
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
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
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
import java.util.concurrent.atomic.AtomicBoolean

class CompanionSyncService : Service() {

    companion object {
        const val ACTION_START = "com.pontofacil.pernambucanas.COMPANION_START"
        const val ACTION_FORCE_SYNC = "com.pontofacil.pernambucanas.COMPANION_FORCE_SYNC"
        const val BROADCAST_STATE_UPDATED = "com.pontofacil.pernambucanas.STATE_UPDATED"
        const val FG_NOTIF_ID = 3100
    }

    private val running = AtomicBoolean(false)
    private val executor = Executors.newSingleThreadExecutor()
    private val pollExecutor = Executors.newSingleThreadScheduledExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var sseLoopStarted = false
    private var lastNotifiedPunchStamp = ""

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running.set(true)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val snap = CompanionPrefs.load(this)
        val openMain = PendingIntent.getActivity(
            this,
            3100,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val fgNotif = NotificationCompat.Builder(this, "pontofacil_overlay_status")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setContentTitle("PontoFácil Companion · \${snap.code}")
            .setContentText("Conectado ao App Web (\${snap.workedText})")
            .setOngoing(true)
            .setContentIntent(openMain)
            .build()

        startForeground(FG_NOTIF_ID, fgNotif)

        if (!sseLoopStarted) {
            sseLoopStarted = true
            startSseLoop()
            startFallbackPollLoop()
        }

        if (intent?.action == ACTION_FORCE_SYNC) {
            executor.execute { fetchStateOnce() }
        }
        return START_STICKY
    }

    private fun startSseLoop() {
        Thread {
            while (running.get()) {
                try {
                    val snap = CompanionPrefs.load(this)
                    val base = snap.webAppUrl.trim().trimEnd('/')
                    val streamUrl = "$base/api/companion/stream?code=\${Uri.encode(snap.code)}"
                    val conn = (URL(streamUrl).openConnection() as HttpURLConnection).apply {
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
                    conn.disconnect()
                } catch (_: Exception) {}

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
            {
                if (running.get()) fetchStateOnce()
            },
            2,
            25,
            java.util.concurrent.TimeUnit.SECONDS
        )
    }

    private fun fetchStateOnce() {
        try {
            val snap = CompanionPrefs.load(this)
            val base = snap.webAppUrl.trim().trimEnd('/')
            val url = "$base/api/companion/state?code=\${Uri.encode(snap.code)}"
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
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
            conn.disconnect()
        } catch (_: Exception) {}
    }

    private fun handleStatePayload(stateJson: JSONObject) {
        val prev = CompanionPrefs.load(this)
        val snap = CompanionPrefs.updateFromJson(this, stateJson)

        mainHandler.post {
            // Update widget and MainActivity UI
            PontoWidgetProvider.updateAllWidgets(this)
            sendBroadcast(Intent(BROADCAST_STATE_UPDATED).setPackage(packageName))

            // Notify immediately when Web App confirms a new punch
            val stamp = "\${snap.lastPunchType}@\${snap.lastPunchShortTime}"
            if (snap.lastPunchShortTime.isNotBlank() && stamp != lastNotifiedPunchStamp &&
                (prev.lastPunchShortTime != snap.lastPunchShortTime || prev.lastPunchType != snap.lastPunchType)
            ) {
                lastNotifiedPunchStamp = stamp
                notifyWebPunchConfirmed(snap)
            }

            // Whenever it is lunch time, launch/update Screen Overlay + exact AlarmManager
            if (snap.lunchActive && snap.lunchTargetEpoch > 0L) {
                scheduleExactLunchAlarm(snap.lunchTargetEpoch, snap.expectedLunchEndStr)
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
                    val overlaySvc = Intent(this, OverlayStatusService::class.java).apply {
                        action = OverlayStatusService.ACTION_UPDATE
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
                        action = OverlayStatusService.ACTION_UPDATE
                    }
                    startService(overlaySvc)
                }
            }
        }

        // Acknowledge receipt back to the Web App backend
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
        if (targetEpochMs <= System.currentTimeMillis() - 10_000L) return
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(this, LunchAlarmReceiver::class.java).apply {
            putExtra("expectedEndStr", expectedEndStr)
            putExtra("targetEpochMs", targetEpochMs)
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

    private fun cancelExactLunchAlarm() {
        val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = PendingIntent.getBroadcast(
            this,
            1001,
            Intent(this, LunchAlarmReceiver::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        am.cancel(pending)
    }

    private fun notifyWebPunchConfirmed(snap: CompanionSnapshot) {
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
            "Sobreposição ativada na tela! Retorno previsto às \${snap.expectedLunchEndStr}. Banco: \${snap.bankText}"
        } else {
            "\${snap.workedText} • Banco: \${snap.bankText}"
        }
        val notif = NotificationCompat.Builder(this, "pontofacil_punch_events")
            .setSmallIcon(android.R.drawable.ic_menu_today)
            .setContentTitle(title)
            .setContentText(body)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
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
        executor.shutdownNow()
        pollExecutor.shutdownNow()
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
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "PontoFacil::LunchWakeLock"
        )
        wakeLock.acquire(15_000L)

        val expectedEndStr = intent.getStringExtra("expectedEndStr") ?: ""
        val targetEpochMs = intent.getLongExtra("targetEpochMs", 0L)
        val openWebIntent = CompanionPrefs.buildWebPunchIntent(context, "lunch_alarm")

        // With SYSTEM_ALERT_WINDOW granted, open the Web App directly over any active app to punch!
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)) {
            if (targetEpochMs == 0L || CompanionPrefs.getLastHandledLaunchTarget(context) != targetEpochMs) {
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
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat

class OverlayStatusService : Service() {

    companion object {
        const val ACTION_UPDATE = "com.pontofacil.pernambucanas.OVERLAY_UPDATE"
        const val ACTION_SHOW_MANUAL = "com.pontofacil.pernambucanas.OVERLAY_SHOW_MANUAL"
        const val NOTIF_ID = 3001
        @Volatile
        var isShowing: Boolean = false
    }

    private var windowManager: WindowManager? = null
    private var overlayView: LinearLayout? = null
    private var titleTv: TextView? = null
    private var countdownTv: TextView? = null
    private var workloadTv: TextView? = null
    private var bankTv: TextView? = null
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
        val openWebPending = PendingIntent.getActivity(
            this,
            3001,
            CompanionPrefs.buildWebPunchIntent(this, "overlay_notif"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val fgNotif = NotificationCompat.Builder(this, "pontofacil_overlay_status")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setContentTitle(
                if (snap.lunchActive) "🍽️ Almoço até \${snap.expectedLunchEndStr}" else "PontoFácil · \${snap.bankText}"
            )
            .setContentText("\${snap.workedText} · Toque para abrir o App Web")
            .setOngoing(true)
            .setContentIntent(openWebPending)
            .build()

        startForeground(NOTIF_ID, fgNotif)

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

    private fun ensureOverlayCreated() {
        if (overlayView != null) return
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager

        val container = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(13), dp(10), dp(13), dp(10))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#EB0B0F19"))
                cornerRadius = dp(16).toFloat()
                setStroke(dp(2), Color.parseColor("#FACC15"))
            }
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        titleTv = TextView(this).apply {
            text = "PONTOFÁCIL · ALMOÇO AO VIVO"
            setTextColor(Color.parseColor("#FACC15"))
            textSize = 10f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, 0, dp(12), 0)
        }

        val closeTv = TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 13f
            setPadding(dp(8), 0, dp(2), 0)
            setOnClickListener {
                stopSelf()
            }
        }

        headerRow.addView(titleTv, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        headerRow.addView(closeTv)
        container.addView(headerRow)

        countdownTv = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 20f
            setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
            setPadding(0, dp(4), 0, dp(2))
        }
        workloadTv = TextView(this).apply {
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 11f
        }
        bankTv = TextView(this).apply {
            setTextColor(Color.parseColor("#34D399"))
            textSize = 11.5f
            setTypeface(null, Typeface.BOLD)
            setPadding(0, dp(2), 0, dp(8))
        }
        punchWebBtn = Button(this).apply {
            text = "Bater Ponto no App Web"
            textSize = 11f
            isAllCaps = false
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.parseColor("#09090B"))
            setPadding(dp(10), dp(6), dp(10), dp(6))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#FACC15"))
                cornerRadius = dp(10).toFloat()
            }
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

            override fun onTouch(v: View?, event: MotionEvent): Boolean {
                when (event.action) {
                    MotionEvent.ACTION_DOWN -> {
                        startX = params.x
                        startY = params.y
                        touchX = event.rawX
                        touchY = event.rawY
                        moved = false
                        return true
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = (event.rawX - touchX).toInt()
                        val dy = (event.rawY - touchY).toInt()
                        if (kotlin.math.abs(dx) > 6 || kotlin.math.abs(dy) > 6) moved = true
                        params.x = startX + dx
                        params.y = startY + dy
                        windowManager?.updateViewLayout(container, params)
                        return true
                    }
                    MotionEvent.ACTION_UP -> {
                        if (!moved) {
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
        val now = System.currentTimeMillis()
        val container = overlayView ?: return

        if (snap.lunchActive && snap.lunchTargetEpoch > 0L) {
            val diffSec = ((snap.lunchTargetEpoch - now) / 1000L)
            if (diffSec > 0L) {
                val mins = diffSec / 60L
                val secs = diffSec % 60L
                titleTv?.text = "🍽️ ALMOÇO · RETORNO ÀS \${snap.expectedLunchEndStr}"
                countdownTv?.text = String.format("%02d:%02d", mins, secs)
                countdownTv?.setTextColor(Color.parseColor("#FACC15"))
                punchWebBtn?.text = "Abrir App Web (\${snap.nextPunchLabel})"
                (container.background as? GradientDrawable)?.setStroke(dp(2), Color.parseColor("#FACC15"))
            } else {
                titleTv?.text = "⏰ HORÁRIO DO ALMOÇO CONCLUÍDO!"
                countdownTv?.text = "00:00 · BATER PONTO"
                countdownTv?.setTextColor(Color.parseColor("#F87171"))
                punchWebBtn?.text = "BATER PONTO NO WEB AGORA"
                (container.background as? GradientDrawable)?.setStroke(dp(2), Color.parseColor("#EF4444"))

                if (snap.autoOpenWebOnLunchEnd &&
                    CompanionPrefs.getLastHandledLaunchTarget(this) != snap.lunchTargetEpoch
                ) {
                    CompanionPrefs.setLastHandledLaunchTarget(this, snap.lunchTargetEpoch)
                    CompanionPrefs.openWebAppToPunch(this, "lunch_overlay_zero")
                }
            }
        } else {
            titleTv?.text = "PONTOFÁCIL · STATUS AO VIVO"
            countdownTv?.text = snap.nextPunchLabel
            countdownTv?.setTextColor(Color.WHITE)
            punchWebBtn?.text = "Bater Ponto no App Web"
            (container.background as? GradientDrawable)?.setStroke(dp(1), Color.parseColor("#38BDF8"))
        }

        workloadTv?.text = "Carga: \${snap.workedText}"
        workloadTv?.setTextColor(
            if (snap.workloadReached) Color.parseColor("#4ADE80") else Color.parseColor("#CBD5E1")
        )
        bankTv?.text = "Banco: \${snap.bankText}"
    }

    override fun onDestroy() {
        super.onDestroy()
        isShowing = false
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
        val kind = intent.getStringExtra("alarmKind") ?: "hourly_bank"
        val openPending = PendingIntent.getActivity(
            context,
            4001,
            CompanionPrefs.buildWebPunchIntent(context, "status_alarm"),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = if (kind == "workload") {
            "✅ Carga Horária do Dia Concluída!"
        } else {
            "⏱️ Banco de Horas (Lembrete)"
        }
        val body = intent.getStringExtra("summaryText")
            ?: CompanionPrefs.load(context).bankText

        val notif = NotificationCompat.Builder(context, "pontofacil_punch_events")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setContentTitle(title)
            .setContentText(body)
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
import android.os.Build

class BootCompletedReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            val svc = Intent(context, CompanionSyncService::class.java).apply {
                action = CompanionSyncService.ACTION_START
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svc)
            } else {
                context.startService(svc)
            }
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
import android.os.Build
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
            val svc = Intent(context, CompanionSyncService::class.java).apply {
                action = CompanionSyncService.ACTION_FORCE_SYNC
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(svc)
            } else {
                context.startService(svc)
            }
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

        private fun updateSingleWidget(
            context: Context,
            appWidgetManager: AppWidgetManager,
            appWidgetId: Int
        ) {
            val snap = CompanionPrefs.load(context)
            val views = RemoteViews(context.packageName, R.layout.ponto_widget)

            views.setTextViewText(R.id.widget_bank_text, snap.bankText)
            views.setTextViewText(R.id.widget_worked_text, "Carga: \${snap.workedText}")
            views.setTextViewText(
                R.id.widget_lunch_text,
                if (snap.lunchActive) {
                    "Almoço ativo · Volta às \${snap.expectedLunchEndStr}"
                } else {
                    "Próximo: \${snap.nextPunchLabel}"
                }
            )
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

  const widgetBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#EE0B0F19" />
    <stroke android:width="1.5dp" android:color="#55FACC15" />
    <corners android:radius="18dp" />
</shape>
`;

  const widgetBtnBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#FACC15" />
    <corners android:radius="10dp" />
</shape>
`;

  const widgetBtnSecondaryBgXml = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <solid android:color="#1E293B" />
    <corners android:radius="10dp" />
</shape>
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
<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:orientation="vertical"
    android:padding="12dp"
    android:background="@drawable/widget_bg">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="horizontal"
        android:gravity="center_vertical">

        <TextView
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
            android:textColor="#34D399"
            android:textSize="11sp"
            android:textStyle="bold" />
    </LinearLayout>

    <TextView
        android:id="@+id/widget_worked_text"
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:layout_marginTop="4dp"
        android:text="Carga: 00h 00m"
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

        <Button
            android:id="@+id/widget_punch_btn"
            android:layout_width="0dp"
            android:layout_height="34dp"
            android:layout_weight="1"
            android:layout_marginEnd="6dp"
            android:background="@drawable/widget_btn_bg"
            android:text="Bater Ponto no Web"
            android:textAllCaps="false"
            android:textColor="#09090B"
            android:textSize="11sp"
            android:textStyle="bold" />

        <Button
            android:id="@+id/widget_refresh_btn"
            android:layout_width="wrap_content"
            android:layout_height="34dp"
            android:paddingStart="10dp"
            android:paddingEnd="10dp"
            android:background="@drawable/widget_btn_secondary_bg"
            android:text="Atualizar"
            android:textAllCaps="false"
            android:textColor="#F8FAFC"
            android:textSize="10sp"
            android:textStyle="bold" />
    </LinearLayout>
</LinearLayout>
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

  const readmeTxt = `PontoFácil Pernambucanas — Companion Android (Notificações, Sobreposição e Widget)
======================================================================================

App Web vinculado: ${safeUrl}
Código de Vínculo: ${safePairCode}

COMO ESTE APP FUNCIONA (SEM WEBVIEW):
- Este aplicativo é um Companion nativo dedicado exclusivamente a:
  1. Notificações em tempo real quando você bate o ponto no App Web;
  2. Sobreposição automática na tela (SYSTEM_ALERT_WINDOW) sempre que você entra no Almoço, com contagem regressiva 1s a 1s;
  3. Redirecionamento automático para o App Web (${safeUrl}/?action=bater_ponto) assim que o almoço termina (00:00) ou ao tocar no card/widget;
  4. Widget nativo na Tela Inicial do Android com Carga Horária, Almoço, Banco de Horas e botão "Bater Ponto no Web".

POR QUE NÃO VEM COM UM .APK PRONTO DENTRO DO .ZIP?
Este servidor roda apenas Node.js e não possui o compilador Android SDK/Gradle instalado para assinar um arquivo .apk binário.
Por isso, incluímos um compilador automático grátis via GitHub Actions dentro do .zip:

OPÇÃO 1 — GERAR O .APK GRÁTIS PELA NUVEM (SEM PC / SEM ANDROID STUDIO):
1. Extraia este .zip no celular ou computador.
2. Crie um repositório no github.com e envie TODOS os arquivos de dentro da pasta PontoFacilAndroid (inclusive a pasta .github).
3. No GitHub, abra a aba "Actions" -> "Gerar APK PontoFacil Companion" -> "Run workflow".
4. Em ~2 minutos baixe o artefato "PontoFacil-Companion-APK" com o arquivo app-debug.apk pronto para instalar!

OPÇÃO 2 — GERAR PELO ANDROID STUDIO:
1. Abra a pasta PontoFacilAndroid no Android Studio (File > Open).
2. Clique em Build > Build Bundle(s) / APK(s) > Build APK(s) e instale o app-debug.apk no celular.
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
      name: 'PontoFacilAndroid/app/src/main/res/drawable/widget_bg.xml',
      content: widgetBgXml,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/res/drawable/widget_btn_bg.xml',
      content: widgetBtnBgXml,
    },
    {
      name: 'PontoFacilAndroid/app/src/main/res/drawable/widget_btn_secondary_bg.xml',
      content: widgetBtnSecondaryBgXml,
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
