// Run: node --test --experimental-strip-types tests/internshipTasks.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { internshipTasks, weeksToWrite, type TaskSource } from "../src/lib/internshipTasks.ts";

const base: TaskSource = {
  flags: [],
  logs: [],
  journals: [],
  startsOn: "2026-12-07",
  endsOn: "2026-12-12",
  deadline: "2026-12-19",
  today: "2026-12-30",
  every: 1,
  canSubmit: true,
  waitDays: 5,
  rateCompany: false,
};
const flag = (code: string, description = "") => ({ code, description });

test("a late student sees the coordinator, the journal and the waiting log, in that order", () => {
  const tasks = internshipTasks({
    ...base,
    flags: [flag("cannot_finish"), flag("hours_not_certified"), flag("weekly_report_missing")],
    logs: [{ status: "pending" }, { status: "verified" }],
  });
  assert.deepEqual(
    tasks.map((task) => [task.title, task.about]),
    [
      ["Talk to your coordinator", "You passed the deadline. Ask how to finish your hours."],
      ["Write your journal", "For the week of Dec 7"],
      [
        "1 time log is not approved yet",
        "It has waited more than 5 working days. Remind your supervisor.",
      ],
    ],
  );
  assert.equal(tasks[1]!.week, "2026-12-07");
});

test("only finished weeks without a sent journal are asked for", () => {
  const source = { ...base, startsOn: "2026-12-02", endsOn: "2027-01-15" };
  assert.deepEqual(weeksToWrite(source), ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
  assert.deepEqual(
    weeksToWrite({
      ...source,
      journals: [
        { week_starts_on: "2026-11-30T00:00:00.000000Z", status: "submitted" },
        { week_starts_on: "2026-12-07", status: "rejected" },
        { week_starts_on: "2026-12-14", status: "draft" },
      ],
    }),
    ["2026-12-14", "2026-12-21"],
  );
  assert.deepEqual(weeksToWrite({ ...source, every: 2 }), ["2026-11-30", "2026-12-14"]);
});

test("nothing is asked that the student cannot do any more", () => {
  assert.deepEqual(
    internshipTasks({
      ...base,
      canSubmit: false,
      logs: [{ status: "flagged" }],
      flags: [flag("no_hours_logged")],
    }),
    [],
  );
});

test("returned work, late requirements and unknown alerts are shown", () => {
  const tasks = internshipTasks({
    ...base,
    logs: [{ status: "flagged" }, { status: "returned" }],
    journals: [{ week_starts_on: "2026-12-07", status: "rejected", review_comments: "Add dates" }],
    flags: [
      flag(
        "requirement_4",
        "Medical Certificate is overdue and has no approved latest submission.",
      ),
      flag("something_new", "Please check your record."),
    ],
  });
  assert.deepEqual(
    tasks.map((task) => task.title),
    [
      "Correct 2 time logs",
      "Correct your journal",
      "Medical Certificate is late",
      "Needs your attention",
    ],
  );
  assert.equal(tasks[1]!.about, "For the week of Dec 7: Add dates");
});

test("a program with one report every two weeks says so", () => {
  const tasks = internshipTasks({ ...base, every: 2 });
  assert.equal(tasks[0]!.about, "For the two weeks from Dec 7");
});
