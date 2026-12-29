// przegladAuta — które auta dostają duży kafelek na Przeglądzie, a które stoją „bez zleceń”
// (czysta logika, bez Reacta i Firebase).
//
// Kafelek dostaje auto z trwającym wpisem w kalendarzu (baza / pauza) albo z frachtem, którego
// ostatni rozładunek był najwyżej 30 dni temu. Reszta aktywnych aut (np. cała flota stoi w grudniu,
// nowe auto jeszcze bez frachtu) nie może znikać z Przeglądu — biuro musi móc otworzyć ich checklistę
// (user, 18.12.2026). Te auta idą do krótkiego paska pod kafelkami.

export const DNI_NA_KAFELKU = 30;

/** Czy auto ma duży kafelek. `dzis` = "RRRR-MM-DD" (czas lokalny). */
export function autoNaKafelku(v, pauzy = [], frachty = [], dzis) {
  if (!v) return false;
  if (pauzy.some(p => p.vehicleId === v.id && p.status !== "jazda" && p.start <= dzis && p.end >= dzis)) return true;
  const vf = frachty.filter(r => r.vehicleId === v.id && (r.dataZaladunku || r.dataZlecenia))
    .sort((a, b) => (b.dataZaladunku || b.dataZlecenia || "").localeCompare(a.dataZaladunku || a.dataZlecenia || ""));
  if (vf.length === 0) return false;
  // Fracht w toku albo zaplanowany (rozładunek dziś lub później) daje kafelek zawsze — wcześniej stary,
  // dawno rozładowany fracht tego auta chował je do paska mimo nowego zlecenia (user, 29.12.2026).
  if (vf.some(r => r.dataRozladunku && r.dataRozladunku >= dzis)) return true;
  const lastDone = vf.find(r => r.dataRozladunku && r.dataRozladunku < dzis);
  if (!lastDone) return true;
  const dni = Math.round((new Date(dzis + "T00:00:00") - new Date(lastDone.dataRozladunku + "T00:00:00")) / 86400000);
  return dni <= DNI_NA_KAFELKU;
}

/** Aktywne (niezarchiwizowane) auta bez kafelka — do paska „Pozostałe auta”. */
export function autaBezKafelka(vehicles = [], pauzy = [], frachty = [], dzis) {
  return vehicles.filter(v => v && !v.archived && !autoNaKafelku(v, pauzy, frachty, dzis));
}
