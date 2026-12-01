// kosztZDokumentu — dokument kosztowy (faktura, paragon, rachunek hotelowy) odczytany przez AI → koszt.
// Czysta logika, bez Reacta i Firebase.
//
// PO CO (user, 1.12.2026): „szybkie akcje — wgraj dokument z kosztem jako AI, żeby rozczytywało i dodawało
// koszt”, a w oknie „Dodaj koszt” ma być to samo zamiast wgrywania samego rachunku hotelowego.
// Dwie ścieżki, obie już działały osobno i zostają bez zmian w zasadach:
//   • FAKTURA / paragon → okno „koszt do zatwierdzenia” (netto, kurs NBP z dnia faktury, podział na auta,
//     wpis do arkusza; pliku faktury nie zapisujemy) — jak w Pojazdy → „Wgraj dokument” od 25.11.2026,
//   • NOCLEG (hotel, Booking) → formularz kosztu wypełniony kwotą BRUTTO, plik zostaje przy koszcie.
// AI niczego nie zapisuje — człowiek zatwierdza każdy koszt w oknie.
import { typPozycji } from "./dowodRejestracyjny.js";

export const promptKosztu = (kategorie) => `To skan lub zdjęcie dokumentu kosztowego firmy transportowej: faktura, rachunek, paragon
albo rachunek / potwierdzenie zapłaty za nocleg (hotel, Booking.com). Odpowiedz TYLKO w formacie JSON (bez markdown):
{
  "typ": "hotel" — rachunek, faktura albo potwierdzenie za NOCLEG; "faktura" — każda inna faktura, rachunek lub paragon; "inne" — to nie jest dokument kosztowy,
  "numer": "numer faktury / rachunku / paragonu albo null",
  "dataDokumentu": "data wystawienia YYYY-MM-DD albo null",
  "faktura": TYLKO gdy typ = "faktura", inaczej null:
     { "sprzedawca": "nazwa firmy, która wystawiła dokument",
       "netto": kwota netto razem (liczba), "brutto": kwota brutto razem (liczba), "waluta": "PLN" / "EUR" / inny kod,
       "kategoria": jeden identyfikator z listy kategorii kosztów poniżej — do czego ten koszt najpewniej należy,
       "zaCo": "za co jest dokument, krótko, do 60 znaków",
       "rejestracje": [numery rejestracyjne WSZYSTKICH pojazdów wymienionych na dokumencie; pusta lista, gdy żadnego nie ma] },
  "hotel": TYLKO gdy typ = "hotel", inaczej null:
     { "hotelName": "nazwa obiektu", "city": "miasto obiektu", "country": "kraj obiektu jako kod ISO2 wielkimi literami, np. FR, DE, PL",
       "checkIn": "data zameldowania YYYY-MM-DD", "checkOut": "data wymeldowania YYYY-MM-DD", "nights": liczba nocy (liczba całkowita),
       "paymentDate": "data zapłaty YYYY-MM-DD albo pusty tekst",
       "amount": kwota zapłacona BRUTTO, jak na rachunku (liczba), "currency": "EUR" / "PLN" / inny kod,
       "guestName": "imię i nazwisko gościa", "bookingRef": "numer rezerwacji albo pusty tekst" }
}
Lista kategorii kosztów (identyfikator — znaczenie):
${(kategorie || []).map(r => `- ${r.id} — ${r.label}`).join("\n")}
Zasady:
- Kwot NIE przeliczaj i nie zaokrąglaj — przepisz je tak, jak stoją w podsumowaniu dokumentu. Kropka jako separator dziesiętny.
- Paragon bez kwoty netto: wpisz netto = null, brutto = kwota z paragonu.
- Nocleg: liczba nocy z dat, gdy nie jest podana. Kraj na podstawie adresu obiektu.
- Przepisuj DOKŁADNIE z dokumentu. Czego nie widać, nie zgaduj — zwróć null.`;

/**
 * Sprawdza odpowiedź AI. Zwraca:
 *   { typ: "faktura", dane }  — `dane` w tym samym kształcie co odczyt z panelu Pojazdy (dla `kosztZFaktury`),
 *   { typ: "hotel", hotel }   — pola rachunku za nocleg,
 *   { typ: "inne" }           — nie da się z tego zrobić kosztu (także gdy AI podało typ bez danych).
 */
export function wynikOdczytuKosztu(odp) {
  const o = odp && typeof odp === "object" ? odp : {};
  if (o.typ === "hotel" && o.hotel && typeof o.hotel === "object") return { typ: "hotel", hotel: o.hotel };
  if (o.typ === "faktura" && o.faktura && typeof o.faktura === "object") {
    const dane = { rodzaj: "faktura", numer: o.numer ?? null, dataDokumentu: o.dataDokumentu ?? null, rejestracja: null, faktura: o.faktura };
    if (typPozycji(dane) === "koszt") return { typ: "faktura", dane };
  }
  return { typ: "inne" };
}
