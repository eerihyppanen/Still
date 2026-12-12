import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import Ionicons from "@expo/vector-icons/Ionicons";
import { Button, Card, Txt, s } from "./ui";
import { HabitRow } from "./HabitRow";
import { useTheme } from "../theme/ThemeProvider";
import { useApp } from "../state/AppProvider";
import { calendarProgress, isScheduled, scheduleOn } from "../domain/habits";
import { formatDate, monthDates, parseDate, shiftMonth } from "../domain/dates";
import type { Completion, DateKey, Habit } from "../domain/models";

export function CalendarHistory({
  wide = false,
  habits,
  records,
  today,
  initialDate = today,
  selectedDate,
  onDateChange,
}: {
  wide?: boolean;
  habits: Habit[];
  records: Completion[];
  today: DateKey;
  initialDate?: DateKey;
  selectedDate?: DateKey;
  onDateChange?: (date: DateKey) => void;
}) {
  const [localDate, setLocalDate] = useState(
    initialDate > today ? today : initialDate,
  );
  const date = selectedDate ?? localDate;
  const selected = date > today ? today : date;
  const month = selected.slice(0, 7) + "-01";
  const { colors } = useTheme();
  const app = useApp();
  const { days, weeklyCheckIns, completedByDate } = useMemo(
    () => calendarProgress(habits, records, monthDates(month), today),
    [habits, records, month, today],
  );
  const offset = (parseDate(month).getDay() + 6) % 7;
  const earliest =
    habits
      .reduce((min, h) => (h.createdDate < min ? h.createdDate : min), today)
      .slice(0, 7) + "-01";
  const done = completedByDate.get(selected) ?? new Set<string>();
  const selectedHabits = habits.filter(
    (h) => isScheduled(h, selected) || done.has(h.id),
  );
  const selectedProgress = days.find((day) => day.date === selected);
  function selectDate(date: DateKey) {
    setLocalDate(date);
    onDateChange?.(date);
  }
  function changeMonth(amount: number) {
    const next = shiftMonth(month, amount);
    selectDate(next.slice(0, 7) === today.slice(0, 7) ? today : next);
  }
  const grid = (
    <View style={[{ gap: 8 }, wide && s.column]}>
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Previous month"
          disabled={month <= earliest}
          onPress={() => changeMonth(-1)}
          style={{ padding: 12, opacity: month <= earliest ? 0.3 : 1 }}
        >
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <Txt size={18} weight="600">
          {formatDate(month, { month: "long", year: "numeric" })}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next month"
          disabled={month >= today.slice(0, 7) + "-01"}
          onPress={() => changeMonth(1)}
          style={{
            padding: 12,
            opacity: month >= today.slice(0, 7) + "-01" ? 0.3 : 1,
          }}
        >
          <Ionicons name="chevron-forward" size={20} color={colors.text} />
        </Pressable>
      </View>
      <View style={{ flexDirection: "row" }}>
        {["M", "T", "W", "T", "F", "S", "S"].map((day, i) => (
          <View
            key={i}
            style={{
              width: "14.2857%",
              alignItems: "center",
              paddingVertical: 6,
            }}
          >
            <Txt size={12} muted>
              {day}
            </Txt>
          </View>
        ))}
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        {Array.from({ length: offset }, (_, i) => (
          <View key={`blank-${i}`} style={{ width: "14.2857%", height: 44 }} />
        ))}
        {days.map((day) => {
          const full = day.scheduled > 0 && day.completed === day.scheduled;
          const weekly = weeklyCheckIns.get(day.date) ?? 0;
          return (
            <Pressable
              key={day.date}
              accessibilityRole="button"
              accessibilityState={{
                selected: selected === day.date,
                disabled: day.date > today,
              }}
              accessibilityLabel={[
                formatDate(day.date, { month: "long", day: "numeric" }),
                day.scheduled ? `${day.completed} of ${day.scheduled} planned check-ins complete` : undefined,
                weekly ? `${weekly} weekly goal ${weekly === 1 ? "check-in" : "check-ins"}` : undefined,
              ].filter(Boolean).join(", ")}
              disabled={day.date > today}
              onPress={() => selectDate(day.date)}
              hitSlop={2}
              style={{
                width: "14.2857%",
                minHeight: 44,
                padding: 2,
                opacity: day.date > today ? 0.3 : 1,
              }}
            >
              <View
                style={{
                  flex: 1,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 13,
                  gap: 2,
                  backgroundColor: full
                    ? colors.successTint
                    : selected === day.date
                      ? colors.tint
                      : "transparent",
                  borderWidth: 1.5,
                  borderColor:
                    selected === day.date ? colors.primary : "transparent",
                }}
              >
                <Txt
                  size={15}
                  weight={day.date === today ? "700" : "400"}
                  style={{ color: full ? colors.success : colors.text }}
                >
                  {parseDate(day.date).getDate()}
                </Txt>
                <Txt
                  size={9}
                  allowFontScaling={false}
                  style={{
                    height: 11,
                    lineHeight: 11,
                    includeFontPadding: false,
                    textAlignVertical: "center",
                    color: full ? colors.success : colors.primary,
                  }}
                >
                  {full ? "✓" : day.completed || weekly ? "●" : day.scheduled ? "·" : ""}
                </Txt>
              </View>
            </Pressable>
          );
        })}
      </View>
      <Txt size={12} muted>
        ✓ All planned done ● Check-in · Planned
      </Txt>
    </View>
  );
  const checkIns = (
    <View style={[{ gap: 8 }, wide && s.column]}>
      <View style={[s.row, { flexWrap: "wrap" }]}>
        <Txt weight="600">
          {formatDate(selected, { month: "short", day: "numeric" })}
        </Txt>
        {!!selectedProgress?.scheduled && (
          <Txt muted size={13}>
            {selectedProgress.completed} of {selectedProgress.scheduled} planned complete
          </Txt>
        )}
      </View>
      {!selectedHabits.length ? (
        <Txt size={14} muted>
          No habits were scheduled for this date.
        </Txt>
      ) : (
        selectedHabits.map((habit) => (
          <HabitRow
            key={habit.id}
            habit={habit}
            compact
            completed={done.has(habit.id)}
            subtitle={scheduleOn(habit, selected)?.weeklyTarget !== undefined
              ? "Weekly goal"
              : habit.archived ? "Archived habit" : undefined}
            disabled={app.busy}
            onToggle={() =>
              void app
                .setCompletion(habit.id, selected, !done.has(habit.id))
                .catch(() => undefined)
            }
          />
        ))
      )}
      {(selected !== today || month.slice(0, 7) !== today.slice(0, 7)) && (
        <Button
          title="Back to today"
          variant="secondary"
          onPress={() => {
            selectDate(today);
          }}
        />
      )}
    </View>
  );
  return (
    <Card style={[{ padding: 16, gap: 8 }, wide && s.columns]}>
      {grid}
      <View
        style={[
          { backgroundColor: colors.border },
          wide ? { width: 1, alignSelf: "stretch" } : { height: 1, marginVertical: 6 },
        ]}
      />
      {checkIns}
    </Card>
  );
}
