import { expect, it } from "vite-plus/test";
import {
  base64Text,
  formatJson,
  localTimestamp,
  nextCronDates,
  password,
  timestampDate,
} from "./tools.logic";

it("round trips UTF-8 including a leading BOM and rejects binary input", () => {
  const text = "\uFEFF工具 🧰";
  expect(base64Text(base64Text(text, false), true)).toBe(text);
  expect(() => base64Text("/w==", true)).toThrow();
  expect(() => base64Text("?!", true)).toThrow();
});

it("formats JSON without changing large integers or duplicate keys", () => {
  expect(formatJson('{"id":9007199254740993,"id":1}')).toBe(
    '{\n  "id": 9007199254740993,\n  "id": 1\n}',
  );
  expect(() => formatJson("[".repeat(65) + "]".repeat(65))).toThrow();
  expect(() => formatJson('{\n "x": }')).toThrow();
});

it("handles negative and zero timestamps with an explicit unit", () => {
  expect(timestampDate("-1", "seconds").getTime()).toBe(-1000);
  expect(timestampDate("0", "milliseconds").getTime()).toBe(0);
  for (const input of ["", "1e2", "8640000000000001"]) {
    expect(() => timestampDate(input, "milliseconds")).toThrow();
  }
});

it("converts a local calendar time in either unit and rejects normalized or incomplete dates", () => {
  const leapDay = new Date(2024, 1, 29, 1, 2, 3).getTime();
  expect(localTimestamp("2024/2/29 1:02:03", "seconds")).toBe(leapDay / 1000);
  expect(localTimestamp("2024/02/29 01:02:03", "milliseconds")).toBe(leapDay);
  for (const input of ["2023/2/29 0:0:0", "2024/2/29 24:0:0", "2024/0/1 0:0:0", "2024/2/29", ""]) {
    expect(() => localTimestamp(input, "seconds")).toThrow();
  }
});

it("previews five future local schedule times using crontab day matching", () => {
  const now = new Date("2026-01-01T00:00:00Z");
  const runs = nextCronDates("0 9 13 * FRI", "Asia/Shanghai", now);
  expect(runs.map((date) => date.toISOString().slice(0, 13))).toEqual([
    "2026-01-02T01",
    "2026-01-09T01",
    "2026-01-13T01",
    "2026-01-16T01",
    "2026-01-23T01",
  ]);
  expect(() => nextCronDates("* * * * * *", "UTC", now)).toThrow();
  expect(() => nextCronDates("0 0 31 2 *", "UTC", now)).toThrow();
});

it("generates the requested length and includes every selected character class", () => {
  const value = password(24, ["upper", "lower", "digit", "symbol"]);
  expect(value).toHaveLength(24);
  for (const characterClass of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/]) {
    expect(value).toMatch(characterClass);
  }
  expect(password(8, ["digit"])).toMatch(/^\d{8}$/);
  for (const length of [0, NaN, 12.5, 129]) expect(() => password(length, ["digit"])).toThrow();
  expect(() => password(24, [])).toThrow();
});
