import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AndroidConfig, withPlugins, type ExportedConfig } from "expo/config-plugins";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;

test("the splash theme keeps the leaf on all APIs and only sets icon_preferred on API 33+", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "still-splash-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugins = app.plugins.filter((plugin: string | [string, unknown]) =>
    (Array.isArray(plugin) ? plugin[0] : plugin).includes("splash"),
  );
  const config: ExportedConfig = withPlugins(
    { ...app, _internal: { projectRoot: process.cwd() } },
    plugins,
  );
  const styles = config.mods?.android?.styles;
  assert.ok(styles);
  const result = await styles({
    ...config,
    modRawConfig: app,
    modRequest: {
      platform: "android", modName: "styles", projectRoot: process.cwd(),
      platformProjectRoot: root, introspect: false,
    },
    modResults: { resources: { style: [] } },
  });
  const splash = { name: "Theme.App.SplashScreen", parent: "Theme.SplashScreen" };
  const { findResourceGroup, readResourcesXMLAsync } = AndroidConfig.Resources;
  const base = findResourceGroup(result.modResults.resources.style, splash);
  assert.ok(base);
  const items = Object.fromEntries(base.item.map(item => [item.$.name, item._]));
  assert.equal(items["android:windowSplashScreenBehavior"], undefined);
  assert.equal(items.windowSplashScreenAnimatedIcon, "@drawable/splashscreen_logo");
  assert.equal(items.windowSplashScreenBackground, "@color/splashscreen_background");
  assert.equal(items.postSplashScreenTheme, "@style/AppTheme");

  const modern = await readResourcesXMLAsync({
    path: join(root, "app/src/main/res/values-v33/still_splash.xml"),
  });
  const override = findResourceGroup(modern.resources.style, splash);
  assert.ok(override);
  assert.deepEqual(Object.fromEntries(override.item.map(item => [item.$.name, item._])), {
    ...items,
    "android:windowSplashScreenBehavior": "icon_preferred",
  });
});
