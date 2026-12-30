import type { Completion, Habit } from "../domain/models";
import { addDays, parseDate, weekDates } from "../domain/dates";
import {
  isScheduled,
  indexCheckIns,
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
  // A dated iOS reminder temporarily stands in for these recurring requests.
  replaces?: string[];
  occurrenceDate?: string;
  startsOn?: string;
  signature: string;
}
export interface ScheduledReminder {
  id: string;
  signature: string;
}
export interface ReminderDriver {
  reservations?: {
    loadReminderReservations(): Promise<string[]>;
    saveReminderReservations(ids: string[]): Promise<void>;
  };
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
  const weekStart = weekDates(today)[0]!;
  const recent = indexCheckIns(completions.filter(entry => entry.date >= weekStart), today);
  return habits.flatMap((habit) => {
    if (habit.archived || !habit.reminderTime) return [];
    const resumeDate = pendingResumeDate(habit, today);
    const schedule = scheduleOn(habit, resumeDate ?? today);
    if (!schedule) return [];
    const [hour = 9, minute = 0] = habit.reminderTime.split(":").map(Number);
    const done = recent.byHabit.get(habit.id)?.has(today);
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
          if (!canDeferRecurring && beforePause.length > 60) return beforePause; // iOS slot limit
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
      isWeeklyGoalMet(weeklyGoalProgress(habit, recent, today))
    ) {
      const nextMonday = addDays(weekDates(today)[0]!, 7);
      if (!firstReminderDate || firstReminderDate < nextMonday)
        firstReminderDate = nextMonday;
    }
    const days =
      schedule.weeklyTarget !== undefined || schedule.weekdays.length === 7
        ? [null]
        : [...schedule.weekdays].sort((a, b) => a - b).map((day) => day + 1);
    const recurringId = (weekday: number | null) => `still:${habit.id}:${weekday ?? "daily"}`;
    // Use a dated alert when the platform cannot delay a recurring reminder.
    if (firstReminderDate && !canDeferRecurring) {
      for (let offset = 0; offset < 7; offset++) {
        const occurrenceDate = addDays(firstReminderDate, offset);
        if (isScheduled(habit, occurrenceDate))
          return [...beforePause, {
            id: `still:${habit.id}:resume`,
            replaces: days.map(recurringId),
            habitId: habit.id,
            title, body, weekday: null, hour, minute, occurrenceDate,
            signature: JSON.stringify(["resume-v1", title, body, occurrenceDate, hour, minute, timeZone]),
          }];
      }
      return beforePause;
    }
    return beforePause.concat(days.map((weekday) => {
      const id = recurringId(weekday);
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
function slotCount(plans: ReminderPlan[]) {
  return plans.reduce((count, plan) => count + (plan.replaces?.length || 1), 0);
}

function fitReminders(
  plans: ReminderPlan[], scheduled: Map<string, string>, saved: string[], limit: number,
) {
  // Allocate each recurring ID once, even when one dated alert represents many days.
  const held = new Set([...scheduled.keys(), ...saved]);
  const savedHabits = new Set(saved.map(id => id.split(":")[1]));
  const reserved = new Map<string, string[]>();
  const additions = new Map<string, string[]>();
  for (const plan of plans) {
    // Older versions saved no IDs alongside a pending :resume request.
    const legacy = !savedHabits.has(plan.habitId) &&
      scheduled.has(`still:${plan.habitId}:resume`) && !plan.occurrenceDate;
    for (const id of plan.replaces ?? [plan.id]) {
      const groups = held.has(id) || legacy ? reserved : additions;
      const group = groups.get(plan.habitId) ?? [];
      group.push(id);
      groups.set(plan.habitId, group);
    }
  }
  const existing = [...reserved.values()].sort((a, b) => b.length - a.length);
  const allocated = new Set<string>();
  for (const group of [...existing, ...additions.values()]) {
    if (allocated.size + group.length > limit) continue;
    for (const id of group) allocated.add(id);
  }
  return plans.flatMap(plan => {
    if (!plan.replaces || !plan.occurrenceDate) return allocated.has(plan.id) ? [plan] : [];
    const replaces = plan.replaces.filter(id => allocated.has(id));
    if (!replaces.length) return [];
    if (replaces.length === plan.replaces.length) return [plan];
    // An expansion did not fit. Resume on the next admitted weekday only.
    const day = parseDate(plan.occurrenceDate).getDay();
    const offset = Math.min(...replaces.map(id => (Number(id.split(":")[2]) - 1 - day + 7) % 7));
    const occurrenceDate = addDays(plan.occurrenceDate, offset);
    return [{ ...plan, replaces, occurrenceDate, signature: JSON.stringify([plan.signature, occurrenceDate]) }];
  });
}

export async function reconcileReminders(
  driver: ReminderDriver,
  desired: ReminderPlan[],
  enabled: boolean,
  limit = 60,
): Promise<void> {
  const existing = (await driver.list()).filter((item) =>
    item.id.startsWith("still:"),
  );
  const plans = enabled ? desired : [];
  const overflow = slotCount(plans) > limit;
  const scheduled = new Map(existing.map(item => [item.id, item.signature]));
  const store = driver.reservations;
  const saved = enabled && store ? await store.loadReminderReservations() : [];
  const wanted = overflow ? fitReminders(plans, scheduled, saved, limit) : plans;
  const byId = new Map(wanted.map((item) => [item.id, item]));
  const deferred = wanted.flatMap(plan => plan.replaces ?? []).sort();
  // Save before swapping OS requests. Retain the old slots through a failed
  // restoration, including when iOS already delivered the dated notification.
  const restoring = saved.filter(id => byId.has(id));
  const pending = [...deferred, ...restoring].sort();
  if (enabled && store && JSON.stringify(saved) !== JSON.stringify(pending))
    await store.saveReminderReservations(pending);
  const blockedReplacements = new Set<string>();
  let failed = false;
  for (const item of existing) {
    if (item.signature === byId.get(item.id)?.signature) continue;
    try {
      await driver.cancel(item.id);
      scheduled.delete(item.id);
    } catch {
      // An obsolete request can overlap its replacement under a different ID
      // (for example :resume and :daily). Same-ID edits only block their own slot.
      if (!byId.has(item.id)) blockedReplacements.add(item.id.split(":")[1]!);
      failed = true;
    }
  }
  for (const plan of wanted) {
    if (scheduled.has(plan.id) || blockedReplacements.has(plan.habitId)) continue;
    try {
      await driver.schedule(plan);
    } catch {
      // Some drivers can enqueue a request before reporting failure.
      failed = true;
      try {
        await driver.cancel(plan.id);
      } catch {
        // The scheduling failure already requires a retry.
      }
    }
  }
  if (store && (!enabled || (!failed && restoring.length)))
    await store.saveReminderReservations(deferred);
  if (failed)
    throw new Error(enabled
      ? "Some reminders are unavailable. Retry in Settings."
      : "Some reminders could not be canceled. Retry in Settings.");
  if (overflow)
    throw new Error(
      `Only ${limit} reminder slots are available. Some reminders could not be set. Choose fewer days or turn off a reminder.`,
    );
}
