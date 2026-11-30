// heicNaJpg — zdjęcia z iPhone'a (HEIC/HEIF) zamieniamy na JPG PRZED wgraniem.
// Chrome i Firefox nie wyświetlają HEIC: link do takiego pliku nie otwiera zdjęcia, tylko je pobiera
// (zgłoszenie usera 20.11.2026, „Do zrobienia na bazie"). Biblioteka waży 1,3 MB, więc ładujemy ją
// z CDN dopiero wtedy, gdy ktoś faktycznie wybierze HEIC — tak jak Leaflet, bez dokładania do bundla.
// Suma SRI przypina dokładnie tę wersję pliku; podmieniony plik przeglądarka odrzuci.

const SRC = "https://cdnjs.cloudflare.com/ajax/libs/heic2any/0.0.4/heic2any.min.js";
const SRI = "sha384-OTofQ0MEeiSgh62havBcemCIK0gqj809wX6UA0uPISNMRnR6NZyCdGzX3SbLrgwL";

export const czyHeic = (plik) => /image\/hei[cf]/i.test(plik?.type || "") || /\.hei[cf]$/i.test(plik?.name || "");

let ladowanie = null;
const zaladuj = () => ladowanie || (ladowanie = new Promise((ok, zle) => {
  if (window.heic2any) return ok(window.heic2any);
  const s = document.createElement("script");
  s.src = SRC; s.integrity = SRI; s.crossOrigin = "anonymous";
  s.onload = () => (window.heic2any ? ok(window.heic2any) : zle(new Error("heic2any niedostępne")));
  s.onerror = () => { ladowanie = null; zle(new Error("nie udało się pobrać konwertera HEIC")); };
  document.head.appendChild(s);
}));

// Nowszy konwerter (heic-to, libheif 1.19+). heic2any 0.0.4 nie otwiera zdjęć z nowszych iPhone'ów
// („ERR_LIBHEIF format not supported” — zgłoszenie usera 30.11.2026: AI „nie chce czytać” dokumentów kierowców,
// bo do odczytu szedł nieprzerobiony HEIC). cdnjs go nie ma, więc idzie z jsDelivr — też przypięty wersją i SRI.
const SRC_NOWY = "https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/iife/heic-to.js";
const SRI_NOWY = "sha256-meTRImkV21rIcLNwu9CGo0fx8BHQItSPz2vDRccmNLM=";
let ladowanieNowego = null;
const zaladujNowy = () => ladowanieNowego || (ladowanieNowego = new Promise((ok, zle) => {
  const funkcja = () => window.HeicTo?.heicTo || (typeof window.HeicTo === "function" ? window.HeicTo : null);
  if (funkcja()) return ok(funkcja());
  const s = document.createElement("script");
  s.src = SRC_NOWY; s.integrity = SRI_NOWY; s.crossOrigin = "anonymous";
  s.onload = () => (funkcja() ? ok(funkcja()) : zle(new Error("heic-to niedostępne")));
  s.onerror = () => { ladowanieNowego = null; zle(new Error("nie udało się pobrać konwertera HEIC")); };
  document.head.appendChild(s);
}));

// Przeglądarka, która sama umie HEIC (Safari), zrobi to najszybciej i bez pobierania biblioteki.
async function natywnie(plik) {
  const bitmapa = await createImageBitmap(plik);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmapa.width; canvas.height = bitmapa.height;
    canvas.getContext("2d").drawImage(bitmapa, 0, 0);
    const blob = await new Promise((ok, zle) => canvas.toBlob(b => (b ? ok(b) : zle(new Error("pusty obraz"))), "image/jpeg", 0.85));
    canvas.width = canvas.height = 0;
    return blob;
  } finally { bitmapa.close?.(); }
}

// Zwraca plik JPG; gdy to nie HEIC — ten sam plik. Próbuje po kolei: przeglądarka → heic-to → heic2any.
// Gdy żadna droga nie zadziała, rzuca wyjątek: wołający decyduje, czy wgrać oryginał (lepiej mieć plik do
// pobrania niż żaden) — ale do odczytu przez AI HEIC iść NIE MOŻE (model go nie przyjmuje).
export async function naJpgJesliHeic(plik) {
  if (!czyHeic(plik)) return plik;
  const drogi = [
    () => natywnie(plik),
    async () => (await zaladujNowy())({ blob: plik, type: "image/jpeg", quality: 0.85 }),
    async () => { const w = await (await zaladuj())({ blob: plik, toType: "image/jpeg", quality: 0.85 }); return Array.isArray(w) ? w[0] : w; },
  ];
  let ostatni = null;
  for (const droga of drogi) {
    try {
      const blob = await droga();
      if (blob?.size) return new File([blob], plik.name.replace(/\.hei[cf]$/i, "") + ".jpg", { type: "image/jpeg" });
    } catch (e) { ostatni = e; }
  }
  throw new Error(`nie udało się przerobić zdjęcia HEIC na JPG (${ostatni?.message || ostatni?.code || "nieznany format"})`);
}

export const czyObraz = (nazwaLubTyp) => /^image\/(jpe?g|png|webp|gif)/i.test(nazwaLubTyp || "") || /\.(jpe?g|png|webp|gif)$/i.test(nazwaLubTyp || "");
