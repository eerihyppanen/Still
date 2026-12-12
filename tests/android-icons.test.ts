import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const app = require("../app.json").expo;

test("the launcher uses the purple background color and one leaf for both icon modes", () => {
  const icon = app.android.adaptiveIcon;
  assert.equal(icon.backgroundColor, "#6B56BB");
  assert.equal(icon.backgroundImage, undefined);
  assert.equal(icon.foregroundImage, icon.monochromeImage);
  assert.ok(app.plugins.includes("./plugins/with-android-icons.cjs"));
});

test("prebuild normalizes PNG names, preserves real WebP, and reuses the leaf on repeat builds", async (t) => {
  const { normalizeIcons } = require("../plugins/with-android-icons.cjs");
  const res = await mkdtemp(join(tmpdir(), "still-icons-"));
  t.after(() => rm(res, { recursive: true, force: true }));
  const density = join(res, "mipmap-mdpi");
  const adaptive = join(res, "mipmap-anydpi-v26");
  await mkdir(density);
  await mkdir(adaptive);
  const png = await readFile(app.android.adaptiveIcon.foregroundImage);
  const webp = Buffer.from("RIFF....WEBP");
  for (const data of [png, png, webp]) {
    for (const layer of ["", "_foreground", "_monochrome", "_round"]) {
      await writeFile(join(density, "ic_launcher" + layer + ".webp"), data);
    }
    for (const file of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      await writeFile(join(adaptive, file), '<monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>');
    }
    normalizeIcons(res, app.android.adaptiveIcon);
    const ext = data === png ? ".png" : ".webp";
    assert.deepEqual((await readdir(density)).sort(), ["", "_foreground", "_round"].map(
      layer => "ic_launcher" + layer + ext,
    ));
    assert.deepEqual(await readFile(join(density, "ic_launcher_foreground" + ext)), data);
    for (const file of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      assert.match(await readFile(join(adaptive, file), "utf8"), /@mipmap\/ic_launcher_foreground"/);
    }
  }
});
