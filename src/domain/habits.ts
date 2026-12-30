import type { Completion, DateKey, Habit, HabitDraft, Weekday } from "./models";
import { addDays, datesBetween, parseDate, weekDates } from "./dates";
import { isHabitEmoji } from "./emoji";
import { isTimeOfDay } from "./groups";

export function scheduleOn(habit: Habit, date: DateKey) {
  return habit.schedules.findLast((schedule) => schedule.effectiveDate <= date);
}
export function pendingResumeDate(habit: Habit, today: DateKey) {
  if (habit.archived || habit.createdDate > today) return;
  return habit.periods.find(
    (period) => period.endDate === null && period.startDate > today,
  )?.startDate;
}
function isActiveOn(habit: Habit, date: DateKey): boolean {
  return habit.periods.some(
    (period) =>
      period.startDate <= date && (!period.endDate || period.endDate > date),
  );
}
export function pausedUntil(habit: Habit, today: DateKey) {
  const resumeDate = pendingResumeDate(habit, today);
  return resumeDate && !isActiveOn(habit, today) ? resumeDate : undefined;
}
export function isScheduled(habit: Habit, date: DateKey): boolean {
  if (date < habit.createdDate || !isActiveOn(habit, date)) return false;
  const schedule = scheduleOn(habit, date);
  return !!schedule && (
    schedule.weeklyTarget !== undefined ||
    schedule.weekdays.includes(parseDate(date).getDay() as Weekday)
  );
}
export function indexCheckIns(records: Completion[], today: DateKey) {
  const byHabit = new Map<string, Set<DateKey>>();
  for (const { habitId, date } of records) {
    if (date > today) continue;
    const dates = byHabit.get(habitId) ?? new Set<DateKey>();
    dates.add(date);
    byHabit.set(habitId, dates);
  }
  return { byHabit, through: today };
}

type CheckIns = Completion[] | ReturnType<typeof indexCheckIns>;
export function completionSet(
  records: CheckIns,
  habitId: string,
  today: DateKey,
) {
  if (!Array.isArray(records)) {
    const dates = records.byHabit.get(habitId) ?? new Set<DateKey>();
    return records.through <= today ? dates : new Set([...dates].filter(day => day <= today));
  }
  return new Set(
    records
      .filter((value) => value.habitId === habitId && value.date <= today)
      .map((value) => value.date),
  );
}
// Today only needs the active run. Stop as soon as a missed day breaks it.
export function currentStreak(habit: Habit, records: CheckIns, today: DateKey) {
  const completed = completionSet(records, habit.id, today);
  let count = 0;
  for (let day = today; day >= habit.createdDate; day = addDays(day, -1)) {
    if (scheduleOn(habit, day)?.weeklyTarget !== undefined) break;
    if (completed.has(day)) count++;
    else if (day !== today && isScheduled(habit, day)) break;
  }
  return count;
}
export function habitStats(
  habit: Habit,
  records: CheckIns,
  today: DateKey,
) {
  const completed = completionSet(records, habit.id, today);
  let eligibleDays = 0;
  let run = 0,
    longestStreak = 0,
    totalCompleted = 0;
  for (const date of datesBetween(habit.createdDate, today)) {
    if (scheduleOn(habit, date)?.weeklyTarget !== undefined) {
      run = 0;
      continue;
    }
    if (!completed.has(date) && !isScheduled(habit, date)) continue;
    eligibleDays++;
    if (completed.has(date)) {
      run++;
      totalCompleted++;
      longestStreak = Math.max(longestStreak, run);
    } else if (date !== today) run = 0;
  }
  return {
    currentStreak: run,
    longestStreak,
    totalCompleted: completed.size,
    completionRate: eligibleDays
      ? Math.round((totalCompleted / eligibleDays) * 100)
      : 0,
  };
}
export function calendarProgress(
  habits: Habit[],
  records: Completion[],
  dates: DateKey[],
  today: DateKey,
) {
  // Only keep check-ins for the requested range. A month needs one pass over history.
  const completedByDate = new Map<DateKey, Set<string>>();
  const weeklyCheckIns = new Map<DateKey, number>();
  for (const date of dates) {
    if (date <= today) completedByDate.set(date, new Set());
  }
  for (const { date, habitId } of records) completedByDate.get(date)?.add(habitId);

  const days = dates.map((date) => {
    const done = completedByDate.get(date);
    let completed = 0;
    let scheduled = 0;
    let weekly = 0;
    if (done) {
      for (const habit of habits) {
        const checked = done.has(habit.id);
        if (scheduleOn(habit, date)?.weeklyTarget !== undefined) {
          if (checked) weekly++;
        } else if (checked) {
          completed++;
          scheduled++;
        } else if (isScheduled(habit, date)) scheduled++;
      }
    }
    if (weekly) weeklyCheckIns.set(date, weekly);
    const rate = scheduled ? Math.round((completed / scheduled) * 100) : 0;
    return { date, completed, scheduled, rate };
  });
  return { days, completedByDate, weeklyCheckIns };
}
export function summarize(
  habits: Habit[],
  records: Completion[],
  dates: DateKey[],
  today: DateKey,
) {
  let completed = 0;
  let scheduled = 0;
  for (const day of calendarProgress(habits, records, dates, today).days) {
    completed += day.completed;
    scheduled += day.scheduled;
  }
  return {
    completed,
    scheduled,
    rate: scheduled ? Math.round((completed / scheduled) * 100) : 0,
  };
}
export function weeklyGoalProgress(
  habit: Habit,
  records: CheckIns,
  today: DateKey,
) {
  if (habit.createdDate > today) return { completed: 0, target: 0 };
  const done = completionSet(records, habit.id, today);
  let eligible = 0;
  let completed = 0;
  let target = 0;
  for (const day of weekDates(today)) {
    const goal = scheduleOn(habit, day)?.weeklyTarget;
    if (goal === undefined || !(done.has(day) || isScheduled(habit, day))) continue;
    eligible++;
    if (day <= today || target === 0) target = goal;
    if (done.has(day)) completed++;
  }
  return { completed, target: Math.min(target, eligible) };
}
export function isWeeklyGoalMet({ completed, target }: ReturnType<typeof weeklyGoalProgress>) {
  return target > 0 && completed >= target;
}
export type HabitDraftErrors = Partial<Record<keyof HabitDraft, string>>;
export function getDraftErrors(draft: HabitDraft): HabitDraftErrors {
  const errors: HabitDraftErrors = {};
  const name = draft.name.trim();
  if (draft.timeOfDay !== undefined && !isTimeOfDay(draft.timeOfDay))
    errors.timeOfDay = "Choose a valid time of day.";
  if (!name || name.length > 80)
    errors.name = "Give your habit a name of 1–80 characters.";
  if (
    draft.weeklyTarget === undefined &&
    (!draft.weekdays.length ||
      draft.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6))
  )
    errors.weekdays = "Choose at least one day.";
  if (
    draft.weeklyTarget !== undefined &&
    (!Number.isInteger(draft.weeklyTarget) || draft.weeklyTarget < 1 || draft.weeklyTarget > 7)
  )
    errors.weeklyTarget = "Choose a goal between 1 and 7 days.";
  if (
    draft.reminderTime !== null &&
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.reminderTime)
  )
    errors.reminderTime = "Choose a valid reminder time.";
  if (draft.description.length > 500)
    errors.description = "Keep the description under 500 characters.";
  if (!isHabitEmoji(draft.emoji)) errors.emoji = "Choose or enter one emoji.";
  if (!/^#[0-9a-fA-F]{6}$/.test(draft.color)) errors.color = "Choose a color.";
  return errors;
}
export function validateDraft(draft: HabitDraft): HabitDraft {
  const firstError = Object.values(getDraftErrors(draft))[0];
  if (firstError) throw new Error(firstError);
  return {
    ...draft,
    name: draft.name.trim(),
    emoji: draft.emoji.trim(),
    description: draft.description.trim(),
    weekdays: draft.weeklyTarget === undefined
      ? [...new Set(draft.weekdays)].sort((a, b) => a - b)
      : [],
  };
}
