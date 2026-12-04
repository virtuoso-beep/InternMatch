// Run: node --test --experimental-strip-types tests/schedule.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { endAfter } from "../src/lib/schedule.ts";

test("target completion counts working days only: 400 hours at 8 a day is 50 working days", () => {
  // Monday 24 Aug 2026 + 50 working days (Mon to Fri) ends on Friday 30 Oct 2026.
  assert.deepEqual(endAfter("2026-08-24", { hours: 400, perDay: 8, holidays: [] }), {
    end: "2026-10-30",
    days: 50,
  });
});

test("holidays are skipped", () => {
  // 16 hours = 2 working days; Tuesday 25 Aug is a holiday, so Monday + Wednesday.
  assert.equal(
    endAfter("2026-08-24", { hours: 16, perDay: 8, holidays: ["2026-08-25"] }).end,
    "2026-08-26",
  );
});

test("a start on a weekend begins counting on Monday", () => {
  assert.equal(endAfter("2026-08-22", { hours: 8, perDay: 8, holidays: [] }).end, "2026-08-24");
});
