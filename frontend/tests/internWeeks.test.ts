// Run: node --test --experimental-strip-types tests/internWeeks.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { internWeeks, journalParts, mondayOf, weekEnd } from "../src/lib/internWeeks.ts";

test("weeks start on Monday in Manila and count from the start of the internship", () => {
  assert.equal(mondayOf("2026-11-15T23:30:00Z"), "2026-11-16");
  assert.equal(mondayOf("2026-11-15"), "2026-11-09");
  assert.equal(weekEnd("2026-11-09"), "2026-11-15");
  const [last, first] = internWeeks(
    [
      { time_in: "2026-08-18T00:00:00Z", status: "verified" },
      { time_in: "2026-11-16T00:00:00Z", status: "verified" },
    ],
    [],
    "2026-08-18",
  );
  assert.deepEqual([first?.number, last?.number, last?.state], [1, 14, "done"]);
});

test("a week needs the coordinator for a sent journal or a disputed day only", () => {
  const state = (log: string, journal: string) =>
    internWeeks(
      [{ time_in: "2026-08-18T00:00:00Z", status: log }],
      [{ week_starts_on: "2026-08-17", status: journal }],
      null,
    )[0]?.state;
  assert.equal(state("verified", "submitted"), "turn");
  assert.equal(state("disputed", "approved"), "turn");
  assert.equal(state("pending", "approved"), "open");
  assert.equal(state("verified", "rejected"), "open");
  assert.equal(state("verified", "approved"), "done");
});

test("a two-week report is shown in both weeks", () => {
  const weeks = internWeeks(
    [{ time_in: "2026-08-25T00:00:00Z", status: "verified" }],
    [{ week_starts_on: "2026-08-17", status: "approved" }],
    "2026-08-17",
    2,
  );
  assert.equal(weeks.length, 2);
  assert.ok(weeks.every((week) => week.journal));
});

test("a journal is parted without losing text", () => {
  assert.deepEqual(
    journalParts("Week 9 (2025-10-13 to 2025-10-17, 40 h)\n\nActivities: A; B\n\nLearnings: C; d."),
    [
      { title: "What the student did", items: ["A", "B"] },
      { title: "What the student learned", items: ["C; d."] },
    ],
  );
  assert.deepEqual(journalParts("Mon, Oct 26: Tour; filing. (8:00 AM)\nTue, Oct 27: X")[0]?.items, [
    "Mon, Oct 26: Tour; filing. (8:00 AM)",
    "Tue, Oct 27: X",
  ]);
  assert.deepEqual(journalParts("Just text"), [
    { title: "What the student did", items: ["Just text"] },
  ]);
});
