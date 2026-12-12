const { join } = require("node:path");
const { AndroidConfig, XML, withAndroidStyles } = require("expo/config-plugins");

// Register before expo-splash-screen so this mod runs after Expo builds the theme.
module.exports = function withAndroidSplash(config) {
  return withAndroidStyles(config, async (current) => {
    const { modRequest, modResults } = current;
    const splash = AndroidConfig.Resources.findResourceGroup(
      modResults.resources.style,
      { name: "Theme.App.SplashScreen" },
    );
    const behavior = "android:windowSplashScreenBehavior";
    if (!splash?.item?.some((item) => item.$.name === behavior)) return current;

    // Android selects a complete style for each API level. Keep all of Expo's
    // icon, background and theme references in the Android 13+ version.
    if (!modRequest.introspect) {
      await XML.writeXMLAsync({
        path: join(modRequest.platformProjectRoot, "app/src/main/res/values-v33/still_splash.xml"),
        xml: { resources: { style: [splash] } },
      });
    }
    splash.item = splash.item.filter((item) => item.$.name !== behavior);
    return current;
  });
};
