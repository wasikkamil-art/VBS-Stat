// Skan → obrazy dla AI: każda strona obrócona do czytania, cała (poglądowo) + powiększone fragmenty.
//
// PO CO: świadectwo zgodności to dwie strony drobnego druku. PDF podany AI w całości jest dla niego za mały —
// próba 29.12.2026 (Iveco, skan obrócony o 90°) dała dwa ZGODNE i błędne odczyty rozstawu osi i VIN-u.
// Ta sama strona obrócona i pocięta na 6 fragmentów: 88 rubryk bez błędu. Geometria cięcia: `siatkaFragmentow`.
//
// Tylko przeglądarka (canvas). Logika, którą da się sprawdzić testem, siedzi w `daneTechniczne.js`.
import { zaladuj } from "./zmniejszPdf";
import { siatkaFragmentow } from "./daneTechniczne";

const DLUZSZY_BOK = 4000;      // strona po wyrenderowaniu — fragment ma wtedy ok. 1400×1500 px
const BOK_CALOSCI = 1568;      // obraz poglądowy całej strony
const BOK_OBROTU = 800;        // miniatury do pytania o ustawienie skanu
const MAKS_STRON = 4;

const nowyCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h); return c; };
const zwolnij = (c) => { c.width = c.height = 0; }; // Safari trzyma pamięć canvasa, dopóki go nie wyzerujemy
const jpg = (c, jakosc = 0.82) => c.toDataURL("image/jpeg", jakosc).split(",")[1];

/** Kopia canvasa obrócona o 0/90/180/270° zgodnie z ruchem wskazówek zegara, przeskalowana do `bok` (dłuższy bok). */
function obrocony(c, kat, bok) {
  const skala = bok ? Math.min(1, bok / Math.max(c.width, c.height)) : 1;
  const w = c.width * skala, h = c.height * skala;
  const wynik = kat % 180 ? nowyCanvas(h, w) : nowyCanvas(w, h);
  const ctx = wynik.getContext("2d");
  ctx.translate(wynik.width / 2, wynik.height / 2);
  ctx.rotate(kat * Math.PI / 180);
  ctx.drawImage(c, -w / 2, -h / 2, w, h);
  return wynik;
}

/** Bajty pliku (PDF albo zdjęcie) → canvas na stronę, dłuższy bok DLUZSZY_BOK. */
async function strony(bajty, typ, nazwa) {
  if (/pdf/i.test(typ || "") || /\.pdf$/i.test(nazwa || "")) {
    const pdfjs = await zaladuj();
    const pdf = await pdfjs.getDocument({ data: bajty }).promise;
    try {
      if (pdf.numPages > MAKS_STRON) throw new Error(`plik ma ${pdf.numPages} stron — świadectwo zgodności ma zwykle 2; wgraj je osobno`);
      const wynik = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const strona = await pdf.getPage(i);
        const bazowy = strona.getViewport({ scale: 1 });
        const widok = strona.getViewport({ scale: DLUZSZY_BOK / Math.max(bazowy.width, bazowy.height) });
        const c = nowyCanvas(widok.width, widok.height);
        await strona.render({ canvasContext: c.getContext("2d"), viewport: widok }).promise;
        wynik.push(c);
      }
      return wynik;
    } finally { pdf.destroy(); }
  }
  const obraz = await createImageBitmap(new Blob([bajty], { type: typ || "image/jpeg" }));
  const skala = Math.min(1, DLUZSZY_BOK / Math.max(obraz.width, obraz.height));
  const c = nowyCanvas(obraz.width * skala, obraz.height * skala);
  c.getContext("2d").drawImage(obraz, 0, 0, c.width, c.height);
  obraz.close?.();
  return [c];
}

/**
 * Przygotowuje skan do odczytu. `ustalKat(miniatury)` dostaje pierwszą stronę w czterech obrotach
 * (base64 JPG, kolejno 0°, 90°, 180°, 270°) i zwraca kąt, przy którym tekst da się czytać.
 * Wynik: [{ calosc: base64, fragmenty: [base64] }] — jedna pozycja na stronę.
 */
export async function skanNaFragmenty(bajty, typ, nazwa, ustalKat) {
  const surowe = await strony(bajty, typ, nazwa);
  try {
    let kat = 0;
    if (ustalKat) {
      const miniatury = [0, 90, 180, 270].map(k => { const m = obrocony(surowe[0], k, BOK_OBROTU); const b = jpg(m, 0.7); zwolnij(m); return b; });
      kat = await ustalKat(miniatury);
    }
    return surowe.map(c => {
      const prosto = kat ? obrocony(c, kat) : c;
      const maly = obrocony(prosto, 0, BOK_CALOSCI);
      const calosc = jpg(maly, 0.78); zwolnij(maly);
      const fragmenty = siatkaFragmentow(prosto.width, prosto.height).map(f => {
        const t = nowyCanvas(f.w, f.h);
        t.getContext("2d").drawImage(prosto, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
        const b = jpg(t); zwolnij(t);
        return b;
      });
      if (prosto !== c) zwolnij(prosto);
      return { calosc, fragmenty };
    });
  } finally { surowe.forEach(zwolnij); }
}
