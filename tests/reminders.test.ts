import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildReminderPlan,
  reconcileReminders,
  type ReminderDriver,
  type ReminderPlan,
  type ScheduledReminder,
} from "../src/notifications/reminders";
import type { Completion, Habit } from "../src/domain/models";
import { HabitRepository } from "../src/data/repository";
import { sqliteAdapter } from "./sqlite-adapter";
const habit: Habit = {
  id: "h",
  name: "Read",
  emoji: "📖",
  color: "#6B56BB",
  description: "",
  createdDate: "2026-10-26",
  archived: false,
  reminderTime: "09:30",
  schedules: [{ effectiveDate: "2026-10-26", weekdays: [1, 3] }],
  periods: [{ startDate: "2026-10-26", endDate: null }],
};
test("a long clock rollback cannot drop Android's recurring reminder after a pause", () => {
  const paused: Habit = { ...habit,
    schedules: [{ effectiveDate: habit.createdDate, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
    periods: [
      { startDate: habit.createdDate, endDate: "2027-01-01" },
      { startDate: "2027-01-03", endDate: null },
    ],
  };
  const plans = buildReminderPlan([paused], habit.createdDate, "UTC", [], true, new Date(2026, 9, 26, 8));
  assert.ok(plans.some(plan => plan.occurrenceDate === "2026-12-31"));
  assert.ok(plans.some(plan => plan.startsOn === "2027-01-03"));
});
test("moving back before a pause preserves eligible reminders on either side of the gap", () => {
  const paused: Habit = { ...habit, periods: [
    { startDate: habit.createdDate, endDate: "2026-10-29" },
    { startDate: "2026-11-04", endDate: null },
  ] };
  for (const native of [true, false]) {
    const plans = buildReminderPlan([paused], "2026-10-26", "UTC", [], native, new Date(2026, 9, 26, 8));
    assert.deepEqual(plans.filter(p => p.occurrenceDate && p.occurrenceDate < "2026-11-04")
      .map(p => p.occurrenceDate), ["2026-10-26", "2026-10-28"]);
    assert.ok(plans.some(p => (p.startsOn ?? p.occurrenceDate) === "2026-11-04"));
    const later = buildReminderPlan([paused], "2026-10-26", "UTC", [], native, new Date(2026, 9, 26, 10));
    assert.ok(!later.some(p => p.occurrenceDate === "2026-10-26"));
  }
});
function driver() {
  const scheduled = new Map<string, ScheduledReminder>();
  let reservations: string[] = [];
  let fail = false;
  const os: ReminderDriver = {
    reservations: {
      async loadReminderReservations() { return reservations; },
      async saveReminderReservations(ids) { reservations = [...ids]; },
    },
    async list() {
      return [...scheduled.values()];
    },
    async cancel(id) {
      scheduled.delete(id);
    },
    async schedule(plan: ReminderPlan) {
      if (fail) throw new Error("OS scheduling unavailable");
      scheduled.set(plan.id, { id: plan.id, signature: plan.signature });
    },
  };
  return {
    scheduled,
    os,
    fail: () => {
      fail = true;
    },
  };
}
test("an early check-in skips today's alert, and undo restores it before it fires", async () => {
  const today = "2026-10-26";
  const early = new Date(2026, 9, 26, 8);
  const daily: Habit = {
    ...habit,
    schedules: [{ effectiveDate: today, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
  };
  const goal: Habit = {
    ...habit, id: "gym",
    schedules: [{ effectiveDate: today, weekdays: [], weeklyTarget: 3 }],
  };
  const plan = (records: Completion[]) =>
    buildReminderPlan([daily, goal], today, "Europe/Helsinki", records, true, early);
  const { os, scheduled } = driver();
  await reconcileReminders(os, plan([]), true);
  const original = [...scheduled.values()];
  const checked = plan([{ habitId: "h", date: today }, { habitId: "gym", date: today }]);
  assert.deepEqual(checked.map(p => [p.id, p.startsOn]), [
    ["still:h:daily", "2026-10-27"],
    ["still:gym:daily", "2026-10-27"],
  ]);
  await reconcileReminders(os, checked, true);
  assert.notDeepEqual([...scheduled.values()], original);
  await reconcileReminders(os, plan([]), true);
  assert.deepEqual([...scheduled.values()], original);
});

test("weekday check-ins keep the next scheduled day and respect a later pause", () => {
  const today = "2026-10-26";
  const records = [{ habitId: habit.id, date: today }];
  const early = new Date(2026, 9, 26, 8);
  const plans = buildReminderPlan([habit], today, "UTC", records, true, early);
  assert.equal(plans.find(p => p.weekday === 2)?.startsOn, "2026-10-27");
  assert.ok(plans.some(p => p.weekday === 4));
  const fallback = buildReminderPlan([habit], today, "UTC", records, false, early);
  assert.equal(fallback[0]?.occurrenceDate, "2026-10-28");
  const paused: Habit = { ...habit, periods: [
    { startDate: today, endDate: "2026-10-29" },
    { startDate: "2026-11-04", endDate: null },
  ] };
  for (const native of [true, false]) {
    const plan = buildReminderPlan([paused], today, "UTC", records, native, early);
    assert.deepEqual(plan.filter(p => p.id.includes("before-pause")).map(p => p.occurrenceDate),
      ["2026-10-28"]);
    assert.ok(plan.some(p => (p.startsOn ?? p.occurrenceDate) === "2026-11-04"));
  }
});

test("a completed day cannot shorten a pause", () => {
  const today = "2026-10-26";
  const records = [{ habitId: habit.id, date: today }];
  const paused: Habit = { ...habit, periods: [
    { startDate: today, endDate: today },
    { startDate: "2026-11-11", endDate: null },
  ] };
  const plan = buildReminderPlan([paused], today, "UTC", records, true, new Date(2026, 9, 26, 8));
  assert.equal(plan[0]?.startsOn, "2026-11-11");
});
test("pausing cancels recurring reminders and schedules the first weekday back", async () => {
  const { os, scheduled } = driver();
  const today = "2026-10-27";
  await reconcileReminders(os, buildReminderPlan([habit], today, "UTC"), true);
  const paused = { ...habit, periods: [
    { startDate: habit.createdDate, endDate: today },
    { startDate: "2026-10-30", endDate: null },
  ] };
  const plan = buildReminderPlan([paused], today, "UTC");
  assert.equal(plan.length, 1);
  assert.equal(plan[0]?.occurrenceDate, "2026-11-02");
  await reconcileReminders(os, plan, true);
  assert.deepEqual([...scheduled.keys()], ["still:h:resume"]);
  await reconcileReminders(os, buildReminderPlan([paused], "2026-11-02", "UTC"), true);
  assert.deepEqual([...scheduled.keys()], ["still:h:2", "still:h:4"]);
});
test("reaching a weekly goal swaps daily reminders for one next Monday, and undo restores them", async () => {
  const { os, scheduled } = driver();
  const weekly: Habit = {
    ...habit,
    schedules: [{ effectiveDate: habit.createdDate, weekdays: [], weeklyTarget: 2 }],
  };
  const today = "2026-10-28";
  const first: Completion = { habitId: habit.id, date: "2026-10-26" };
  const met = [first, { habitId: habit.id, date: today }];
  const makePlan = (date: string, records: Completion[]) =>
    buildReminderPlan([weekly], date, "UTC", records);
  await reconcileReminders(os, makePlan(today, [first]), true);
  assert.deepEqual([...scheduled.keys()], ["still:h:daily"]);

  const quiet = makePlan(today, met);
  assert.deepEqual(quiet.map((plan) => plan.occurrenceDate), ["2026-11-02"]);
  await reconcileReminders(os, quiet, true);
  assert.deepEqual([...scheduled.keys()], ["still:h:resume"]);

  await reconcileReminders(os, makePlan(today, [first]), true);
  assert.deepEqual([...scheduled.keys()], ["still:h:daily"]);
  assert.deepEqual(makePlan("2026-11-02", met).map((plan) => plan.id), ["still:h:daily"]);
});

test("a weekly goal met before a timed pause stays quiet after resuming in the same week", () => {
  const paused: Habit = {
    ...habit,
    schedules: [{ effectiveDate: habit.createdDate, weekdays: [], weeklyTarget: 2 }],
    periods: [
      { startDate: habit.createdDate, endDate: "2026-10-28" },
      { startDate: "2026-10-30", endDate: null },
    ],
  };
  const records = ["2026-10-26", "2026-10-27"].map((date) => ({ habitId: habit.id, date }));
  assert.equal(buildReminderPlan([paused], "2026-10-28", "UTC", records)[0]?.occurrenceDate, "2026-11-02");
});

test("Android defers each recurring weekday until a pause ends", async () => {
  const paused: Habit = {
    ...habit,
    periods: [
      { startDate: habit.createdDate, endDate: "2026-10-27" },
      { startDate: "2026-11-03", endDate: null },
    ],
  };
  const { os, scheduled } = driver();
  const old = buildReminderPlan([paused], "2026-10-27", "UTC");
  await reconcileReminders(os, old, true);
  const plans = buildReminderPlan([paused], "2026-10-27", "UTC", [], true);
  assert.deepEqual(plans.map(({ id, startsOn, weekday, occurrenceDate }) =>
    [id, startsOn, weekday, occurrenceDate]), [
    ["still:h:2", "2026-11-03", 2, undefined],
    ["still:h:4", "2026-11-03", 4, undefined],
  ]);
  await reconcileReminders(os, plans, true);
  assert.deepEqual([...scheduled.keys()], ["still:h:2", "still:h:4"]);
});

test("Android quiets a met weekly goal but keeps its daily recurrence from Monday", () => {
  const weekly: Habit = {
    ...habit,
    schedules: [{ effectiveDate: habit.createdDate, weekdays: [], weeklyTarget: 1 }],
  };
  const today = "2026-10-28";
  const records = [{ habitId: habit.id, date: today }];
  const [deferred] = buildReminderPlan([weekly], today, "UTC", records, true);
  assert.equal(deferred?.id, "still:h:daily");
  assert.equal(deferred?.weekday, null);
  assert.equal(deferred?.startsOn, "2026-11-02");
  assert.equal(deferred?.occurrenceDate, undefined);
  const [undone] = buildReminderPlan([weekly], today, "UTC", [], true);
  assert.equal(undone?.startsOn, undefined);
  assert.notEqual(undone?.signature, deferred?.signature);
});
test("weekday plans map Sunday to 1, preserve local time, and daily habits use one slot", () => {
  const plans = buildReminderPlan(
    [
      {
        ...habit,
        schedules: [{ effectiveDate: "2026-10-26", weekdays: [0, 1] }],
      },
    ],
    "2026-10-27",
    "Europe/Helsinki",
  );
  assert.deepEqual(
    plans.map((p) => [p.weekday, p.hour, p.minute]),
    [
      [1, 9, 30],
      [2, 9, 30],
    ],
  );
  assert.equal(
    buildReminderPlan(
      [
        {
          ...habit,
          schedules: [
            { effectiveDate: "2026-10-26", weekdays: [0, 1, 2, 3, 4, 5, 6] },
          ],
        },
      ],
      "2026-10-27",
      "Europe/Helsinki",
    ).length,
    1,
  );
  assert.equal(
    buildReminderPlan(
      [{ ...habit, archived: true }],
      "2026-10-27",
      "Europe/Helsinki",
    ).length,
    0,
  );
});
test("edits, archive, deletion and disabling replace or cancel only Still reminders", async () => {
  const d = driver();
  d.scheduled.set("other-app", { id: "other-app", signature: "" });
  const plan = buildReminderPlan([habit], "2026-10-27", "Europe/Helsinki");
  await reconcileReminders(d.os, plan, true);
  assert.equal(d.scheduled.size, 3);
  await reconcileReminders(d.os, plan, true);
  assert.equal(d.scheduled.size, 3);
  const edited = buildReminderPlan(
    [{ ...habit, reminderTime: "10:00", name: "Read slowly" }],
    "2026-10-27",
    "Europe/Helsinki",
  );
  await reconcileReminders(d.os, edited, true);
  assert.equal(d.scheduled.get(edited[0]!.id)?.signature, edited[0]?.signature);
  await reconcileReminders(d.os, [], true);
  assert.deepEqual([...d.scheduled.keys()], ["other-app"]);
  await reconcileReminders(d.os, plan, true);
  await reconcileReminders(d.os, plan, false);
  assert.deepEqual([...d.scheduled.keys()], ["other-app"]);
});
test("partial scheduling failures clean up and allow a later retry", async () => {
  const d = driver();
  const plan = buildReminderPlan([habit], "2026-10-27", "Europe/Helsinki");
  await reconcileReminders(d.os, plan, true);
  d.fail();
  await assert.rejects(
    reconcileReminders(
      d.os,
      buildReminderPlan(
        [{ ...habit, reminderTime: "10:00" }],
        "2026-10-27",
        "Europe/Helsinki",
      ),
      true,
    ),
  );
  assert.equal(d.scheduled.size, 0);
});
test("overflow protects existing alerts, even if a new habit is ordered first", async () => {
  const d = driver();
  const routines = Array.from({ length: 12 }, (_, i): Habit => ({
    ...habit, id: String(i),
    schedules: [{ effectiveDate: habit.createdDate, weekdays: [1, 2, 3, 4, 5] }],
  }));
  const daily: Habit = {
    ...habit, schedules: [{ effectiveDate: habit.createdDate, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
  };
  const plans = (habits: Habit[]) => buildReminderPlan(habits, "2026-10-27", "UTC");
  await reconcileReminders(d.os, plans(routines), true);
  const original = new Map(d.scheduled);
  assert.equal(original.size, 60);
  const overflow = plans([daily, ...routines]);
  await assert.rejects(reconcileReminders(d.os, overflow, true), /60/);
  assert.deepEqual(d.scheduled, original);
  await reconcileReminders(d.os, overflow, true, Infinity);
  assert.equal(d.scheduled.size, 61);
  await reconcileReminders(d.os, overflow, false);
  assert.equal(d.scheduled.size, 0);
});
test("iOS keeps all five weekdays through a full-capacity check-in, Undo and retry", async () => {
  const { os, scheduled } = driver();
  const today = "2026-10-26";
  const early = new Date(2026, 9, 26, 8);
  const routines = Array.from({ length: 12 }, (_, i): Habit => ({
    ...habit, id: String(i),
    schedules: [{ effectiveDate: today, weekdays: [1, 2, 3, 4, 5] }],
  }));
  const daily: Habit = {
    ...habit, id: "extra", schedules: [{ effectiveDate: today, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
  };
  const plans = (habits: Habit[], completions: Completion[] = []) =>
    buildReminderPlan(habits, today, "UTC", completions, false, early);
  await reconcileReminders(os, plans(routines), true);
  const original = new Map(scheduled);
  assert.equal(original.size, 60);
  const all = [daily, ...routines];
  const checked = plans(all, [{ habitId: "11", date: today }]);
  // The extra daily habit must never take a slot needed to restore the five weekdays.
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(reconcileReminders(os, checked, true), /60/);
    assert.ok(scheduled.has("still:11:resume"));
    assert.equal(scheduled.size, 56);
    assert.ok(!scheduled.has("still:extra:daily"));
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(reconcileReminders(os, plans(all), true), /60/);
    assert.deepEqual(scheduled, original);
  }
});
const monday = "2026-10-26";
const earlyMonday = new Date(2026, 9, 26, 8);
const routine = (id: string, weekdays: Habit["schedules"][number]["weekdays"]): Habit => ({
  ...habit, id, schedules: [{ effectiveDate: monday, weekdays }],
});
const weekdayRoutine = (id: string) => routine(id, [1, 2, 3, 4, 5]);
const dailyRoutine = (id: string) => routine(id, [0, 1, 2, 3, 4, 5, 6]);
const mondayPlan = (habits: Habit[], checked?: string) =>
  buildReminderPlan(habits, monday, "UTC", checked ? [{ habitId: checked, date: monday }] : [], false, earlyMonday);

test("expanding Monday to weekdays and checking in cannot evict four daily reminders", async () => {
  const { scheduled, os } = driver();
  const others = [
    ...Array.from({ length: 11 }, (_, i) => weekdayRoutine(String(i))),
    ...Array.from({ length: 4 }, (_, i) => dailyRoutine("daily" + i)),
  ];
  await reconcileReminders(os, mondayPlan([routine("h", [1]), ...others]), true);
  const original = new Map(scheduled);
  assert.equal(original.size, 60);
  const expanded = [weekdayRoutine("h"), ...others];
  const scheduledPlans = new Map<string, ReminderPlan>();
  const schedule = os.schedule;
  os.schedule = async plan => {
    scheduledPlans.set(plan.id, plan);
    await schedule(plan);
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(reconcileReminders(os, mondayPlan(expanded, "h"), true), /60/);
    for (let i = 0; i < 4; i++) assert.ok(scheduled.has(`still:daily${i}:daily`));
    assert.ok(scheduled.has("still:h:resume"));
    assert.equal(scheduledPlans.get("still:h:resume")?.occurrenceDate, "2026-11-02");
  }
  await assert.rejects(reconcileReminders(os, mondayPlan(expanded), true), /60/);
  assert.deepEqual(scheduled, original);
});

test("a delivered resume keeps all five reserved weekdays after reopening SQLite", async t => {
  const dir = mkdtempSync(join(tmpdir(), "still-reminder-test-"));
  const path = join(dir, "still.db");
  let adapter = sqliteAdapter(path);
  t.after(() => {
    adapter.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const { scheduled, os } = driver();
  const first = { ...os, reservations: new HabitRepository(adapter.db) };
  await first.reservations.initialize();
  const habits = Array.from({ length: 12 }, (_, i) => weekdayRoutine(String(i)));
  await reconcileReminders(first, mondayPlan(habits), true);
  const original = new Map(scheduled);
  const all = [dailyRoutine("extra"), ...habits];
  await assert.rejects(reconcileReminders(first, mondayPlan(all, "11"), true), /60/);
  assert.ok(scheduled.delete("still:11:resume"), "iOS delivered the one-shot notification");
  assert.equal(scheduled.size, 55);
  adapter.close();
  adapter = sqliteAdapter(path);
  const restarted = { ...os, reservations: new HabitRepository(adapter.db) };
  await restarted.reservations.initialize();
  const next = buildReminderPlan(all, "2026-10-27", "UTC", [{ habitId: "11", date: monday }]);
  await assert.rejects(reconcileReminders(restarted, next, true), /60/);
  assert.deepEqual(scheduled, original);
  assert.deepEqual(await restarted.reservations.loadReminderReservations(), []);
});

test("failed resume cancellation blocks a duplicate daily alert but allows other habits and retry", async () => {
  const { scheduled, os } = driver();
  const daily = dailyRoutine("h");
  await reconcileReminders(os, mondayPlan([daily], "h"), true);
  const cancel = os.cancel;
  os.cancel = async id => {
    if (id === "still:h:resume") throw new Error("Cannot cancel");
    await cancel(id);
  };
  const undone = mondayPlan([daily, dailyRoutine("other")]);
  await assert.rejects(reconcileReminders(os, undone, true), /Retry/);
  assert.deepEqual([...scheduled.keys()].sort(), ["still:h:resume", "still:other:daily"]);
  os.cancel = cancel;
  await reconcileReminders(os, undone, true);
  assert.deepEqual([...scheduled.keys()].sort(), ["still:h:daily", "still:other:daily"]);
});

test("a failed weekday restoration keeps the missing day reserved until retry", async () => {
  const { scheduled, os } = driver();
  await reconcileReminders(os, mondayPlan([habit], "h"), true, 2);
  scheduled.delete("still:h:resume");
  const schedule = os.schedule;
  os.schedule = async plan => {
    if (plan.id === "still:h:4") throw new Error("Cannot restore Wednesday");
    await schedule(plan);
  };
  const next = mondayPlan([dailyRoutine("extra"), habit]);
  await assert.rejects(reconcileReminders(os, next, true, 2), /Retry/);
  assert.deepEqual([...scheduled.keys()], ["still:h:2"]);
  os.schedule = schedule;
  await assert.rejects(reconcileReminders(os, next, true, 2), /2 reminder slots/);
  assert.deepEqual([...scheduled.keys()].sort(), ["still:h:2", "still:h:4"]);
});

test("turning off reminders releases deferred slots for the next enabled schedule", async () => {
  const { scheduled, os } = driver();
  await reconcileReminders(os, mondayPlan([habit], "h"), true, 2);
  await reconcileReminders(os, [], false, 2);
  const next = mondayPlan([dailyRoutine("extra"), habit]);
  await assert.rejects(reconcileReminders(os, next, true, 2), /2 reminder slots/);
  assert.deepEqual([...scheduled.keys()], ["still:extra:daily"]);
});

test("failed recurring cancellation also blocks the overlapping one-shot on check-in", async () => {
  const { scheduled, os } = driver();
  const daily = dailyRoutine("h");
  await reconcileReminders(os, mondayPlan([daily]), true);
  os.cancel = async () => { throw new Error("Cannot cancel"); };
  await assert.rejects(reconcileReminders(os, mondayPlan([daily, dailyRoutine("other")], "h"), true), /Retry/);
  assert.deepEqual([...scheduled.keys()].sort(), ["still:h:daily", "still:other:daily"]);
});

test("Undo can recover an older schedule that already lent out a deferred weekday slot", async () => {
  const { os, scheduled } = driver();
  const today = "2026-10-26";
  const daily: Habit = {
    ...habit, id: "extra", schedules: [{ effectiveDate: today, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
  };
  // The old policy filled one of h's two slots with an unrelated daily alert.
  scheduled.set("still:h:resume", { id: "still:h:resume", signature: "temporary" });
  scheduled.set("still:extra:daily", { id: "still:extra:daily", signature: "daily" });
  const plans = buildReminderPlan([daily, habit], today, "UTC");
  await assert.rejects(reconcileReminders(os, plans, true, 2), /2 reminder slots/);
  assert.deepEqual([...scheduled.keys()].sort(), ["still:h:2", "still:h:4"]);
});
test("the last free slot goes to a whole habit and retry fills freed slots", async () => {
  const d = driver();
  const plans = (habits: Habit[]) => buildReminderPlan(habits, "2026-10-27", "UTC");
  const daily: Habit = {
    ...habit, id: "daily", schedules: [{ effectiveDate: habit.createdDate, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
  };
  const extra = { ...habit, id: "extra" };
  await reconcileReminders(d.os, plans([habit]), true, 3);
  await assert.rejects(reconcileReminders(d.os, plans([extra, daily, habit]), true, 3), /3 reminder slots/);
  assert.deepEqual([...d.scheduled.keys()].sort(), plans([habit, daily]).map(p => p.id).sort());
  await reconcileReminders(d.os, plans([extra, daily]), true, 3);
  assert.deepEqual([...d.scheduled.keys()].sort(), plans([extra, daily]).map(p => p.id).sort());
});
test("one failed cancellation during a time zone change does not strand other alerts", async () => {
  const { os, scheduled } = driver();
  const routines = [habit, { ...habit, id: "another" }];
  const original = buildReminderPlan(routines, "2026-10-27", "Europe/Helsinki");
  const updated = buildReminderPlan(routines, "2026-10-27", "America/New_York");
  await reconcileReminders(os, original, true);
  const cancel = os.cancel;
  os.cancel = async id => {
    if (id === "still:h:4") throw new Error("Cannot cancel");
    await cancel(id);
  };
  await assert.rejects(reconcileReminders(os, updated, true));
  assert.equal(scheduled.size, 4);
  for (const plan of updated) {
    const expected = plan.id === "still:h:4" ? original[1]! : plan;
    assert.equal(scheduled.get(plan.id)?.signature, expected.signature);
  }
  os.cancel = cancel;
  await reconcileReminders(os, updated, true);
  assert.equal(scheduled.get("still:h:4")?.signature, updated[1]!.signature);
});
test("failure to clean up a rejected request does not block later schedules", async () => {
  const { os, scheduled } = driver();
  const plans = buildReminderPlan([habit], "2026-10-27", "UTC");
  const schedule = os.schedule;
  os.schedule = async plan => {
    if (plan.id === "still:h:2") throw new Error("Cannot schedule");
    await schedule(plan);
  };
  os.cancel = async () => { throw new Error("Cannot cancel"); };
  await assert.rejects(reconcileReminders(os, plans, true));
  assert.deepEqual([...scheduled.keys()], ["still:h:4"]);
});
test("a failed new reminder cannot wipe unrelated working reminders", async () => {
  const d = driver();
  const plan = buildReminderPlan([habit], "2026-10-27", "UTC");
  await reconcileReminders(d.os, plan, true);
  d.fail();
  await assert.rejects(reconcileReminders(d.os, [
    ...plan, { ...plan[0]!, id: "still:new:daily", habitId: "new" },
  ], true), /unavailable/);
  assert.equal(d.scheduled.size, 2);
});
test("a partially scheduled failure removes only that request and still tries later ones", async () => {
  const d = driver();
  const plans = buildReminderPlan([habit], "2026-10-27", "UTC");
  const schedule = d.os.schedule;
  d.os.schedule = async plan => {
    await schedule(plan);
    if (plan.id === plans[0]!.id) throw new Error("Rejected by device");
  };
  await assert.rejects(reconcileReminders(d.os, plans, true), /Retry/);
  assert.deepEqual([...d.scheduled.keys()], [plans[1]!.id]);
});
test("time zone changes invalidate schedules and capacity overflow is explicit", async () => {
  const d = driver();
  const a = buildReminderPlan([habit], "2026-10-27", "Europe/Helsinki");
  const b = buildReminderPlan([habit], "2026-10-27", "America/New_York");
  assert.notEqual(a[0]?.signature, b[0]?.signature);
  await assert.rejects(
    reconcileReminders(
      d.os,
      Array.from({ length: 61 }, (_, i) => ({ ...a[0]!, id: `still:${i}` })),
      true,
    ),
    /60/,
  );
  assert.equal(d.scheduled.size, 0);
});
