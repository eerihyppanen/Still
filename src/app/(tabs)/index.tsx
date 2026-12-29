import { useMemo, useState } from "react";
import { View, Pressable } from "react-native";
import { useRouter } from "expo-router";
import Ionicons from "@expo/vector-icons/Ionicons";
import {
  Button,
  Card,
  Empty,
  Screen,
  Section,
  Txt,
  s,
} from "../../components/ui";
import { useScreenLayout } from "../../components/useScreenLayout";
import { useCheckInUndo } from "../../components/useCheckInUndo";
import { ProgressRing } from "../../components/ProgressRing";
import { HabitRow } from "../../components/HabitRow";
import { Disclosure } from "../../components/Disclosure";
import { StillMark } from "../../components/StillMark";
import { useApp } from "../../state/AppProvider";
import { useTheme } from "../../theme/ThemeProvider";
import {
  currentStreak,
  indexCheckIns,
  isWeeklyGoalMet,
  pausedUntil,
  scheduleOn,
  weeklyGoalProgress,
} from "../../domain/habits";
import { resumeDateLabel, weeklyGoalLabel } from "../../domain/labels";
import { todayHabits } from "../../domain/history";
import { groupTodayHabits } from "../../domain/groups";
import { formatDate, weekDates, parseDate } from "../../domain/dates";
export default function Today() {
  const router = useRouter();
  const { habits, completions, today, busy, notificationStatus } = useApp();
  const { toggle, undo } = useCheckInUndo();
  const { colors } = useTheme();
  const { wide, maxWidth, columnWidth, fontScale } = useScreenLayout();
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const [goalsExpandedDate, setGoalsExpandedDate] = useState<string | null>(null);
  const index = useMemo(() => indexCheckIns(completions, today), [completions, today]);
  const scheduled = useMemo(() => todayHabits(habits, index, today), [habits, index, today]);
  const daily = scheduled.filter(
    (habit) => scheduleOn(habit, today)?.weeklyTarget === undefined,
  );
  const weekly = groupTodayHabits(scheduled.filter(
    (habit) => scheduleOn(habit, today)?.weeklyTarget !== undefined,
  )).flatMap((group) => group.habits);
  const groups = groupTodayHabits(daily);
  const done = new Set(scheduled.filter(h => index.byHabit.get(h.id)?.has(today)).map(h => h.id));
  const dailyCompleted = daily.filter((habit) => done.has(habit.id)).length;
  const weeklyProgress = new Map(weekly.map((habit) => [
    habit.id,
    weeklyGoalProgress(habit, index, today),
  ]));
  const goalsMet = weekly.filter((habit) =>
    isWeeklyGoalMet(weeklyProgress.get(habit.id)!) && !pausedUntil(habit, today),
  );
  const metIds = new Set(goalsMet.map((habit) => habit.id));
  const goalsInProgress = weekly.filter((habit) => !metIds.has(habit.id) && !done.has(habit.id));
  const weeklyCompleted = weekly.filter((habit) => !metIds.has(habit.id) && done.has(habit.id));
  const completed = dailyCompleted + weeklyCompleted.length;
  const goalsExpanded = goalsExpandedDate === today;
  const completedExpanded = expandedDate === today;
  const hasActiveHabits = habits.some((habit) => !habit.archived);
  function renderHabit(habit: (typeof scheduled)[number]) {
    const progress = weeklyProgress.get(habit.id);
    const resume = pausedUntil(habit, today);
    const subtitle = resume
      ? `Paused until ${resumeDateLabel(resume, today)}`
      : progress && weeklyGoalLabel(progress.completed, progress.target);
    return (
      <HabitRow
        key={habit.id}
        habit={habit}
        completed={done.has(habit.id)}
        streak={progress || resume ? undefined : currentStreak(habit, index, today)}
        subtitle={subtitle}
        disabled={busy}
        onToggle={() => toggle(habit.id, today, !done.has(habit.id))}
      />
    );
  }
  const overview = (
    <View style={[{ gap: 16 }, wide && s.column]}>
      <View style={[s.row, { gap: 4 }]}>
        {weekDates(today).map((day) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${formatDate(day, { weekday: "long", day: "numeric", month: "long" })}${day > today ? ". Future date, not available yet" : ". View history"}`}
            accessibilityState={{ disabled: day > today }}
            disabled={day > today}
            key={day}
            onPress={() =>
              router.push({
                pathname: "/(tabs)/history",
                params: { date: day, view: "calendar" },
              })
            }
            style={{
              flex: 1,
              alignItems: "center",
              gap: 4,
              backgroundColor: day === today ? colors.primary : colors.surface,
              paddingVertical: 8,
              borderRadius: 15,
              opacity: day > today ? 0.4 : 1,
            }}
          >
            <Txt
              size={12}
              style={{ color: day === today ? colors.onPrimary : colors.muted }}
            >
              {formatDate(day, { weekday: "narrow" })}
            </Txt>
            <Txt
              size={15}
              weight="600"
              style={{ color: day === today ? colors.onPrimary : colors.text }}
            >
              {parseDate(day).getDate()}
            </Txt>
            <View
              style={{
                width: 4,
                height: 4,
                borderRadius: 2,
                backgroundColor:
                  day === today ? colors.onPrimary : "transparent",
              }}
            />
          </Pressable>
        ))}
      </View>
      {daily.length > 0 && (
        <Card
          style={{
            backgroundColor: colors.tint,
            borderColor: colors.tint,
            padding: 14,
          }}
        >
          <View
            style={[
              s.row,
              fontScale > 1.35 && {
                flexDirection: "column",
                alignItems: "stretch",
              },
            ]}
          >
            <View style={{ flex: 1, gap: 6 }}>
              <Txt size={18} weight="600">
                {dailyCompleted === daily.length
                  ? "All planned habits done"
                  : "Today’s progress"}
              </Txt>
              <Txt size={14} muted>
                {`${dailyCompleted} of ${daily.length} ${daily.length === 1 ? "habit" : "habits"} complete`}
              </Txt>
            </View>
            <ProgressRing
              completed={dailyCompleted}
              total={daily.length}
              size={
                fontScale > 1.35
                  ? Math.min(columnWidth - 30, Math.round(100 * fontScale))
                  : columnWidth < 312
                    ? 76
                    : 88
              }
            />
          </View>
        </Card>
      )}
    </View>
  );
  const habitList = (
    <View style={[{ gap: 16 }, wide && s.column]}>
      {(dailyCompleted < daily.length || !scheduled.length) &&
        groups.length === 1 && (
          <Section
            title={groups[0]!.title}
            aside={daily.length ? `${daily.length} planned` : undefined}
          />
        )}
      {!hasActiveHabits ? (
        <Empty
          title={habits.length ? "All habits are archived" : "No habits yet"}
          message={
            habits.length
              ? "Your history is saved. Restore a habit from Settings."
              : "Add a habit and choose how often to track it."
          }
          action={
            <Button
              title={habits.length ? "Open Settings" : "New habit"}
              icon={habits.length ? "settings-outline" : "add"}
              onPress={() =>
                router.push(habits.length ? "/(tabs)/settings" : "/habit-form")
              }
            />
          }
        />
      ) : !scheduled.length ? (
        <Empty
          icon="partly-sunny-outline"
          title="Nothing scheduled today"
          message="You can view or change your schedule in Habits."
          action={
            <Button
              title="View habits"
              variant="secondary"
              onPress={() => router.push("/(tabs)/habits")}
            />
          }
        />
      ) : (
        <View style={{ gap: 12 }}>
          {groups.map((group) => {
            const unfinished = group.habits.filter(
              (habit) => !done.has(habit.id),
            );
            if (!unfinished.length) return null;
            return (
              <View key={group.key} style={{ gap: 12 }}>
                {groups.length > 1 && (
                  <Section
                    title={group.title}
                    aside={`${unfinished.length} left`}
                  />
                )}
                {unfinished.map(renderHabit)}
              </View>
            );
          })}
          {!!goalsInProgress.length && (
            <View style={{ gap: 12 }}>
              <Section title="Weekly goals" />
              {goalsInProgress.map(renderHabit)}
            </View>
          )}
          {!!goalsMet.length && (
            <Disclosure
              title="Goals met"
              summary="Review or log extra days"
              expanded={goalsExpanded}
              onToggle={() => setGoalsExpandedDate(goalsExpanded ? null : today)}
            >
              {goalsExpanded && goalsMet.map(renderHabit)}
            </Disclosure>
          )}
          {completed > 0 && (
            <Disclosure
              title={`${completed} completed`}
              summary="Review or undo check-ins"
              expanded={completedExpanded}
              onToggle={() => setExpandedDate(completedExpanded ? null : today)}
            >
              {completedExpanded &&
                groups.map((group) => {
                  const finished = group.habits.filter((habit) =>
                    done.has(habit.id),
                  );
                  if (!finished.length) return null;
                  return (
                    <View key={group.key} style={{ gap: 12 }}>
                      {groups.length > 1 && <Txt muted>{group.title}</Txt>}
                      {finished.map(renderHabit)}
                    </View>
                  );
                })}
              {completedExpanded && weeklyCompleted.map(renderHabit)}
            </Disclosure>
          )}
        </View>
      )}
    </View>
  );
  return (
    <Screen footer={undo} contentContainerStyle={{ maxWidth, gap: 16, paddingTop: 16 }}>
      <View style={s.row}>
        <View style={{ flexDirection: "row", gap: 7, alignItems: "center" }}>
          <StillMark size={24} />
          <Txt weight="700" size={wide ? 26 : 21}>
            {wide ? "Today" : "still"}
          </Txt>
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            flexShrink: 1,
          }}
        >
          <Txt size={12} muted style={{ flexShrink: 1 }}>
            {formatDate(today, {
              month: "short",
              day: "numeric",
              year: "numeric",
            })}
          </Txt>
          {habits.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New habit"
              onPress={() => router.push("/habit-form")}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: 14,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.tint,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Ionicons name="add" size={24} color={colors.primary} />
            </Pressable>
          )}
        </View>
      </View>
      {!wide && (
        <Txt size={26} weight="700" style={{ letterSpacing: -0.5 }}>
          Today
        </Txt>
      )}
      {notificationStatus.state === "error" && (
        <Pressable
          accessibilityRole="button"
          accessibilityHint="Open reminder settings"
          onPress={() => router.push("/(tabs)/settings")}
          style={{ minHeight: 44, justifyContent: "center" }}
        >
          <Txt size={14} style={{ color: colors.danger }}>{notificationStatus.message}</Txt>
        </Pressable>
      )}
      <View style={wide ? s.columns : { gap: 16 }}>
        {overview}
        {habitList}
      </View>
    </Screen>
  );
}
