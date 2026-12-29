import type { Snapshot } from "../domain/models";
import { todayHabits } from "../domain/history";
import { groupTodayHabits } from "../domain/groups";
import { addDays, formatDate, weekDates } from "../domain/dates";
import { indexCheckIns, isWeeklyGoalMet, scheduleOn, weeklyGoalProgress } from "../domain/habits";

export interface TodayWidgetSnapshot {
  dateLabel: string;
  progress: string;
  rows: string[];
  more: string;
}
export function buildWidgetSnapshot(
  snapshot: Snapshot,
  today: string,
): TodayWidgetSnapshot {
  return {
    dateLabel: formatDate(today, { weekday: "short", month: "short", day: "numeric" }),
    ...widgetContent(snapshot, today),
  };
}

function widgetContent(snapshot: Snapshot, today: string) {
  const index = indexCheckIns(snapshot.completions, today);
  const scheduled = groupTodayHabits(
    todayHabits(snapshot.habits, index, today),
  ).flatMap((group) => group.habits);
  const done = new Set(scheduled.filter(h => index.byHabit.get(h.id)?.has(today)).map(h => h.id));
  const weekly = new Map(scheduled
    .filter((habit) => scheduleOn(habit, today)?.weeklyTarget !== undefined)
    .map((habit) => [habit.id, weeklyGoalProgress(habit, index, today)]));
  const daily = scheduled.filter((habit) => !weekly.has(habit.id));
  const completed = daily.filter((habit) => done.has(habit.id)).length;
  const met = new Set(
    [...weekly].filter(([, goal]) => isWeeklyGoalMet(goal)).map(([id]) => id),
  );
  const ordered = [
    ...daily.filter((habit) => !done.has(habit.id)),
    ...scheduled.filter((habit) => weekly.has(habit.id) && !met.has(habit.id) && !done.has(habit.id)),
    ...scheduled.filter((habit) => met.has(habit.id)),
    ...scheduled.filter((habit) => done.has(habit.id) && !met.has(habit.id)),
  ];
  return {
    progress: daily.length
      ? `${completed} of ${daily.length} complete`
      : weekly.size ? "Weekly goals" : "No habits planned",
    rows: ordered
      .slice(0, 3)
      .map((habit) => {
        const goal = weekly.get(habit.id);
        const name = habit.name.length > 35 ? habit.name.slice(0, 34) + "…" : habit.name;
        return `${done.has(habit.id) || met.has(habit.id) ? "✓" : "☐"} ${habit.emoji} ${name}${goal ? ` · ${goal.completed}/${goal.target} this week` : ""}`;
      }),
    more: scheduled.length > 3 ? `+${scheduled.length - 3} more in Still` : "",
  };
}

// The Android widget runs in isolation. Provide only the three visible rows
// for each day, without copying the database or private notes into its props.
// A week with a transition (pause, schedule change or check-in) can differ
// from its successor. After that, the same seven days repeat until a change.
export function buildWidgetWeeks(snapshot: Snapshot, today: string) {
  const first = weekDates(addDays(today, -1))[0]!; // allow travel back across midnight
  const changes = new Set([first]);
  function include(date: string | null) {
    if (date && date >= first) changes.add(date);
  }
  const habits = snapshot.habits.filter(habit => !habit.archived);
  for (const habit of habits) {
    include(habit.createdDate);
    for (const schedule of habit.schedules) include(schedule.effectiveDate);
    for (const period of habit.periods) {
      include(period.startDate);
      include(period.endDate);
    }
  }
  const completions = snapshot.completions.filter(entry => entry.date >= first);
  for (const entry of completions) include(entry.date);
  const mondays = new Set<string>();
  for (const date of changes) {
    const monday = weekDates(date)[0]!;
    mondays.add(monday);
    mondays.add(addDays(monday, 7));
  }
  const recent = { ...snapshot, habits, completions };
  return [...mondays].sort().map(monday => ({
    monday,
    days: weekDates(monday).map(date => widgetContent(recent, date)),
  }));
}
