import test from "node:test";
import assert from "node:assert/strict";
import { najdalszyRok, lataZDanych, lataPrzyszle } from "../../src/utils/lata.js";

const grudzien = new Date(2026, 11, 31);

test("fracht na styczeń 2027 dodaje rok 2027 do wyboru", () => {
  const daty = ["2026-12-29", "2027-01-04", "", null, "śmieć"];
  assert.equal(najdalszyRok(daty), 2027);
  assert.deepEqual(lataZDanych(daty, grudzien), [2027, 2026, 2025, 2024]);
  assert.deepEqual(lataPrzyszle(daty, grudzien), [2027]);
});

test("bez danych w przyszłym roku lista kończy się na bieżącym", () => {
  assert.deepEqual(lataZDanych(["2026-05-01"], grudzien), [2026, 2025, 2024]);
  assert.deepEqual(lataPrzyszle(["2026-05-01"], grudzien), []);
  assert.deepEqual(lataZDanych([], grudzien), [2026, 2025, 2024]);
});

test("po zmianie roku 2027 jest bieżący, nie przyszły", () => {
  const styczen = new Date(2027, 0, 2);
  assert.deepEqual(lataPrzyszle(["2027-01-04"], styczen), []);
  assert.deepEqual(lataZDanych(["2027-01-04"], styczen), [2027, 2026, 2025, 2024]);
});
