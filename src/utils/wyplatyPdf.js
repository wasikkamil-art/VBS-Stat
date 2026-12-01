// wyplatyPdf — zestawienie wynagrodzeń kierowców jako plik PDF do pobrania i wysłania (user, 30.11.2026:
// „wypłaty muszą być również do pobrania w PDF, żeby móc je wysłać”).
//
// Ten sam układ co wydruk w `WyplatyKierowcow.jsx` i wzór usera: strona zbiorcza A4 poziomo (tabela, przypisy,
// podpisy) + załącznik dzienny A4 pionowo na kierowcę. PDF powstaje w przeglądarce, nic nie idzie na serwer.
//
// pdfmake (z czcionką Roboto — polskie znaki) ładowane z CDN na żądanie, przypięte SRI — bez nowej zależności
// npm, tak samo jak pdf-lib w `znakWodny.js`. `definicjaPdfZestawienia` jest czystą funkcją (da się ją sprawdzić
// bez przeglądarki); `zaladujPdfMake` i `pobierzPdfZestawienia` dotykają DOM.
import { ZLECENIODAWCA, nazwaMiesiaca, fmtHM, fmtKwota, opisUmowy } from "./wyplatyKierowcow.js";
import { nazwaKierowcy } from "./kierowcy.js";

const CDN = "https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.12/";
const SKRYPTY = [
  ["pdfmake.min.js", "sha512-axXaF5grZBaYl7qiM6OMHgsgVXdSLxqq0w7F4CQxuFyrcPmn0JfnqsOtYHUun80g6mRRdvJDrTCyL8LQqBOt/Q=="],
  ["vfs_fonts.min.js", "sha512-EFlschXPq/G5zunGPRSYqazR1CMKj0cQc8v6eMrQwybxgIbhsfoO5NAMQX3xFDQIbFlViv53o7Hy+yCWw6iZxA=="],
];

const skrypt = ([plik, sri]) => new Promise((ok, zle) => {
  const s = document.createElement("script");
  s.src = CDN + plik; s.integrity = sri; s.crossOrigin = "anonymous";
  s.onload = ok; s.onerror = () => zle(new Error("nie udało się pobrać narzędzia do tworzenia PDF"));
  document.head.appendChild(s);
});
let ladowanie = null;
export const zaladujPdfMake = () => ladowanie || (ladowanie = (async () => {
  if (!window.pdfMake) await skrypt(SKRYPTY[0]);
  if (!window.pdfMake?.vfs) await skrypt(SKRYPTY[1]);   // czcionki muszą wejść po bibliotece
  if (!window.pdfMake?.vfs) throw new Error("narzędzie do tworzenia PDF nie załadowało czcionek");
  return window.pdfMake;
})().catch(e => { ladowanie = null; throw e; }));

const CIEMNY = "#0f172a", SZARY = "#475569", LINIA = "#cbd5e1";
const hm = (min) => (min == null ? "—" : fmtHM(min));
const hmDnia = (min) => (min > 0 ? fmtHM(min) : "—");
const dwa = (n) => String(n).padStart(2, "0");
const P = (text, extra = {}) => ({ text: String(text ?? ""), alignment: "right", noWrap: true, ...extra });
const L = (text, extra = {}) => ({ text: String(text ?? ""), alignment: "left", ...extra });
const NAGL = (text, lewy) => ({ text, bold: true, color: "#fff", fillColor: CIEMNY, fontSize: 7.5, alignment: lewy ? "left" : "right" });

const UKLAD = {
  hLineWidth: (i, node) => (i === 0 || i === 1 ? 0 : i === node.table.body.length ? 0 : 0.5),
  vLineWidth: () => 0,
  hLineColor: () => LINIA,
  paddingLeft: () => 4, paddingRight: () => 4, paddingTop: () => 3.5, paddingBottom: () => 3.5,
};

/**
 * Definicja dokumentu pdfmake. `wiersze` = wiersze zleceń z umową (te same, które idą na wydruk),
 * `sumy` = `sumyZestawienia`, `stawka` = wspólna stawka albo null, `sporzadzono` = „30.11.2026”,
 * `logo` = obraz jako data URL (opcjonalnie).
 */
export function definicjaPdfZestawienia({ miesiac, wiersze, sumy, stawka, sporzadzono, logo }) {
  const mies = Number(miesiac.split("-")[1]);
  const zeStawka = !stawka;   // kolumna stawki tylko wtedy, gdy stawki się różnią (inaczej jest w podtytule)
  const naglowek = [NAGL("Zleceniobiorca", true), NAGL("Umowa zlecenia", true), NAGL("Jazda"), NAGL("Inna\npraca"), NAGL("Dyspozy-\ncyjność"), NAGL("Razem\nz karty"),
    NAGL("Gotowość do\nświadczenia usług"), NAGL("Łącznie\ngodzin"), ...(zeStawka ? [NAGL("Stawka\nzł/h brutto")] : []),
    NAGL("Wynagrodzenie\nbrutto (zł)"), NAGL("w tym składki\nzleceniobiorcy (zł)"), NAGL("Do wypłaty\nnetto (zł)")];
  const kolumn = naglowek.length;
  const body = [naglowek];
  for (const w of wiersze) {
    if (w.bezUslug) {
      body.push([L(nazwaKierowcy(w.k), { bold: true }), L(opisUmowy(w.umowa)), { ...L("nie świadczył usług — brak wynagrodzenia", { color: SZARY }), colSpan: kolumn - 2 }, ...Array(kolumn - 3).fill("")]);
      continue;
    }
    body.push([L(nazwaKierowcy(w.k), { bold: true }), L(opisUmowy(w.umowa)), P(hm(w.jazda)), P(hm(w.inna)), P(hm(w.dyspozycyjnosc)), P(hm(w.kartaMin), { bold: true }),
      P(hm(w.gotowoscMin)), P(hm(w.lacznieMin), { bold: true }), ...(zeStawka ? [P(w.stawka ? fmtKwota(w.stawka) : "—")] : []),
      P(fmtKwota(w.brutto) + (w.skorygowano ? " *" : ""), { bold: true }), P(fmtKwota(w.skladki)), P(fmtKwota(w.netto))]);
  }
  const B = { bold: true };
  body.push([{ ...L("Razem", B), colSpan: 2 }, "", P(fmtHM(sumy.jazda), B), P(fmtHM(sumy.inna), B), P(fmtHM(sumy.dyspozycyjnosc), B), P(fmtHM(sumy.kartaMin), B),
    P(fmtHM(sumy.gotowoscMin), B), P(fmtHM(sumy.lacznieMin), B), ...(zeStawka ? [""] : []), P(fmtKwota(sumy.brutto), B), P(fmtKwota(sumy.skladki), B), P(fmtKwota(sumy.netto), B)]);

  const tytul = `Zestawienie wynagrodzeń kierowców — ${nazwaMiesiaca(miesiac)}`;
  const podtytul = [ZLECENIODAWCA, "umowy zlecenia", stawka && `stawka godzinowa ${fmtKwota(stawka)} zł brutto`, `sporządzono ${sporzadzono}`].filter(Boolean).join(" · ");
  const kreska = (szer) => ({ canvas: [{ type: "line", x1: 0, y1: 0, x2: szer, y2: 0, lineWidth: 1.8, lineColor: CIEMNY }], margin: [0, 5, 0, 6] });

  const zbiorcza = [
    { columns: [{ stack: [{ text: tytul, fontSize: 14, bold: true }, { text: podtytul, fontSize: 8.5, color: SZARY, margin: [0, 2, 0, 0] }] }, ...(logo ? [{ image: logo, width: 90, alignment: "right" }] : [])] },
    kreska(793),
    { table: { headerRows: 1, widths: ["*", "auto", ...Array(kolumn - 2).fill("auto")], body }, layout: { ...UKLAD, hLineWidth: (i, node) => (i === 0 || i === 1 ? 0 : i === node.table.body.length - 1 ? 1.4 : i === node.table.body.length ? 0 : 0.5), hLineColor: (i, node) => (i === node.table.body.length - 1 ? CIEMNY : LINIA) } },
    { margin: [0, 10, 0, 0], fontSize: 7.5, color: "#334155", lineHeight: 1.25, stack: [
      "1. Godziny z karty kierowcy pochodzą z plików DDD odczytanych z kart kierowców (jazda, inna praca, dyspozycyjność). Ewidencja dzień po dniu stanowi załącznik do zestawienia.",
      "2. Gotowość do świadczenia usług to czas pozostawania w dyspozycji Zleceniodawcy poza zapisem karty kierowcy, podany łącznie za miesiąc.",
      "3. Łączna liczba godzin × stawka = wynagrodzenie brutto z rachunku do umowy zlecenia (zaokrąglenie godzin do pełnej minuty). Wynagrodzenie brutto obejmuje składki na ubezpieczenia społeczne finansowane przez zleceniobiorcę; kwota do wypłaty jest zgodna z rachunkiem i przelewem.",
      "4. Godziny podano w formacie godziny:minuty.",
      ...(wiersze.some(w => w.skorygowano) ? ["* Wynagrodzenie brutto ustalone kwotowo — odbiega od iloczynu łącznej liczby godzin i stawki."] : []),
    ] },
    { unbreakable: true, margin: [0, 40, 0, 0], columns: [
      { stack: [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 330, y2: 0, lineWidth: 0.8 }] }, { text: "data i podpis sporządzającego", margin: [0, 3, 0, 0] }] },
      { stack: [{ canvas: [{ type: "line", x1: 0, y1: 0, x2: 330, y2: 0, lineWidth: 0.8 }] }, { text: "data i podpis Zleceniodawcy", margin: [0, 3, 0, 0] }] },
    ], columnGap: 60 },
  ];

  const zalaczniki = wiersze.filter(w => w.raport && !w.bezUslug).map(w => {
    const dni = [[NAGL("Dzień", true), NAGL("Początek"), NAGL("Koniec"), NAGL("Jazda"), NAGL("Inna praca"), NAGL("Dyspozycyjność"), NAGL("Razem"), NAGL("Źródło", true)]];
    for (const d of w.raport.dni) {
      const tlo = d.weekend ? { fillColor: "#f8fafc" } : {};
      dni.push([L(`${dwa(d.dzienMies)}.${dwa(mies)} ${d.dzienTyg}`, tlo), P(d.poczatek || "—", tlo), P(d.koniec || "—", tlo), P(hmDnia(d.drive), tlo), P(hmDnia(d.work), tlo), P(hmDnia(d.avail), tlo),
        P(hmDnia(d.razem), { bold: true, ...tlo }), L(d.razem > 0 ? (d.korekta ? "karta + korekta" : "karta") : d.zrodlo === "inne" ? "brak karty" : "—", tlo)]);
    }
    dni.push([{ ...L(`Razem z karty kierowcy (${w.raport.suma.dniPracy} dni)`, B), colSpan: 3 }, "", "", P(fmtHM(w.jazda), B), P(fmtHM(w.inna), B), P(fmtHM(w.dyspozycyjnosc), B), P(fmtHM(w.kartaMin), B), ""]);
    if (w.gotowoscMin != null) dni.push([{ ...L("Gotowość do świadczenia usług — łącznie za miesiąc (poza zapisem karty)"), colSpan: 6 }, "", "", "", "", "", P(fmtHM(w.gotowoscMin), B), ""]);
    if (w.lacznieMin != null) dni.push([{ ...L("Łącznie godzin w miesiącu", B), colSpan: 6 }, "", "", "", "", "", P(fmtHM(w.lacznieMin), B), ""]);
    return { pageBreak: "before", pageOrientation: "portrait", stack: [
      { text: `${nazwaKierowcy(w.k)} — ${nazwaMiesiaca(miesiac)}`, fontSize: 14, bold: true },
      { text: `Załącznik do zestawienia wynagrodzeń · ewidencja dzienna z karty kierowcy (pliki DDD) · umowa zlecenia ${opisUmowy(w.umowa)} · godziny w czasie polskim`, fontSize: 8.5, color: SZARY, margin: [0, 2, 0, 0] },
      kreska(547),
      { table: { headerRows: 1, widths: ["auto", "auto", "auto", "auto", "auto", "auto", "auto", "*"], body: dni }, layout: { ...UKLAD, paddingTop: () => 2.6, paddingBottom: () => 2.6, paddingLeft: () => 8, paddingRight: () => 8 } },
    ] };
  });

  return {
    pageSize: "A4", pageOrientation: "landscape", pageMargins: [24, 24, 24, 24],
    info: { title: tytul, author: ZLECENIODAWCA },
    defaultStyle: { font: "Roboto", fontSize: 8.5, color: CIEMNY },
    content: [...zbiorcza, ...zalaczniki],
  };
}

export const nazwaPlikuZestawienia = (miesiac) => `Zestawienie_wynagrodzen_kierowcy_${miesiac}.pdf`;

/** Tworzy PDF w przeglądarce. `tryb`: "pobierz" (domyślnie) albo "blob" (zwraca Blob — do testów i podglądu). */
export async function pobierzPdfZestawienia(dane, tryb = "pobierz") {
  const pdfMake = await zaladujPdfMake();
  const pdf = pdfMake.createPdf(definicjaPdfZestawienia(dane));
  if (tryb === "blob") return new Promise(ok => pdf.getBlob(ok));
  pdf.download(nazwaPlikuZestawienia(dane.miesiac));
  return null;
}
