// Run: node --test --experimental-strip-types tests/openingText.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { campusName, openingText } from "../src/lib/openingText.ts";

const host_name = "Davao del Norte Police Provincial Office";

test("an imported opening shows its type of work, without the notes of the import", () => {
  assert.deepEqual(
    openingText({
      host_name,
      title: `Practicum at ${host_name}`,
      description:
        "Law Enforcement / Investigation (DOJ). Law Enforcement / Investigation (DOJ). Rotation code NBI. Location: Map pin.",
      tasks: `Practicum work at ${host_name} (Law Enforcement (PNP)).`,
    }),
    { type: "Law Enforcement / Investigation (DOJ)", about: "", tasks: "" },
  );
});

test("what a coordinator wrote is shown as it is", () => {
  assert.deepEqual(
    openingText({
      host_name,
      title: "Accounting Internship",
      description: "Help with the books. Daily.",
      tasks: "Encode receipts",
    }),
    {
      type: "Accounting Internship",
      about: "Help with the books. Daily.",
      tasks: "Encode receipts",
    },
  );
  assert.equal(openingText({ host_name, title: `Practicum at ${host_name}` }).type, "Practicum");
});

test("the campus is named without its practicum", () => {
  assert.equal(
    campusName("UM Tagum College - In-Campus Criminology Practicum"),
    "UM Tagum College",
  );
});
