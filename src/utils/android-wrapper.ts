import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

export interface ZipEntryInput {
  name: string;
  content: string | Buffer;
}

/**
 * Pure TypeScript PKZIP archive generator (CRC-32 + Deflate/Store)
 * with zero external dependencies for bundling the Android Native Wrapper project.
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
    localHeader.writeUInt32LE(0x04034b50, 0); // signature
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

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
 * Generates a ready-to-compile Android Studio (Kotlin + WebView + SYSTEM_ALERT_WINDOW + AlarmManager)
 * native wrapper project configured for the provided PontoFácil web URL.
 */
export function buildAndroidNativeWrapperZip(appUrl: string): Buffer {
  const safeUrl = (appUrl || 'https://pontofacil.local').replace(/"/g, '');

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
        versionCode = 1
        versionName = "3.0"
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

    <application
        android:allowBackup="true"
        android:icon="@mipmap/ic_launcher"
        android:roundIcon="@mipmap/ic_launcher"
        android:label="PontoFácil Pernambucanas"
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
        </activity>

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
    </application>
</manifest>
`;

  const mainActivityKt = `package com.pontofacil.pernambucanas

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val appBaseUrl = "${safeUrl}"

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON or
                    WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
            )
        }

        ensureNotificationChannels()
        requestPostNotificationsIfNeeded()

        webView = WebView(this)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
        }
        webView.webViewClient = WebViewClient()
        webView.webChromeClient = WebChromeClient()
        webView.addJavascriptInterface(PontoFacilBridge(this), "PontoFacilAndroid")

        val launchTarget = if (intent?.getBooleanExtra("from_lunch_alarm", false) == true) {
            "$appBaseUrl/?action=bater_ponto"
        } else {
            appBaseUrl
        }
        webView.loadUrl(launchTarget)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra("from_lunch_alarm", false)) {
            webView.loadUrl("$appBaseUrl/?action=bater_ponto")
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
                description = "Abre o PontoFácil automaticamente sobre outros apps quando o almoço terminar."
                enableVibration(true)
            }
            val statusChannel = NotificationChannel(
                "pontofacil_overlay_status",
                "Status Flutuante & Lembretes (1h)",
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = "Mantém o painel sobreposto e envia lembretes de carga horária e banco de horas."
            }
            nm.createNotificationChannel(lunchChannel)
            nm.createNotificationChannel(statusChannel)
        }
    }

    private fun requestPostNotificationsIfNeeded() {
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
            }
        }
    }

    inner class PontoFacilBridge(private val ctx: Context) {
        @JavascriptInterface
        fun isNativeWrapper(): Boolean = true

        @JavascriptInterface
        fun hasOverlayPermission(): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Settings.canDrawOverlays(ctx)
            } else true
        }

        @JavascriptInterface
        fun requestOverlayPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
                val intent = Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:$packageName")
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                ctx.startActivity(intent)
            }
        }

        @JavascriptInterface
        fun scheduleLunchAlarm(targetEpochMs: Long, expectedEndStr: String) {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(ctx, LunchAlarmReceiver::class.java).apply {
                putExtra("expectedEndStr", expectedEndStr)
            }
            val pending = PendingIntent.getBroadcast(
                ctx,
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

        @JavascriptInterface
        fun cancelLunchAlarm() {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(ctx, LunchAlarmReceiver::class.java)
            val pending = PendingIntent.getBroadcast(
                ctx,
                1001,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.cancel(pending)
        }

        @JavascriptInterface
        fun startOrUpdateOverlayStatus(
            workloadText: String,
            lunchText: String,
            bankText: String,
            workloadReached: Boolean
        ) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(ctx)) {
                return
            }
            val svcIntent = Intent(ctx, OverlayStatusService::class.java).apply {
                action = OverlayStatusService.ACTION_UPDATE
                putExtra("workloadText", workloadText)
                putExtra("lunchText", lunchText)
                putExtra("bankText", bankText)
                putExtra("workloadReached", workloadReached)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(svcIntent)
            } else {
                ctx.startService(svcIntent)
            }
        }

        @JavascriptInterface
        fun stopOverlayStatus() {
            ctx.stopService(Intent(ctx, OverlayStatusService::class.java))
        }

        @JavascriptInterface
        fun scheduleWorkloadAlarm(targetEpochMs: Long, summaryText: String) {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(ctx, StatusAlarmReceiver::class.java).apply {
                putExtra("alarmKind", "workload")
                putExtra("summaryText", summaryText)
            }
            val pending = PendingIntent.getBroadcast(
                ctx,
                1002,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, targetEpochMs, pending)
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, targetEpochMs, pending)
            }
        }

        @JavascriptInterface
        fun cancelWorkloadAlarm() {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pending = PendingIntent.getBroadcast(
                ctx,
                1002,
                Intent(ctx, StatusAlarmReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.cancel(pending)
        }

        @JavascriptInterface
        fun scheduleHourlyBankReminder(nextEpochMs: Long, bankText: String) {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val intent = Intent(ctx, StatusAlarmReceiver::class.java).apply {
                putExtra("alarmKind", "hourly_bank")
                putExtra("bankText", bankText)
            }
            val pending = PendingIntent.getBroadcast(
                ctx,
                1003,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, nextEpochMs, pending)
        }

        @JavascriptInterface
        fun cancelHourlyBankReminder() {
            val am = ctx.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val pending = PendingIntent.getBroadcast(
                ctx,
                1003,
                Intent(ctx, StatusAlarmReceiver::class.java),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.cancel(pending)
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
        val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val wakeLock = pm.newWakeLock(
            PowerManager.PARTIAL_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
            "PontoFacil::LunchWakeLock"
        )
        wakeLock.acquire(15_000L)

        val expectedEndStr = intent.getStringExtra("expectedEndStr") ?: ""
        val openIntent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            putExtra("from_lunch_alarm", true)
        }

        // With SYSTEM_ALERT_WINDOW ("Exibir sobre outros apps"), Android allows bringing
        // the WebView Activity directly to the foreground over any open app.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)) {
            context.startActivity(openIntent)
        }

        val fullScreenPending = PendingIntent.getActivity(
            context,
            2001,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, "pontofacil_lunch_alarm")
            .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
            .setContentTitle("⏰ Fim do Almoço ($expectedEndStr)")
            .setContentText("Abrindo PontoFácil para registrar seu retorno agora.")
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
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
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat

class OverlayStatusService : Service() {

    companion object {
        const val ACTION_UPDATE = "com.pontofacil.pernambucanas.OVERLAY_UPDATE"
        const val NOTIF_ID = 3001
    }

    private var windowManager: WindowManager? = null
    private var overlayView: LinearLayout? = null
    private var workloadTv: TextView? = null
    private var lunchTv: TextView? = null
    private var bankTv: TextView? = null
    private var layoutParams: WindowManager.LayoutParams? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val workloadText = intent?.getStringExtra("workloadText") ?: "Carga: --"
        val lunchText = intent?.getStringExtra("lunchText") ?: "Almoço: --"
        val bankText = intent?.getStringExtra("bankText") ?: "Banco: --"
        val workloadReached = intent?.getBooleanExtra("workloadReached", false) ?: false

        val openIntent = PendingIntent.getActivity(
            this,
            3001,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val fgNotif = NotificationCompat.Builder(this, "pontofacil_overlay_status")
            .setSmallIcon(android.R.drawable.ic_menu_recent_history)
            .setContentTitle("PontoFácil · $bankText")
            .setContentText("$workloadText | $lunchText")
            .setOngoing(true)
            .setContentIntent(openIntent)
            .build()

        startForeground(NOTIF_ID, fgNotif)

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this)) {
            ensureOverlayCreated()
            updateTexts(workloadText, lunchText, bankText, workloadReached)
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
            setPadding(dp(12), dp(9), dp(12), dp(9))
            background = GradientDrawable().apply {
                setColor(Color.parseColor("#E60F172A"))
                cornerRadius = dp(14).toFloat()
                setStroke(dp(1), Color.parseColor("#FACC15"))
            }
        }

        val headerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }

        val titleTv = TextView(this).apply {
            text = "PONTOFÁCIL · AO VIVO"
            setTextColor(Color.parseColor("#FACC15"))
            textSize = 9.5f
            setPadding(0, 0, dp(10), 0)
        }

        val closeTv = TextView(this).apply {
            text = "✕"
            setTextColor(Color.parseColor("#94A3B8"))
            textSize = 11f
            setPadding(dp(6), 0, dp(2), 0)
            setOnClickListener {
                stopSelf()
            }
        }

        headerRow.addView(titleTv, LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        headerRow.addView(closeTv)
        container.addView(headerRow)

        workloadTv = TextView(this).apply {
            setTextColor(Color.WHITE)
            textSize = 11f
            setPadding(0, dp(3), 0, dp(1))
        }
        lunchTv = TextView(this).apply {
            setTextColor(Color.parseColor("#CBD5E1"))
            textSize = 10.5f
            setPadding(0, dp(1), 0, dp(1))
        }
        bankTv = TextView(this).apply {
            setTextColor(Color.parseColor("#34D399"))
            textSize = 11.5f
            setPadding(0, dp(2), 0, 0)
        }

        container.addView(workloadTv)
        container.addView(lunchTv)
        container.addView(bankTv)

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
            x = dp(12)
            y = dp(90)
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
                            val openApp = Intent(this@OverlayStatusService, MainActivity::class.java).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                            }
                            startActivity(openApp)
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

    private fun updateTexts(workload: String, lunch: String, bank: String, workloadReached: Boolean) {
        workloadTv?.text = workload
        workloadTv?.setTextColor(
            if (workloadReached) Color.parseColor("#4ADE80") else Color.WHITE
        )
        lunchTv?.text = lunch
        bankTv?.text = bank
    }

    override fun onDestroy() {
        super.onDestroy()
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

import android.app.AlarmManager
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
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        if (kind == "workload") {
            val summaryText = intent.getStringExtra("summaryText")
                ?: "Você atingiu 100% da sua carga horária prevista hoje!"
            val notif = NotificationCompat.Builder(context, "pontofacil_overlay_status")
                .setSmallIcon(android.R.drawable.ic_menu_today)
                .setContentTitle("✅ Carga Horária do Dia Concluída!")
                .setContentText(summaryText)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(openPending)
                .build()
            try {
                NotificationManagerCompat.from(context).notify(4002, notif)
            } catch (_: SecurityException) {}
        } else {
            val bankText = intent.getStringExtra("bankText") ?: "Consulte seu saldo atualizado."
            val notif = NotificationCompat.Builder(context, "pontofacil_overlay_status")
                .setSmallIcon(android.R.drawable.ic_menu_recent_history)
                .setContentTitle("⏱️ Banco de Horas (Lembrete 1h)")
                .setContentText(bankText)
                .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                .setAutoCancel(true)
                .setContentIntent(openPending)
                .build()
            try {
                NotificationManagerCompat.from(context).notify(4003, notif)
            } catch (_: SecurityException) {}

            // Rearm next 1-hour reminder automatically
            val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
            val nextIntent = Intent(context, StatusAlarmReceiver::class.java).apply {
                putExtra("alarmKind", "hourly_bank")
                putExtra("bankText", bankText)
            }
            val nextPending = PendingIntent.getBroadcast(
                context,
                1003,
                nextIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            am.setAndAllowWhileIdle(
                AlarmManager.RTC_WAKEUP,
                System.currentTimeMillis() + 3_600_000L,
                nextPending
            )
        }
    }
}
`;

  const gradleProperties = `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.enableJetifier=false
kotlin.code.style=official
`;

  const githubActionYml = `name: Gerar APK PontoFacil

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
          name: PontoFacil-APK
          path: "**/app/build/outputs/apk/debug/app-debug.apk"
`;

  const readmeTxt = `PontoFácil Pernambucanas — Projeto Android Nativo (WebView + Sobreposição de Apps)
================================================================================

URL configurada automaticamente: ${safeUrl}

IMPORTANTE: Este arquivo .zip contém o código-fonte do projeto Android, NÃO o .apk pronto.
Você não consegue instalar o .zip diretamente no celular — primeiro é preciso gerar o .apk usando uma das 2 formas abaixo:

OPÇÃO 1 — GERAR O APK GRÁTIS PELA NUVEM (SEM PRECISAR DE PC / ANDROID STUDIO):
1. Extraia este .zip no celular ou computador.
2. Crie um repositório gratuito no GitHub (github.com).
3. Envie TODOS os arquivos de dentro da pasta PontoFacilAndroid (incluindo a pasta oculta .github) para o repositório.
4. No GitHub, abra a aba "Actions" -> "Gerar APK PontoFacil" -> clique em "Run workflow".
5. Aguarde ~2 minutos, clique no workflow concluído e baixe o arquivo "PontoFacil-APK" (contém o app-debug.apk pronto para instalar!).

OPÇÃO 2 — GERAR O APK NO COMPUTADOR (ANDROID STUDIO):
1. Extraia este .zip no computador.
2. Abra a pasta "PontoFacilAndroid" no Android Studio (File > Open).
3. Aguarde o Gradle sincronizar e clique em: Build > Build Bundle(s) / APK(s) > Build APK(s).
4. Envie o "app-debug.apk" para o celular e toque para instalar.

DEPOIS DE INSTALAR O APK NO CELULAR:
- Abra as Configurações do Android > Apps > PontoFácil Pernambucanas > "Exibir sobre outros apps" e ATIVE a permissão.
- O card flutuante "PONTOFÁCIL · AO VIVO" ficará sobreposto a qualquer outro app exibindo Carga Horária, Volta do Almoço e Banco de Horas em tempo real (com alertas a cada 1h)!
`;

  const zipEntries: ZipEntryInput[] = [
    { name: 'PontoFacilAndroid/gradle.properties', content: gradleProperties },
    { name: 'PontoFacilAndroid/settings.gradle.kts', content: settingsGradle },
    { name: 'PontoFacilAndroid/build.gradle.kts', content: rootBuildGradle },
    { name: 'PontoFacilAndroid/app/build.gradle.kts', content: appBuildGradle },
    { name: 'PontoFacilAndroid/app/src/main/AndroidManifest.xml', content: manifestXml },
    {
      name: 'PontoFacilAndroid/app/src/main/java/com/pontofacil/pernambucanas/MainActivity.kt',
      content: mainActivityKt,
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
