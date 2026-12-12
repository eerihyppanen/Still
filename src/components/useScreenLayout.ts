import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const singleWidth = 680;
export const doubleWidth = 1080;
export const columnGap = 20;
export const screenPadding = 24;

export function useScreenLayout() {
  const { width, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const available = width - insets.left - insets.right;
  // Keep the month grid, weekday controls and longer labels usable at larger text sizes.
  const wide = Math.min(available, doubleWidth) >= 840 * Math.max(1, fontScale);
  const maxWidth = wide ? doubleWidth : singleWidth;
  const contentWidth = Math.min(maxWidth, available) - screenPadding * 2;
  const columnWidth = wide ? (contentWidth - columnGap) / 2 : contentWidth;
  return { wide, maxWidth, columnWidth, fontScale };
}
