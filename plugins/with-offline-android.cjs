const {
  withAndroidManifest,
  withDangerousMod,
} = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const domains = [
  "root",
  "file",
  "database",
  "sharedpref",
  "external",
  "device_root",
  "device_file",
  "device_database",
  "device_sharedpref",
];
const exclusions = domains
  .map((domain) => `    <exclude domain="${domain}" path="." />`)
  .join("\n");
const backupRules = `<?xml version="1.0" encoding="utf-8"?>\n<full-backup-content>\n${exclusions}\n</full-backup-content>\n`;
const extractionRules = `<?xml version="1.0" encoding="utf-8"?>\n<data-extraction-rules>\n  <cloud-backup>\n${exclusions}\n  </cloud-backup>\n  <device-transfer>\n${exclusions}\n  </device-transfer>\n</data-extraction-rules>\n`;
const releaseManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.INTERNET" tools:node="remove" />
  <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" tools:node="remove" />
  <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" tools:node="remove" />
</manifest>
`;
function configureManifest(value) {
  const app = value.manifest.application[0];
  app.$["android:allowBackup"] = "false";
  app.$["android:fullBackupContent"] = "@xml/still_backup_rules";
  app.$["android:dataExtractionRules"] = "@xml/still_data_extraction_rules";
  app.$["android:backupAgent"] = ".StillNoBackupAgent";
  app.$["android:fullBackupOnly"] = "true";
  const provider = app.receiver?.find(receiver =>
    receiver.$["android:name"]?.endsWith(".StillTodayProvider"),
  );
  if (provider) {
    const filters = provider["intent-filter"] ??= [];
    const existing = new Set(filters.flatMap(filter =>
      (filter.action ?? []).map(action => action.$["android:name"]),
    ));
    const action = ["BOOT_COMPLETED", "MY_PACKAGE_REPLACED", "TIME_SET", "TIMEZONE_CHANGED"]
      .map(name => "android.intent.action." + name)
      .filter(name => !existing.has(name))
      .map(name => ({ $: { "android:name": name } }));
    if (action.length) filters.push({ action });
  }
  return value;
}
function withOfflineAndroid(config) {
  config = withAndroidManifest(config, (current) => {
    configureManifest(current.modResults);
    return current;
  });
  return withDangerousMod(config, [
    "android",
    async (current) => {
      const root = current.modRequest.platformProjectRoot;
      const write = (relative, content) => {
        const target = path.join(root, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content);
      };
      write("app/src/main/res/xml/still_backup_rules.xml", backupRules);
      write(
        "app/src/main/res/xml/still_data_extraction_rules.xml",
        extractionRules,
      );
      write("app/src/release/AndroidManifest.xml", releaseManifest);
      // Expo's Android widget control sends a broadcast. Extend its generated provider
      // to open the host app for our read-only widget button, including a cold start.
      const pkg = current.android.package;
      write(
        `app/src/main/java/${pkg.replaceAll(".", "/")}/StillNoBackupAgent.kt`,
        `package ${pkg}

import android.app.backup.BackupAgent
import android.app.backup.BackupDataInput
import android.app.backup.BackupDataOutput
import android.app.backup.FullBackupDataOutput
import android.os.ParcelFileDescriptor

// A device-only app never contributes user data to an OS backup or transfer.
class StillNoBackupAgent : BackupAgent() {
  override fun onBackup(oldState: ParcelFileDescriptor?, data: BackupDataOutput?, newState: ParcelFileDescriptor?) {}
  override fun onRestore(data: BackupDataInput?, appVersionCode: Int, newState: ParcelFileDescriptor?) {}
  override fun onFullBackup(data: FullBackupDataOutput?) {}
}
`,
      );
      write(
        `app/src/main/java/${pkg.replaceAll(".", "/")}/StillTodayProvider.kt`,
        `package ${pkg}

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.net.toUri
import androidx.glance.appwidget.AppWidgetId
import androidx.glance.appwidget.GlanceAppWidgetManager
import expo.modules.widgets.ExpoWidgetsAppWidgetProvider
import java.util.Calendar
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class StillTodayProvider : ExpoWidgetsAppWidgetProvider("StillToday") {
  private val rollover = "${pkg}.WIDGET_ROLLOVER"

  // Expo Widgets 58 exposes Peek.refresh with a Glance-restricted ID type.
  // Resolve the ID through the public manager and isolate the cast here.
  @SuppressLint("RestrictedApi")
  private suspend fun refreshWidget(context: Context, manager: GlanceAppWidgetManager, id: Int) {
    val widgetId = manager.getGlanceIdBy(id) as? AppWidgetId ?: return
    glanceAppWidget.refresh(context, widgetId)
  }

  private fun scheduleMidnight(context: Context, enabled: Boolean) {
    val alarm = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pending = PendingIntent.getBroadcast(
      context, 0, Intent(context, StillTodayProvider::class.java).setAction(rollover),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    if (!enabled) {
      alarm.cancel(pending)
      return
    }
    val next = Calendar.getInstance().apply {
      add(Calendar.DAY_OF_YEAR, 1)
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
    }
    // Let Android batch the refresh. Never wake the phone just for a widget.
    alarm.set(AlarmManager.RTC, next.timeInMillis, pending)
  }

  override fun onReceive(context: Context, intent: Intent) {
    when (intent.action) {
      rollover, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
      Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED -> {
        val ids = AppWidgetManager.getInstance(context)
          .getAppWidgetIds(ComponentName(context, StillTodayProvider::class.java))
        scheduleMidnight(context, ids.isNotEmpty())
        if (ids.isNotEmpty()) {
          // Use the same explicit refresh as Expo's snapshot update. A normal
          // Glance update can reuse the previous layout during an active session.
          val pending = goAsync()
          CoroutineScope(Dispatchers.Default).launch {
            try {
              val app = context.applicationContext
              val widgets = GlanceAppWidgetManager(app)
              for (id in ids) {
                try {
                  refreshWidget(app, widgets, id)
                } catch (error: Exception) {
                  Log.w("StillToday", "Could not refresh the widget", error)
                }
              }
            } finally {
              pending.finish()
            }
          }
        }
        return
      }
      AppWidgetManager.ACTION_APPWIDGET_ENABLED, AppWidgetManager.ACTION_APPWIDGET_UPDATE ->
        scheduleMidnight(context, true)
      AppWidgetManager.ACTION_APPWIDGET_DISABLED -> scheduleMidnight(context, false)
    }
    if (intent.action == "expo.modules.widgets.ACTION_WIDGET_INTERACTION" &&
        intent.getStringExtra("expo.modules.widgets.extra.SOURCE") == "StillToday" &&
        intent.getStringExtra("expo.modules.widgets.extra.TARGET") == "open-still") {
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      if (launch != null) {
        launch.action = Intent.ACTION_VIEW
        launch.data = "still:///".toUri()
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        context.startActivity(launch)
      }
      return
    }
    super.onReceive(context, intent)
  }
}
`,
      );
      return current;
    },
  ]);
}
module.exports = withOfflineAndroid;
module.exports.backupRules = backupRules;
module.exports.extractionRules = extractionRules;
module.exports.releaseManifest = releaseManifest;
module.exports.configureManifest = configureManifest;
