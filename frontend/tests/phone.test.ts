// Run: node --test --experimental-strip-types tests/phone.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPhone, displayPhone, normalizePhone } from "../src/lib/phone.ts";

test("only formatting is tidied; digits are never added, removed or changed", () => {
  assert.equal(normalizePhone("+63 917 123 4567"), "09171234567");
  assert.equal(normalizePhone("(0917) 123-4567"), "09171234567");
  assert.equal(normalizePhone("+63 84 655 1234"), "0846551234");
  // A missing first 0 is not added for the user.
  assert.equal(normalizePhone("917 123 4567"), "9171234567");
  // Letters stay so the user sees what to fix.
  assert.equal(normalizePhone("0917abc4567"), "0917abc4567");
});

test("mobile numbers: valid, typing, and errors shown while typing or pasting", () => {
  assert.equal(checkPhone("0917 123 4567", "mobile", false).state, "valid");
  assert.equal(checkPhone("+639171234567", "mobile", false).number, "09171234567");
  assert.equal(checkPhone("0917 12", "mobile", false).state, "partial");
  assert.equal(checkPhone("0917 12", "mobile", true).state, "invalid");
  assert.match(checkPhone("0917r", "mobile", false).message, /Remove: r/);
  assert.match(checkPhone("917 123 4567", "mobile", false).message, /first 0 cannot be left out/);
  assert.match(checkPhone("0817", "mobile", false).message, /starts with 09/);
  assert.match(checkPhone("091712345678", "mobile", false).message, /Too many digits/);
  assert.equal(checkPhone("", "mobile", true).state, "empty");
});

test("company numbers also accept landlines with an area code", () => {
  assert.equal(checkPhone("(084) 655-1234", "any", false).state, "valid");
  assert.equal(checkPhone("02 8123 4567", "any", false).state, "valid");
  assert.equal(checkPhone("0846551234", "mobile", false).state, "invalid");
  assert.equal(checkPhone("655 1234", "any", true).state, "invalid");
  assert.equal(displayPhone("0846551234"), "084 655 1234");
  assert.equal(displayPhone("09171234567"), "0917 123 4567");
});
