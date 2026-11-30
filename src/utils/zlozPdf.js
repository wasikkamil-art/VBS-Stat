// zlozPdf — kilka zdjęć (przód i tył dokumentu) → jeden plik PDF, strona na zdjęcie.
// Po co: user wgrywa przód i tył prawa jazdy jako dwa zdjęcia, a to jeden dokument (30.11.2026).
// Składamy w przeglądarce istniejącym `pdfZJpg` — bez nowej biblioteki. Zdjęcia HEIC są najpierw
// przerabiane na JPG; duże zdjęcia zmniejszamy do 2200 px dłuższego boku (jak przy zmniejszaniu skanów).
import { pdfZJpg } from "./zmniejszPdf.js";
import { naJpgJesliHeic } from "./heicNaJpg.js";

const DLUZSZY_BOK = 2200;
const PT_NA_PX = 72 / 200;   // strona w PDF jak skan 200 DPI

async function stronaZeZdjecia(plik) {
  const jpgLubInny = await naJpgJesliHeic(plik);
  const bitmapa = await createImageBitmap(jpgLubInny);
  try {
    const skala = Math.min(1, DLUZSZY_BOK / Math.max(bitmapa.width, bitmapa.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmapa.width * skala); canvas.height = Math.round(bitmapa.height * skala);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);   // PNG z przezroczystością → białe tło
    ctx.drawImage(bitmapa, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((ok, zle) => canvas.toBlob(b => (b ? ok(b) : zle(new Error("nie udało się zapisać strony"))), "image/jpeg", 0.85));
    const strona = { jpg: new Uint8Array(await blob.arrayBuffer()), px: [canvas.width, canvas.height], pt: [canvas.width * PT_NA_PX, canvas.height * PT_NA_PX] };
    canvas.width = canvas.height = 0;
    return strona;
  } finally { bitmapa.close?.(); }
}

/** Zdjęcia w podanej kolejności → jeden PDF. `nazwa` bez rozszerzenia. Rzuca wyjątek, gdy któregoś zdjęcia nie da się otworzyć. */
export async function zlozPdfZeZdjec(pliki, nazwa = "dokument") {
  const strony = [];
  for (const p of pliki) {
    try { strony.push(await stronaZeZdjecia(p)); }
    catch (e) { throw new Error(`nie udało się dołączyć strony „${p.name}” (${e?.message || e})`); }
  }
  return new File([pdfZJpg(strony)], `${nazwa}.pdf`, { type: "application/pdf" });
}

export const czyZdjecie = (plik) => /^image\//i.test(plik?.type || "") || /\.(jpe?g|png|webp|heic|heif)$/i.test(plik?.name || "");
