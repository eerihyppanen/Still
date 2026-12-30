import { Button, Column, Text } from "@expo/ui/jetpack-compose";
import {
  background,
  cornerRadius,
  fillMaxSize,
  paddingAll,
} from "@expo/ui/jetpack-compose/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";
import type { buildWidgetWeeks } from "./snapshot";

type WidgetProps = { weeks: ReturnType<typeof buildWidgetWeeks> };

function TodayWidget(
  props: WidgetProps,
  environment: WidgetEnvironment,
) {
  "widget";
  const dark = environment.colorScheme === "dark";
  const text = dark ? "#F1EDFF" : "#26213C";
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const date = `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
  const week = props.weeks?.findLast(item => item.monday <= date);
  const current = week?.days[(now.getDay() + 6) % 7];
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][now.getDay()];
  const monthName = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][now.getMonth()];
  return (
    <Column
      modifiers={[
        fillMaxSize(),
        background(dark ? "#211D30" : "#F7F7FC"),
        cornerRadius(20),
        paddingAll(16),
      ]}
    >
      <Text style={{ fontSize: 18, fontWeight: "bold" }} color={text}>
        still · {day}, {monthName} {now.getDate()}
      </Text>
      <Text style={{ fontSize: 14 }} color={text}>
        {current?.progress ?? "Open Still to refresh"}
      </Text>
      {(current?.rows ?? []).map((row, index) => (
        <Text key={index} style={{ fontSize: 13 }} maxLines={1} color={text}>
          {row}
        </Text>
      ))}
      {current?.more ? (
        <Text style={{ fontSize: 12 }} color={text}>
          {current.more}
        </Text>
      ) : null}
      <Button
        colors={{ containerColor: "#6B56BB", contentColor: "#FFFFFF" }}
        {...{ target: "open-still" }}
      >
        <Text>Open Still</Text>
      </Button>
    </Column>
  );
}
export default createWidget<WidgetProps>("StillToday", TodayWidget, { weeks: [] });
