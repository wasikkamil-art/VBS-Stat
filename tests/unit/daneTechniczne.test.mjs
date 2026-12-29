// Dane techniczne ze świadectwa zgodności (COC): porównanie dwóch odczytów, zapis, tabela i skrót.
import test from "node:test";
import assert from "node:assert/strict";
import { RUBRYKI, promptCoc, wartoscPola, zestawOdczyty, polaczStrony, daneDoZapisu, polaZZapisu, tabelaDanych, skrotDanych, pokazWartosc, cocPojazdu, siatkaFragmentow, katZOdpowiedzi, daneOsiZeSwiadectw } from "../../src/utils/daneTechniczne.js";

const pole = (z, k) => z.pola.find(p => p.k === k);

test("COC: klucze rubryk są unikalne i wszystkie trafiają do polecenia dla AI", () => {
  const klucze = RUBRYKI.map(r => r.k);
  assert.equal(new Set(klucze).size, klucze.length);
  const p = promptCoc(1, 2);
  for (const k of klucze) assert.ok(p.includes(`"${k}"`), k);
  assert.ok(p.includes("stronę 1 z 2"));
});

test("COC: kreski i „-- kg” to brak wartości, a „121/-” już nie", () => {
  assert.equal(wartoscPola("--"), "");
  assert.equal(wartoscPola("-- kg"), "");
  assert.equal(wartoscPola(null), "");
  assert.equal(wartoscPola(" 121/-  "), "121/-");
  assert.equal(wartoscPola("-/120 R"), "-/120 R");
});

test("COC: zgodne odczyty mimo różnic w zapisie (spacje, przecinek, wielkość liter, jednostka)", () => {
  const z = zestawOdczyty(
    { pola: { dlugoscMax: "10572", dym: "0,5020", paliwo: "Olej napędowy", sprzegD: "min 23.5 kN" } },
    { pola: { dlugoscMax: "10 572", dym: "0.5020", paliwo: "olej napędowy", sprzegD: "min 23.5" } },
  );
  assert.equal(z.doSprawdzenia, 0);
  assert.equal(pole(z, "dlugoscMax").stan, "zgodne");
  assert.equal(pole(z, "sprzegD").wartosc, "min 23.5");
});

test("COC: rozjazd odczytów nie jest rozstrzygany — pole idzie do sprawdzenia z obiema wartościami", () => {
  const z = zestawOdczyty({ pola: { vin: "ZCFCE72C8T5746534", rozstawOsi: "5100" } }, { pola: { vin: "ZCFCB72C8TS746534", rozstawOsi: "5100", kolor: "biały" } });
  assert.equal(pole(z, "vin").stan, "rozni");
  assert.equal(pole(z, "vin").drugi, "ZCFCB72C8TS746534");
  assert.equal(pole(z, "kolor").stan, "jeden");
  assert.equal(pole(z, "rozstawOsi").stan, "zgodne");
  assert.equal(z.doSprawdzenia, 2);
});

test("COC: bez drugiego odczytu nic nie jest „zgodne”", () => {
  const z = zestawOdczyty({ pola: { marka: "IVECO", dmc: "7200" } }, null);
  assert.deepEqual(z.pola.map(p => p.stan), ["jeden", "jeden"]);
  assert.equal(z.doSprawdzenia, 2);
});

test("COC: rubryki spoza listy — para po nazwie, potem po numerze i wartości; powtórka pola z listy odpada", () => {
  const z = zestawOdczyty(
    { pola: { systemy: "AIF-ISA-ESS-AEBS" }, dodatkowe: [
      { nr: "52", nazwa: "Minimalny wskaźnik prędkości", wartosc: "L" },
      { nr: "48 / 1.2", nazwa: "Procedura X — coś", wartosc: "14.405 mg/kWh" },
      { nr: "54", nazwa: "Pojazd wyposażony w", wartosc: "-AIF-ISA-ESS-AEBS-" },
    ] },
    { pola: { systemy: "AIF-ISA-ESS-AEBS" }, dodatkowe: [
      { nr: "52 / min", nazwa: "Minimalny wskaźnik prędkości", wartosc: "L" },
      { nr: "48 WHSC", nazwa: "Emisje X — coś innego", wartosc: "14.405 mg/kWh" },
      { nr: "60", nazwa: "Tylko w drugim", wartosc: "abc" },
    ] },
  );
  const dod = z.pola.filter(p => p.dodatkowe);
  assert.deepEqual(dod.map(p => [p.nazwa, p.stan]), [["Minimalny wskaźnik prędkości", "zgodne"], ["Procedura X — coś", "zgodne"], ["Tylko w drugim", "jeden"]]);
});

test("COC: strony składają się w jeden odczyt; nieodczytana strona nie wywraca całości", () => {
  const w = polaczStrony([
    { czyCoc: true, rodzajSwiadectwa: "Świadectwo zgodności WE", niekompletny: true, pola: { marka: "IVECO", normaEmisji: null }, dodatkowe: [] },
    null,
    { czyCoc: false, rodzajSwiadectwa: null, niekompletny: null, pola: { marka: "--", normaEmisji: "Euro VI E" }, dodatkowe: [{ nr: "52", nazwa: "x", wartosc: "y" }] },
  ]);
  assert.equal(w.czyCoc, true);
  assert.equal(w.niekompletny, true);
  assert.equal(w.pola.marka, "IVECO");
  assert.equal(w.pola.normaEmisji, "Euro VI E");
  assert.equal(w.dodatkowe.length, 1);
  assert.equal(polaczStrony([null, null]), null);
});

test("COC: zapis bez undefined i bez pustych pól; po zapisie tabela i skrót", () => {
  const z = zestawOdczyty({ rodzajSwiadectwa: "COC N2", niekompletny: true, pola: { marka: "IVECO", dmc: "7200", dataProdukcji: "2026-03-31", kolor: "" }, dodatkowe: [{ nr: "52", nazwa: "Wskaźnik prędkości", wartosc: "L" }] }, null);
  z.pola.find(p => p.k === "marka").wartosc = "  ";
  const zapis = daneDoZapisu(z.pola, { rodzaj: z.rodzaj, niekompletny: z.niekompletny, kiedy: "2026-12-29T12:00:00.000Z" });
  assert.deepEqual(zapis.pola, { dmc: "7200", dataProdukcji: "2026-03-31" });
  assert.deepEqual(zapis.dodatkowe, [{ nr: "52", nazwa: "Wskaźnik prędkości", wartosc: "L" }]);
  assert.equal(zapis.zapisal, "");
  assert.ok(!JSON.stringify(zapis).includes("undefined"));
  assert.ok(Object.values(zapis).every(x => x !== undefined));
  assert.deepEqual(tabelaDanych(zapis).map(g => g.grupa), ["Identyfikacja", "Masy", "Pozostałe"]);
  assert.deepEqual(skrotDanych(zapis).map(p => p.k), ["dataProdukcji", "dmc"]);
  assert.equal(polaZZapisu(zapis).length, 3);
});

test("COC: pokazywanie — data po polsku, tysiące z odstępem, jednostka; numery bez zmian", () => {
  assert.equal(pokazWartosc({ k: "dataProdukcji", wartosc: "2026-03-31", jedn: "" }), "31.03.2026");
  assert.equal(pokazWartosc({ k: "dlugoscMax", wartosc: "10572", jedn: "mm" }), "10\u00a0572 mm");
  assert.equal(pokazWartosc({ k: "moc", wartosc: "129", jedn: "kW" }), "129 kW");
  assert.equal(pokazWartosc({ k: "nrSwiadectwa", wartosc: "12621881", jedn: "" }), "12621881");
});

test("COC: auto z zabudową ma dwa świadectwa — każde osobno", () => {
  const w = cocPojazdu([
    { id: "a", kind: "coc", fileUrl: "u", daneTechniczne: { pola: { marka: "IVECO" } } },
    { id: "b", kind: "coc", fileUrl: "u" },
    { id: "c", kind: "coc", fileUrl: "", daneTechniczne: { pola: {} } },
    { id: "d", kind: "polisa", fileUrl: "u" },
  ]);
  assert.deepEqual(w.zDanymi.map(d => d.id), ["a"]);
  assert.deepEqual(w.doOdczytu.map(d => d.id), ["b"]);
});

test("COC: siatka fragmentów pokrywa całą stronę i zachodzi na siebie", () => {
  for (const [w, h, ile] of [[4000, 2830, 6], [2830, 4000, 6]]) {
    const s = siatkaFragmentow(w, h);
    assert.equal(s.length, ile);
    assert.equal(Math.min(...s.map(f => f.x)), 0);
    assert.equal(Math.max(...s.map(f => f.x + f.w)), w);
    assert.equal(Math.max(...s.map(f => f.y + f.h)), h);
    assert.ok(s[0].x + s[0].w > s[1].x, "zakładka w poziomie");
    assert.ok(s.every(f => f.w <= 1568 && f.h <= 1568), "fragment mieści się w rozdzielczości czytanej przez AI");
  }
});

test("COC: obrót — numer obrazu na kąt, śmieci to brak obrotu", () => {
  assert.equal(katZOdpowiedzi({ obraz: 4 }), 270);
  assert.equal(katZOdpowiedzi({ obraz: "2" }), 90);
  assert.equal(katZOdpowiedzi({}), 0);
  assert.equal(katZOdpowiedzi(null), 0);
});

// ── Planer załadunku: dane osi ze świadectw ──
const coc = (label, niekompletny, pola) => ({ id: label, kind: "coc", label, fileUrl: "u", daneTechniczne: { niekompletny, pola } });

test("planer: samo podwozie daje rozstaw i dopuszczalne naciski, ale NIE nacisk pustego auta", () => {
  const w = daneOsiZeSwiadectw([coc("Iveco (podwozie)", true, { rozstawOsi: "5100", naciskOs1: "2500", naciskOs2: "5350", masaGotowegoOs1: "1595", masaGotowegoOs2: "832" })]);
  assert.deepEqual(w.wartosci, { rozstawOsi: 510, dopPrzod: 2500, dopTyl: 5350 });
  assert.equal(w.zrodla.dopTyl, "Iveco (podwozie)");
  assert.equal(w.braki.length, 2);
  assert.ok(w.braki[0].includes("samego podwozia"));
});

test("planer: świadectwo zabudowy (pojazd skompletowany) dokłada nacisk pustego auta i ma pierwszeństwo", () => {
  const w = daneOsiZeSwiadectw([
    coc("Iveco (podwozie)", true, { rozstawOsi: "5100", naciskOs1: "2500", naciskOs2: "5350", masaGotowegoOs1: "1595", masaGotowegoOs2: "832" }),
    coc("Lamar (zabudowa)", false, { naciskOs1: "2500", naciskOs2: "5300", masaGotowegoOs1: "1820", masaGotowegoOs2: "1870" }),
  ]);
  assert.deepEqual(w.wartosci, { rozstawOsi: 510, dopPrzod: 2500, dopTyl: 5300, masaPrzod: 1820, masaTyl: 1870 });
  assert.equal(w.zrodla.rozstawOsi, "Iveco (podwozie)");
  assert.equal(w.zrodla.masaTyl, "Lamar (zabudowa)");
  assert.deepEqual(w.braki, ["odległość osi przedniej od początku paki — do zmierzenia"]);
});

test("planer: brak świadectw z danymi, auto trzyosiowe albo puste rubryki → nic nie podpowiadamy", () => {
  assert.equal(daneOsiZeSwiadectw([]), null);
  assert.equal(daneOsiZeSwiadectw([{ id: "x", kind: "coc", fileUrl: "u" }]), null);
  assert.equal(daneOsiZeSwiadectw([coc("3 osie", false, { rozstawOsi: "4500", naciskOs1: "7500", naciskOs2: "9500", naciskOs3: "9500" })]), null);
  assert.equal(daneOsiZeSwiadectw([coc("bez osi", true, { marka: "IVECO" })]), null);
});
