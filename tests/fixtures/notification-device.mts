// Minimal notification store for running the Expo adapter without a native runtime.
import { sqliteAdapter } from "../sqlite-adapter.js";
export async function openDatabaseAsync() {
  return sqliteAdapter().db;
}
export const Platform = { OS: "ios" };
export const requireOptionalNativeModule = () => null;
export const IosAuthorizationStatus = { PROVISIONAL: 3 };
export const SchedulableTriggerInputTypes = { DAILY: "daily", WEEKLY: "weekly", DATE: "date" };
export const pending = new Set<string>();
export const delivered = new Set<string>();
export const failures = new Set<string>();

export function setNotificationHandler() {}
export async function setNotificationCategoryAsync() {}
export async function getPermissionsAsync() {
  if (failures.has("permission")) throw new Error("Permission check failed");
  return { granted: true };
}
function request(identifier: string) {
  return { identifier, content: { data: { habitId: "h", occurrenceDate: "2026-10-30" } } };
}
export async function getAllScheduledNotificationsAsync() {
  return [...pending].map(request);
}
export async function scheduleNotificationAsync({ identifier }: { identifier: string }) {
  pending.add(identifier);
  return identifier;
}
export async function getPresentedNotificationsAsync() {
  return [...delivered].map(id => ({ request: request(id) }));
}
export async function cancelScheduledNotificationAsync(id: string) {
  if (failures.has(id)) throw new Error("Cancellation failed");
  pending.delete(id);
}
export async function dismissNotificationAsync(id: string) {
  if (failures.has(id)) throw new Error("Dismissal failed");
  delivered.delete(id);
}
