import type { Completion, DateKey, Habit } from "./models";
import { calendarProgress, indexCheckIns, isScheduled, summarize, weeklyGoalProgress } from "./habits";
import { weekDates } from "./dates";
export function dailyProgress(
  habits: Habit[],
  records: Completion[],
  dates: DateKey[],
  today: DateKey,
) {
  return calendarProgress(habits, records, dates, today).days;
}
export function todayHabits(
  habits: Habit[],
  records: Completion[] | ReturnType<typeof indexCheckIns>,
  today: DateKey,
): Habit[] {
  const index = Array.isArray(records) ? indexCheckIns(records, today) : records;
  return habits.filter(
    (habit) => !habit.archived && (index.byHabit.get(habit.id)?.has(today) || isScheduled(habit, today)),
  );
}

export function weeklyRecap(
  habits: Habit[],
  records: Completion[],
  today: DateKey,
) {
  const dates = weekDates(today).filter((date) => date <= today);
  const thisWeek = records.filter(record => record.date >= dates[0]! && record.date <= today);
  const total = summarize(habits, thisWeek, dates, today);
  const mostConsistent = habits
    .map((habit) => ({ habit, ...summarize([habit], thisWeek, dates, today) }))
    .filter((result) => result.completed > 0)
    .sort(
      (a, b) =>
        b.completed * a.scheduled - a.completed * b.scheduled ||
        b.completed - a.completed ||
        a.habit.name.localeCompare(b.habit.name),
    )[0];
  const missedDays = dailyProgress(
    habits,
    thisWeek,
    dates.slice(0, -1),
    today,
  ).filter((day) => day.completed < day.scheduled);
  const lowest = missedDays.reduce<(typeof missedDays)[number] | undefined>(
    (lowest, day) =>
      !lowest ||
      day.completed * lowest.scheduled < lowest.completed * day.scheduled
        ? day
        : lowest,
    undefined,
  );
  const hardestDays = lowest
    ? missedDays.filter(
        (day) =>
          day.completed * lowest.scheduled === lowest.completed * day.scheduled,
      )
    : [];
  const weeklyGoals = habits
    .filter((habit) => habit.schedules.some((schedule) => schedule.weeklyTarget !== undefined))
    .map((habit) => ({ habit, ...weeklyGoalProgress(habit, thisWeek, today) }))
    .filter((goal) => goal.target > 0);
  return { dates, total, mostConsistent, hardestDays, weeklyGoals };
}
