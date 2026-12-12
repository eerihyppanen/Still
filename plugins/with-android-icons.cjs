const { withFinalizedMod } = require("expo/config-plugins");
const fs = require("node:fs");
const path = require("node:path");

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

function normalizeIcons(res, icon) {
  const sharedLeaf = icon.foregroundImage && icon.foregroundImage === icon.monochromeImage;
  if (sharedLeaf) {
    for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
      const file = path.join(res, "mipmap-anydpi-v26", name);
      const xml = fs.readFileSync(file, "utf8");
      fs.writeFileSync(file, xml.replaceAll("@mipmap/ic_launcher_monochrome", "@mipmap/ic_launcher_foreground"));
    }
  }

  // SDK 58's icon generator can write PNG bytes under .webp names. Check
  // the actual format so a later prebuild can switch to genuine WebP.
  for (const dir of fs.readdirSync(res)) {
    if (!/^mipmap-(?:m|h|x{1,3}h)dpi$/.test(dir)) continue;
    const folder = path.join(res, dir);
    for (const file of fs.readdirSync(folder)) {
      if (!/^ic_launcher(?:_round|_foreground|_monochrome|_background)?\.webp$/.test(file)) continue;
      const webp = path.join(folder, file);
      const png = webp.replace(/\.webp$/, ".png");
      if (sharedLeaf && file === "ic_launcher_monochrome.webp") {
        fs.unlinkSync(webp);
        fs.rmSync(png, { force: true });
      } else if (fs.readFileSync(webp).subarray(0, 8).equals(pngSignature)) {
        fs.renameSync(webp, png);
      } else {
        fs.rmSync(png, { force: true });
      }
    }
  }
}

module.exports = (config) => withFinalizedMod(config, [
  "android",
  async (current) => {
    const res = path.join(current.modRequest.platformProjectRoot, "app/src/main/res");
    normalizeIcons(res, current.android.adaptiveIcon);
    return current;
  },
]);
module.exports.normalizeIcons = normalizeIcons;
