import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  backupRules,
  extractionRules,
  releaseManifest,
  configureManifest,
} = require("../plugins/with-offline-android.cjs");

test("widget refreshes after reboot, upgrade and clock changes without duplicating filters", () => {
  const receiver = {
    $: { "android:name": ".StillTodayProvider" },
    "intent-filter": [{ action: [{ $: { "android:name": "android.appwidget.action.APPWIDGET_UPDATE" } }] }],
  };
  const manifest = { manifest: { application: [{ $: {}, receiver: [receiver] }] } };
  configureManifest(manifest);
  configureManifest(manifest);
  const names = receiver["intent-filter"].flatMap(filter =>
    filter.action.map(action => action.$["android:name"]),
  );
  assert.deepEqual(names.sort(), [
    "android.appwidget.action.APPWIDGET_UPDATE",
    "android.intent.action.BOOT_COMPLETED",
    "android.intent.action.MY_PACKAGE_REPLACED",
    "android.intent.action.TIMEZONE_CHANGED",
    "android.intent.action.TIME_SET",
  ]);
});

test("offline policy excludes SQLite files, preferences and all app storage from backup and transfer", () => {
  for (const domain of ["root", "file", "database", "sharedpref", "external"]) {
    assert.match(
      backupRules,
      new RegExp(`<exclude domain="${domain}" path="\\."`),
    );
    for (const section of ["cloud-backup", "device-transfer"])
      assert.match(
        extractionRules.split(`<${section}>`)[1]?.split(`</${section}>`)[0] ??
          "",
        new RegExp(`<exclude domain="${domain}" path="\\."`),
      );
  }
});
test("Still blocks shared storage and removes network and overlay access from releases", () => {
  const { android } = require("../app.json").expo;
  for (const permission of ["READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE"]) {
    assert.ok(android.blockedPermissions?.includes("android.permission." + permission));
  }
  assert.match(releaseManifest, /android\.permission\.SYSTEM_ALERT_WINDOW[^>]+tools:node="remove"/);
  assert.match(
    releaseManifest,
    /android.permission.INTERNET[^>]+tools:node="remove"/,
  );
  assert.match(
    releaseManifest,
    /android.permission.ACCESS_NETWORK_STATE[^>]+tools:node="remove"/,
  );
  const manifest = {
    manifest: {
      application: [{ $: { "android:name": ".MainApplication" } }],
      "uses-permission": [
        { $: { "android:name": "android.permission.INTERNET" } },
      ],
    },
  };
  configureManifest(manifest);
  assert.equal(
    (manifest.manifest.application[0]!.$ as Record<string, string>)[
      "android:allowBackup"
    ],
    "false",
  );
  assert.equal(
    (manifest.manifest.application[0]!.$ as Record<string, string>)[
      "android:backupAgent"
    ],
    ".StillNoBackupAgent",
  );
  assert.equal(
    manifest.manifest["uses-permission"][0]?.$["android:name"],
    "android.permission.INTERNET",
  );
});
