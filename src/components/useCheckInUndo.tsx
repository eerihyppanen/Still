import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, Pressable, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { formatDate } from "../domain/dates";
import type { Completion, DateKey } from "../domain/models";
import { useApp } from "../state/AppProvider";
import { useTheme } from "../theme/ThemeProvider";
import { Txt } from "./ui";
import { singleWidth } from "./useScreenLayout";

export function useCheckInUndo() {
  const { busy, habits, today, setCompletion } = useApp();
  const { colors } = useTheme();
  const [last, setLast] = useState<Completion | null>(null);
  const request = useRef(0);

  useFocusEffect(useCallback(() => () => {
    request.current++;
    setLast(null);
  }, []));

  useEffect(() => {
    if (!last) return;
    const timeout = 6000;
    let active = true;
    let timer = setTimeout(() => setLast(null), timeout);
    if (Platform.OS === "android") {
      void AccessibilityInfo.getRecommendedTimeoutMillis(timeout).then(ms => {
        if (!active || ms <= timeout) return;
        clearTimeout(timer);
        timer = setTimeout(() => setLast(null), ms);
      }).catch(() => undefined);
    }
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [last]);

  function toggle(habitId: string, date: DateKey, complete: boolean) {
    const current = ++request.current;
    void setCompletion(habitId, date, complete).then(offerUndo => {
      if (current === request.current) setLast(offerUndo ? { habitId, date } : null);
    }).catch(() => undefined); // AppGate displays storage errors.
  }

  const habit = last && habits.find(item => item.id === last.habitId);
  const undo = last && habit && (
    <View style={{
      width: "100%", maxWidth: singleWidth, alignSelf: "center",
      paddingHorizontal: 16, paddingVertical: 6,
    }}>
      <View style={{
        flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16,
        backgroundColor: colors.text, paddingLeft: 16, paddingRight: 4, paddingVertical: 3,
      }}>
        <Txt accessibilityLiveRegion="polite" size={14} numberOfLines={2}
          style={{ flex: 1, color: colors.background }}>
          {habit.name} · {last.date === today ? "Done" : formatDate(last.date, { month: "short", day: "numeric" })}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Undo check-in for ${habit.name}`}
          disabled={busy}
          onPress={() => toggle(last.habitId, last.date, false)}
          style={{ minHeight: 48, paddingHorizontal: 16, justifyContent: "center" }}
        >
          <Txt weight="700" style={{ color: colors.background }}>Undo</Txt>
        </Pressable>
      </View>
    </View>
  );
  return { toggle, undo };
}
