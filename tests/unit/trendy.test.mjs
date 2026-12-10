import test from "node:test";
import assert from "node:assert/strict";
import { sredniaZDanych, wartoscFloty, wartoscOkresu } from "../../src/utils/trendy.js";

test("średnia pomija brak danych (null i 0)", () => {
  assert.equal(sredniaZDanych([28, null, 0, 30]), 29);
  assert.equal(sredniaZDanych([null, 0, undefined]), null);
  assert.equal(sredniaZDanych([]), null);
});

test("flota: spalanie to średnia aut z danymi, nie suma (W34)", () => {
  // 3 auta jeżdżą, 2 nowe bez kilometrów — średnia ma być z trzech.
  assert.equal(wartoscFloty([27, 28, 29, 0, null], true), 28);
  assert.equal(wartoscFloty([27, 28, 29, 0, null], false), 84, "frachty/koszty/km nadal się sumują");
  assert.equal(wartoscFloty([null, 0], true), 0);
});

test("okres: YTD i kwartał wskaźnika średniego to średnia z miesięcy z danymi", () => {
  const sp = [28, 30, 0, 26, null, 0, 0, 0, 0, 0, 0, 0];
  assert.equal(wartoscOkresu(sp, 0, 4, true), 28);
  assert.equal(wartoscOkresu(sp, 0, 3, true), 29, "Q1: marzec bez danych nie zaniża");
  assert.equal(wartoscOkresu(sp, 6, 9, true), 0, "kwartał bez danych");
  assert.equal(wartoscOkresu([100, 200, 300, 400], 0, 3, false), 600);
  assert.equal(wartoscOkresu([100, 200], 3, 1, false), 0, "pusty zakres");
});
