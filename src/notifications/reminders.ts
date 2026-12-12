import type { Completion, Habit } from "../domain/models";
import { addDays, weekDates } from "../domain/dates";
import {
  isScheduled,
  isWeeklyGoalMet,
  pendingResumeDate,
  scheduleOn,
  weeklyGoalProgress,
} from "../domain/habits";
export interface ReminderPlan {
  id: string;
  habitId: string;
  title: string;
  body: string;
  hour: number;
  minute: number;
  weekday: number | null;
  occurrenceDate?: string;
  startsOn?: string;
  signature: string;
}
export interface ScheduledReminder {
  id: string;
  signature: string;
}
export interface ReminderDriver {
  list(): Promise<ScheduledReminder[]>;
  cancel(id: string): Promise<void>;
  schedule(plan: ReminderPlan): Promise<void>;
}
export function buildReminderPlan(
  habits: Habit[],
  today: string,
  timeZone: string,
  completions: Completion[] = [],
  canDeferRecurring = false,
  now = new Date(),
): ReminderPlan[] {
  const completedToday = new Set(
    completions.filter((entry) => entry.date === today).map((entry) => entry.habitId),
  );
  return habits.flatMap((habit) => {
    if (habit.archived || !habit.reminderTime) return [];
    const resumeDate = pendingResumeDate(habit, today);
    const schedule = scheduleOn(habit, resumeDate ?? today);
    if (!schedule) return [];
    const [hour = 9, minute = 0] = habit.reminderTime.split(":").map(Number);
    const done = completedToday.has(habit.id);
    const timePassed = hour * 60 + minute <= now.getHours() * 60 + now.getMinutes();
    const title = `${habit.emoji} ${habit.name}`;
    const body = "Check in when you’re done.";
    const beforePause: ReminderPlan[] = [];
    if (resumeDate) {
      // Travelling back across midnight can expose active dates before a saved pause.
      for (const period of habit.periods) {
        if (!period.endDate || period.endDate <= today) continue;
        const start = period.startDate > today ? period.startDate : today;
        for (let date = start; date < period.endDate && date < resumeDate; date = addDays(date, 1)) {
          if (date === today && (done || timePassed)) continue;
          if (!isScheduled(habit, date)) continue;
          if (scheduleOn(habit, date)?.weeklyTarget !== undefined &&
              isWeeklyGoalMet(weeklyGoalProgress(habit, completions, date))) continue;
          beforePause.push({
            id: `still:${habit.id}:before-pause:${date}`,
            habitId: habit.id, title, body, hour, minute, weekday: null, occurrenceDate: date,
            signature: JSON.stringify(["before-pause", title, body, date, hour, minute, timeZone]),
          });
          if (beforePause.length > 60) return beforePause; // Reconciliation reports the slot limit.
        }
      }
    }
    let firstReminderDate = resumeDate;
    // Keep Android's recurring alarm, but never let it fire again on a completed day.
    // A platform with only dated deferrals can keep its normal recurrence after the alert time.
    if (!firstReminderDate && done && (canDeferRecurring || !timePassed) && isScheduled(habit, today))
      firstReminderDate = addDays(today, 1);
    if (
      schedule.weeklyTarget !== undefined &&
      isWeeklyGoalMet(weeklyGoalProgress(habit, completions, today))
    ) {
      const nextMonday = addDays(weekDates(today)[0]!, 7);
      if (!firstReminderDate || firstReminderDate < nextMonday)
        firstReminderDate = nextMonday;
    }
    // Use a dated alert when the platform cannot delay a recurring reminder.
    if (firstReminderDate && !canDeferRecurring) {
      for (let offset = 0; offset < 7; offset++) {
        const occurrenceDate = addDays(firstReminderDate, offset);
        if (isScheduled(habit, occurrenceDate))
          return [...beforePause, {
            id: `still:${habit.id}:resume`,
            habitId: habit.id,
            title, body, weekday: null, hour, minute, occurrenceDate,
            signature: JSON.stringify(["resume-v1", title, body, occurrenceDate, hour, minute, timeZone]),
          }];
      }
      return beforePause;
    }
    const days =
      schedule.weeklyTarget !== undefined || schedule.weekdays.length === 7
        ? [null]
        : [...schedule.weekdays].sort((a, b) => a - b).map((day) => day + 1);
    return beforePause.concat(days.map((weekday) => {
      const id = `still:${habit.id}:${weekday ?? "daily"}`;
      return {
        id,
        habitId: habit.id,
        title,
        body,
        weekday,
        hour,
        minute,
        ...(firstReminderDate ? { startsOn: firstReminderDate } : {}),
        signature: JSON.stringify([
          "actions-v3",
          title,
          body,
          weekday,
          hour,
          minute,
          timeZone,
          ...(firstReminderDate ? [firstReminderDate] : []),
        ]),
      };
    }));
  });
}
export async function reconcileReminders(
  driver: ReminderDriver,
  desired: ReminderPlan[],
  enabled: boolean,
): Promise<void> {
  const existing = (await driver.list()).filter((item) =>
    item.id.startsWith("still:"),
  );
  const wanted = enabled ? desired : [];
  // Keep below the iOS pending-notification ceiling. Never silently omit a habit.
  if (wanted.length > 60) {
    for (const item of existing) await driver.cancel(item.id);
    throw new Error(
      "Reminders need more than 60 notification slots. Turn off some habit reminders or use an every-day schedule.",
    );
  }
  const byId = new Map(wanted.map((item) => [item.id, item]));
  try {
    for (const item of existing)
      if (item.signature !== byId.get(item.id)?.signature)
        await driver.cancel(item.id);
    const unchanged = new Set(
      existing
        .filter((item) => item.signature === byId.get(item.id)?.signature)
        .map((item) => item.id),
    );
    for (const item of wanted)
      if (!unchanged.has(item.id)) await driver.schedule(item);
  } catch (error) {
    // Remove any partially updated set; the saved preferences can safely be retried on resume.
    for (const item of await driver.list())
      if (item.id.startsWith("still:")) await driver.cancel(item.id);
    throw error;
  }
}
