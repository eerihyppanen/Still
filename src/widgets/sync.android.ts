import type { Snapshot } from "../domain/models";
import { buildWidgetWeeks } from "./snapshot";
import TodayWidget from "./TodayWidget.android";

export function publishWidget(snapshot: Snapshot, today: string): void {
  TodayWidget.updateSnapshot({ weeks: buildWidgetWeeks(snapshot, today) });
}
