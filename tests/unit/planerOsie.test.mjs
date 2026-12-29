import { test } from "node:test";
import assert from "node:assert/strict";
import { uloz, ulozZestaw, naciskiOsi, podpowiedzOsi } from "../../src/utils/planerZaladunku.js";

// Bus: paka 420 cm zaczyna się 100 cm za osią przednią, rozstaw osi 410 cm (110 cm zwisu za osią tylną).
const PAKA = { dl: 420, sz: 220, wys: 220 };
const TECH = { rozstawOsi: 410, osDoPaki: 100, masaPrzod: 1500, masaTyl: 1100, dopPrzod: 1900, dopTyl: 2400 };
const szt = (id, dl, sz, waga, extra = {}) => ({ id, pozycjaId: id, nr: 1, lp: 1, dl, sz, wys: 100, waga, pietrowanie: false, obrot: false, rozl: 1, gdzie: null, ...extra });
const wNormie = (o) => !o.przodPrzekroczony && !o.tylPrzekroczony;

test("bez danych osi automat układa jak dotąd", () => {
  const sztuki = [szt("a", 120, 80, 1200)];
  const bez = uloz(PAKA, sztuki);
  const zPustymi = uloz(PAKA, sztuki, { osie: { rozstawOsi: 410 } });
  assert.equal(bez.osieAutomat, null); assert.equal(zPustymi.osieAutomat, null);
  assert.deepEqual(zPustymi.ulozone, bez.ulozone);
});

test("osie w normie — układ nietknięty", () => {
  const sztuki = [szt("a", 120, 80, 300)];
  const w = uloz(PAKA, sztuki, { osie: TECH });
  assert.equal(w.osieAutomat, null); assert.equal(w.ulozone[0].x, 0);
});

test("przeciążony przód: automat odsuwa ładunek od ściany przedniej", () => {
  const sztuki = [szt("a", 120, 80, 1200)];
  assert.ok(naciskiOsi(TECH, uloz(PAKA, sztuki).ulozone).przodPrzekroczony, "zwykły układ przeciąża przód");
  const w = uloz(PAKA, sztuki, { osie: TECH });
  assert.ok(wNormie(naciskiOsi(TECH, w.ulozone)));
  assert.equal(w.osieAutomat.wNormie, true);
  assert.equal(w.osieAutomat.odsuniecie, 114); // 332 kg ponad normę × 410 cm / 1200 kg, w górę do cm
  assert.equal(w.ulozone[0].x, 114);
  assert.ok(w.osieAutomat.przed.przod > TECH.dopPrzod);
});

test("przeciążony tył: automat stawia ciężkie sztuki pod kabiną, nie gubiąc żadnej", () => {
  // Zwykła kolejka idzie od największych: lekkie duże pod kabinę, ciężkie małe na zwis.
  const tech = { ...TECH, dopPrzod: 2200, dopTyl: 2000 };
  const sztuki = [
    ...[1, 2, 3, 4].map(i => szt("L" + i, 120, 100, 30)),
    ...[1, 2, 3, 4].map(i => szt("C" + i, 60, 100, 250)),
  ];
  const zwykly = uloz(PAKA, sztuki);
  assert.equal(zwykly.nieulozone.length, 0);
  assert.ok(naciskiOsi(tech, zwykly.ulozone).tylPrzekroczony, "zwykły układ przeciąża tył");
  const w = uloz(PAKA, sztuki, { osie: tech });
  assert.equal(w.nieulozone.length, 0);
  assert.ok(wNormie(naciskiOsi(tech, w.ulozone)));
  assert.deepEqual(w.osieAutomat, { poprawiono: true, wNormie: true, przed: w.osieAutomat.przed, przestawiono: true, odsuniecie: 0 });
});

test("wąskie okno: zamiana miejscami palet tego samego gabarytu", () => {
  // Ciężkie z przodu przeciążają przód, ciężkie z tyłu — tył. Mieści się tylko układ mieszany.
  const tech = { ...TECH, dopPrzod: 2000, dopTyl: 2200 };
  const sztuki = [...[1, 2, 3].map(i => szt("H" + i, 120, 100, 450)), ...[1, 2, 3].map(i => szt("L" + i, 120, 100, 50))];
  const zwykly = uloz(PAKA, sztuki);
  assert.ok(naciskiOsi(tech, zwykly.ulozone).przodPrzekroczony);
  const w = uloz(PAKA, sztuki, { osie: tech });
  assert.ok(wNormie(naciskiOsi(tech, w.ulozone)));
  assert.equal(w.osieAutomat.wNormie, true); assert.equal(w.osieAutomat.przestawiono, true);
  // geometria ta sama: te same pola na podłodze co w zwykłym układzie
  const pola = (u) => u.map(s => `${s.x},${s.y}`).sort();
  assert.deepEqual(pola(w.ulozone.map(s => ({ x: s.x - w.osieAutomat.odsuniecie, y: s.y }))), pola(zwykly.ulozone));
});

test("automat nie umie poprawić → uczciwie mówi, że nie poprawił", () => {
  const sztuki = [szt("a", 400, 200, 2500)];
  const w = uloz(PAKA, sztuki, { osie: TECH });
  assert.equal(w.osieAutomat.poprawiono, false); assert.equal(w.osieAutomat.wNormie, false);
  assert.equal(w.ulozone[0].x, 0);
});

test("kolejność rozładunku ma pierwszeństwo przed osiami", () => {
  const sztuki = [szt("r1", 120, 80, 1200, { rozl: 1 }), szt("r2", 120, 80, 50, { rozl: 2 })];
  const w = uloz(PAKA, sztuki, { osie: TECH });
  const r1 = w.ulozone.find(s => s.id === "r1"), r2 = w.ulozone.find(s => s.id === "r2");
  assert.ok(r2.x + r2.dl <= r1.x + 0.01 || r1.y >= r2.y + r2.sz || r2.y >= r1.y + r1.sz, "R1 nie jest zastawione przez R2");
});

test("sztuk ustawionych ręcznie automat nie rusza — zostaje podpowiedź", () => {
  const sztuki = [szt("a", 120, 80, 1200)];
  const stale = { a: { x: 0, y: 0, z: 0, obr: false } };
  const w = uloz(PAKA, sztuki, { osie: TECH, stale });
  assert.equal(w.ulozone[0].x, 0);
  assert.equal(w.osieAutomat.poprawiono, false);
  const p = podpowiedzOsi(PAKA, w.ulozone, TECH);
  assert.equal(p.typ, "przesun"); assert.equal(p.id, "a"); assert.ok(p.dx > 0);
  assert.ok(wNormie(naciskiOsi(TECH, [{ ...w.ulozone[0], x: p.x, y: p.y, z: p.z }])));
});

test("podpowiedź: wskazane miejsce jest wolne, a osie po ruchu w normie", () => {
  const ulozone = [
    { ...szt("lekka", 120, 80, 50), x: 0, y: 0, z: 0 },
    { ...szt("ciezka", 120, 80, 1500), x: 300, y: 0, z: 0 },
  ];
  assert.ok(naciskiOsi(TECH, ulozone).tylPrzekroczony);
  const p = podpowiedzOsi(PAKA, ulozone, TECH);
  assert.equal(p.typ, "przesun"); assert.equal(p.id, "ciezka"); assert.ok(p.dx < 0);
  const po = [ulozone[0], { ...ulozone[1], x: p.x, y: p.y, z: p.z }];
  assert.ok(wNormie(naciskiOsi(TECH, po)));
  const nachodza = p.x < 120 && p.x + 120 > 0 && p.y < 80 && p.y + 80 > 0;
  assert.equal(nachodza && p.z === 0, false, "nie wchodzi w drugą sztukę");
});

test("podpowiedź: za ciężko na obie osie razem → zdjąć ładunek", () => {
  const ulozone = [{ ...szt("a", 120, 80, 2000), x: 150, y: 0, z: 0 }];
  const p = podpowiedzOsi(PAKA, ulozone, TECH);
  assert.equal(p.typ, "zdejmij"); assert.equal(Math.round(p.kg), 300); // 1500+1100+2000 − (1900+2400)
});

test("podpowiedź: osie w normie albo brak danych → null", () => {
  const ulozone = [{ ...szt("a", 120, 80, 300), x: 0, y: 0, z: 0 }];
  assert.equal(podpowiedzOsi(PAKA, ulozone, TECH), null);
  assert.equal(podpowiedzOsi(PAKA, ulozone, {}), null);
});

test("zestaw: osie pilnowane tylko w aucie, przyczepa bez zmian", () => {
  const prz = [{ paka: PAKA, maxWaga: 1500 }, { paka: PAKA, maxWaga: 3000 }];
  const sztuki = [szt("a", 120, 80, 1200, { gdzie: 0 }), szt("b", 120, 80, 1200, { gdzie: 1 })];
  const w = ulozZestaw(prz, sztuki, { osie: TECH });
  assert.equal(w.ulozone.find(s => s.id === "a").x, 114);
  assert.equal(w.ulozone.find(s => s.id === "b").x, 0);
  assert.equal(w.osieAutomat.odsuniecie, 114);
});
