import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { TEST_REMINDER_ID } from "../src/notifications/test-reminder";
import type { Habit } from "../src/domain/models";

// Only replace the platform boundary. Exercise the real sync queue and driver.
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (["expo", "react-native", "expo-notifications", "expo-sqlite", "./fixtures/notification-device.mjs"].includes(specifier)) {
      return { shortCircuit: true, url: new URL("./fixtures/notification-device.mts", import.meta.url).href };
    }
    return next(specifier, context);
  },
});
test.after(() => hooks.deregister());

const today = "2026-10-30";
const snooze = "still-snooze:h:2026-10-30";
const regular = "still:h:daily";
let device: typeof import("./fixtures/notification-device.mjs");
test.beforeEach(async () => {
  device = await import("./fixtures/notification-device.mjs");
  const { failures, pending, delivered } = device;
  failures.clear();
  delivered.clear();
  pending.clear();
  for (const id of [regular, TEST_REMINDER_ID, snooze, "other"]) pending.add(id);
});

test("turning off reminders cancels future alerts even when a delivered alert cannot be dismissed", async () => {
  const { failures, pending, delivered } = device;
  const { syncReminders } = await import("../src/notifications/expo-reminders");
  const old = "still:h:resume";
  delivered.add(old);
  delivered.add(regular);
  delivered.add(snooze);
  failures.add(old);
  const result = await syncReminders([], false, today, [{ habitId: "h", date: today }]);
  assert.deepEqual([...pending], ["other"]);
  assert.deepEqual([...delivered], [old]);
  assert.equal(result.state, "error");
  failures.clear();
  assert.equal((await syncReminders([], false, today, [{ habitId: "h", date: today }])).state, "off");
  assert.equal(delivered.size, 0);
});

test("one failed test cancellation leaves only that test pending until retry", async () => {
  const { failures, pending } = device;
  const { syncReminders } = await import("../src/notifications/expo-reminders");
  failures.add(TEST_REMINDER_ID);
  assert.equal((await syncReminders([], false, today)).state, "error");
  assert.deepEqual([...pending], [TEST_REMINDER_ID, "other"]);
  failures.clear();
  assert.equal((await syncReminders([], false, today)).state, "off");
  assert.deepEqual([...pending], ["other"]);
});

test("a failed snooze cancellation leaves other snoozes and reminders free to cancel", async () => {
  const { failures, pending } = device;
  const { syncReminders } = await import("../src/notifications/expo-reminders");
  pending.add("still-snooze:other:2026-10-30");
  failures.add(snooze);
  assert.equal((await syncReminders([], false, today)).state, "error");
  assert.deepEqual([...pending], [snooze, "other"]);
});

test("a tray error cannot block removing stale schedules while reminders stay on", async () => {
  const { failures, pending, delivered } = device;
  const { syncReminders } = await import("../src/notifications/expo-reminders");
  delivered.add("still:h:resume");
  failures.add("still:h:resume");
  const result = await syncReminders([], true, today, [{ habitId: "h", date: today }]);
  assert.equal(result.state, "error");
  assert.deepEqual([...pending], [TEST_REMINDER_ID, "other"]);
});

test("turning reminders off works even when permission lookup is unavailable", async () => {
  const { failures, pending } = device;
  const { syncReminders } = await import("../src/notifications/expo-reminders");
  failures.add("permission");
  assert.equal((await syncReminders([], false, today)).state, "off");
  assert.deepEqual([...pending], ["other"]);
});

test("iOS sync restores a full recurring schedule after the one-shot leaves the device queue", async () => {
  const { syncReminders } = await import("../src/notifications/expo-reminders");
  const { pending } = device;
  pending.clear();
  const habits = Array.from({ length: 12 }, (_, i): Habit => ({
    id: String(i), name: "Read", emoji: "📖", color: "#6B56BB", description: "",
    archived: false, createdDate: today, reminderTime: "09:30",
    schedules: [{ effectiveDate: today, weekdays: [1, 2, 3, 4, 5] }],
    periods: [{ startDate: today, endDate: null }],
  }));
  assert.equal((await syncReminders(habits, true, today)).state, "ready");
  assert.equal(pending.size, 60);
  const original = new Set(pending);
  const paused: Habit = {
    ...habits[0]!, periods: [{ startDate: "2026-11-02", endDate: null }],
  };
  const extra: Habit = {
    ...habits[0]!, id: "extra", schedules: [{ effectiveDate: today, weekdays: [0, 1, 2, 3, 4, 5, 6] }],
  };
  const all = [extra, paused, ...habits.slice(1)];
  assert.equal((await syncReminders(all, true, today)).state, "error");
  assert.ok(pending.delete("still:0:resume"));
  assert.equal(pending.size, 55);
  assert.equal((await syncReminders(all, true, "2026-11-02")).state, "error");
  assert.deepEqual(pending, original);
});
