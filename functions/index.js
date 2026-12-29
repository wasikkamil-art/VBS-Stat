/**
 * FleetStat Cloud Functions
 * ──────────────────────────
 * 1. onRoleChange  — Firestore trigger: kiedy admin zmieni rolę w /users/{uid},
 *                    automatycznie ustawia Custom Claim na Firebase Auth token.
 * 2. setUserRole   — Callable function: admin może ustawić rolę przez API.
 *
 * Uwaga: onNewUser (beforeUserCreated) usunięty — wymaga GCIP (płatne).
 * Nowi użytkownicy obsługiwani przez App.jsx + onRoleChange trigger.
 */

const { onDocumentWritten, onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const { onCall, HttpsError }  = require("firebase-functions/v2/https");
const { defineSecret }        = require("firebase-functions/params");
const { initializeApp }       = require("firebase-admin/app");
const { getAuth }             = require("firebase-admin/auth");
const { getFirestore }        = require("firebase-admin/firestore");
const { getMessaging }        = require("firebase-admin/messaging");
const { getStorage }          = require("firebase-admin/storage");
const crypto                  = require("crypto");
const { TZ_PL, lokalnyCzas, lokalnaPolnoc, nastepnyDzien, dataLokalna } = require("./lib/czas");
const { pobierzFrachty, pobierzFracht, zapiszFracht } = require("./lib/frachty");

// Inicjalizacja Firebase Admin
initializeApp();

// Role czytamy ze WSPÓLNEJ definicji dzielonej z frontem (`roles.shared.json`),
// który po tej samej liście sięga przez `src/utils/roles.js`. Nie wpisywać ról
// na sztywno — rozjazd dwóch list to był bug żyjący miesiącami: `VALID_ROLES`
// nie zawierało `kierowca`, więc nadanie tej roli cicho nie synchronizowało
// Custom Claim. Diagnoza: SESJA-LOG 2026-07-20 (cd. 5).
const VALID_ROLES = require("./roles.shared.json").ROLES.map(r => r.id);

// Link do zdjęcia/CMR wolno wstawić do maila klienta i oddać publicznemu trackerowi TYLKO wtedy,
// gdy prowadzi do Firebase Storage. `driverEvents.photoUrl` może zapisać każdy zalogowany, więc bez
// tego filtra dało się podłożyć dowolny adres (phishing w firmowym mailu). Audyt 2026-12-03, W12.
const HOSTY_PLIKOW = ["firebasestorage.googleapis.com", "storage.googleapis.com"];
function naszPlik(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && (HOSTY_PLIKOW.includes(u.hostname) || u.hostname.endsWith(".firebasestorage.app"));
  } catch { return false; }
}

// Czy kierowca (e-mail z tokena) jest dziś przypisany do auta — to samo kryterium co w aplikacji
// (`assignedDriver` albo otwarty wpis w `driverHistory`).
function kierowcaMaAuto(auto, mail) {
  const m = String(mail || "").toLowerCase();
  return !!auto && !!m && (
    String(auto.assignedDriver || "").toLowerCase() === m
    || (auto.driverHistory || []).some(d => d && !d.to && String(d.email || "").toLowerCase() === m)
  );
}

// ── DANE DLA KONTA KIEROWCY (audyt W1/W2, pakiet 4 etap B, 2026-12-10) ─────────────────────
// Kierowca nie czyta już `frachty` ani `fleet/data` — dostaje kopie bez kwot i bez danych innych
// aut, utrzymywane przez trzy wyzwalacze poniżej. Opis i lista pól: functions/lib/daneKierowcow.js.
const daneKierowcow = require("./lib/daneKierowcow");

exports.kursDlaKierowcy = onDocumentWritten(
  { document: "frachty/{id}", region: "europe-west1" },
  async (event) => {
    const przed = event.data?.before?.exists ? event.data.before.data() : null;
    const po = event.data?.after?.exists ? event.data.after.data() : null;
    try {
      await daneKierowcow.odswiezKurs(getFirestore(), event.params.id, przed, po);
    } catch (e) {
      console.error(`[kursDlaKierowcy] ${event.params.id}:`, e.message);
      await zglosAwarie("kursDlaKierowcy", `Kopia kursu ${event.params.id} dla kierowcy nie została odświeżona: ${e.message}`);
    }
  }
);

exports.autaKierowcowPoFlocie = onDocumentWritten(
  { document: "fleet/data", region: "europe-west1" },
  async (event) => {
    const przed = event.data?.before?.data()?.fleetv2_vehicles || null;
    const po = event.data?.after?.data()?.fleetv2_vehicles || null;
    if (JSON.stringify(przed) === JSON.stringify(po)) return; // zmiana poza pojazdami (kategorie, dokumenty…)
    try {
      const w = await daneKierowcow.odswiezAutaKierowcow(getFirestore());
      if (w.zapisane || w.usuniete) console.log("[autaKierowcowPoFlocie]", JSON.stringify(w));
    } catch (e) {
      console.error("[autaKierowcowPoFlocie]", e.message);
      await zglosAwarie("autaKierowcow", `Dane auta dla kont kierowców nie zostały odświeżone po zmianie floty: ${e.message}`);
    }
  }
);

exports.autaKierowcowPoKoncie = onDocumentWritten(
  { document: "users/{uid}", region: "europe-west1" },
  async (event) => {
    const przed = event.data?.before?.data() || {};
    const po = event.data?.after?.data() || {};
    if (przed.role !== "kierowca" && po.role !== "kierowca") return;
    if (przed.role === po.role && przed.email === po.email) return;
    try {
      await daneKierowcow.odswiezAutaKierowcow(getFirestore());
    } catch (e) {
      console.error("[autaKierowcowPoKoncie]", e.message);
      await zglosAwarie("autaKierowcow", `Dane auta dla kont kierowców nie zostały odświeżone po zmianie konta: ${e.message}`);
    }
  }
);

// ── SYGNAŁ AWARII ZADAŃ W TLE (audyt 2026-12-03, W29) ──────────────────────────────────────
// Zaplanowane maile i zadania kończyły się po cichu: brak klucza, wyjątek albo połknięty błąd
// zostawały wyłącznie w logach funkcji, których nikt nie czyta. Teraz każde zadanie zostawia stan
// w `zadaniaLog/{nazwa}` (ostatni udany bieg, ostatni błąd), a przy błędzie idzie mail do adminów —
// najwyżej jeden na zadanie na 20 h, żeby zadanie padające 3× dziennie nie zasypało skrzynki.
// Kolekcję czyta i pisze tylko backend (klient: reguła domyślna = odmowa).
const escHtml = (t) => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function zglosAwarie(nazwa, opis) {
  const db = getFirestore();
  const teraz = new Date().toISOString();
  const ref = db.doc(`zadaniaLog/${nazwa}`);
  const tresc = String(opis || "nieznany błąd").slice(0, 800);
  let mailowac = true;
  try {
    const st = (await ref.get()).data() || {};
    if (st.ostatniMailKiedy && Date.now() - Date.parse(st.ostatniMailKiedy) < 20 * 3600 * 1000) mailowac = false;
    await ref.set({ ostatniBlad: tresc, ostatniBladKiedy: teraz, bledowZRzedu: (Number(st.bledowZRzedu) || 0) + 1 }, { merge: true });
  } catch (e) { console.error(`zglosAwarie [${nazwa}]: zapis stanu nieudany:`, e.message); }
  if (!mailowac) return;
  try {
    const cfg = (await db.doc("config/email").get()).data() || {};
    const apiKey = cfg.resendApiKey || cfg.sendgridApiKey;
    if (!apiKey) { console.error(`zglosAwarie [${nazwa}]: brak klucza API email — mail o awarii nie wyjdzie`); return; }
    const adminiSnap = await db.collection("users").where("role", "==", "admin").get();
    const admini = [...new Set(adminiSnap.docs.map(d => String(d.data().email || "").trim().toLowerCase()).filter(Boolean))];
    if (!admini.length) { console.error(`zglosAwarie [${nazwa}]: brak adminów z e-mailem`); return; }
    const from = cfg.senderEmail || "flotaVBS@fleetstat.pl";
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111827">
      <p><b>FleetStat: zadanie w tle nie wykonało się poprawnie.</b></p>
      <p>Zadanie: <b>${escHtml(nazwa)}</b><br>Kiedy (UTC): ${escHtml(teraz.slice(0, 16).replace("T", " "))}<br>Opis: ${escHtml(tresc)}</p>
      <p style="color:#6b7280;font-size:12px">Kolejny mail o tym samym zadaniu najwcześniej za 20 godzin. Stan zadań: kolekcja <code>zadaniaLog</code>.</p>
    </div>`;
    await sendEmailsResend(apiKey, admini.map(to => ({ from, to: [to], subject: `⚠️ FleetStat: błąd zadania „${nazwa}”`, html })));
    await ref.set({ ostatniMailKiedy: teraz }, { merge: true });
    console.log(`zglosAwarie [${nazwa}]: mail do ${admini.length} adminów`);
  } catch (e) { console.error(`zglosAwarie [${nazwa}]: mail nieudany:`, e.message); }
}

// Opakowanie zadania w tle. `fn` może zwrócić `{ blad }` albo `{ success:false, error }` — to też awaria.
// „Brak odbiorców” awarią nie jest: lista odbiorców bywa celowo pusta.
async function zadanieWTle(nazwa, fn) {
  try {
    const w = await fn();
    const blad = w && (w.blad || (w.success === false && w.error));
    if (blad && !/brak odbiorc/i.test(String(blad))) { await zglosAwarie(nazwa, blad); return w; }
    try { await getFirestore().doc(`zadaniaLog/${nazwa}`).set({ ostatniOkKiedy: new Date().toISOString(), bledowZRzedu: 0 }, { merge: true }); }
    catch (e) { console.warn(`zadanieWTle [${nazwa}]: zapis stanu nieudany:`, e.message); }
    return w;
  } catch (e) {
    console.error(`${nazwa}:`, e);
    await zglosAwarie(nazwa, e?.message || String(e));
    return null;
  }
}

// ═══════════════════════════════════════════════════════════════
// 1. FIRESTORE TRIGGER — synchronizuje rolę z Custom Claims
//    Kiedy admin zmieni pole "role" w /users/{uid},
//    ta funkcja automatycznie aktualizuje Custom Claim.
// ═══════════════════════════════════════════════════════════════
exports.onRoleChange = onDocumentWritten(
  { document: "users/{uid}", region: "europe-west1" },
  async (event) => {
    const uid = event.params.uid;
    const before = event.data?.before?.data();
    const after = event.data?.after?.data();
    const beforeRole = before?.role || null;
    const afterRole = after?.role || null;

    // Audit log: każda zmiana roli zapisana (kto/kiedy/co). Pominę jeśli rola się nie zmieniła.
    // `auditRef` trzymamy, bo przy sprzątaniu duplikatu dopiszemy do tego wpisu notkę —
    // inaczej usunięcie sieroty zostawia w logu ślad nie do odróżnienia od ODEBRANIA roli.
    let auditRef = null;
    if (beforeRole !== afterRole) {
      try {
        auditRef = await getFirestore().collection("auditLog").add({
          action: "role_change",
          ts: new Date().toISOString(),
          targetUid: uid,
          targetEmail: after?.email || before?.email || null,
          before: beforeRole,
          after: afterRole,
          source: "onRoleChange_trigger",
        });
      } catch (e) {
        console.warn(`auditLog write failed for ${uid}:`, e.message);
      }
    }

    // Dokument usunięty — usuń claims
    if (!after) {
      try {
        await getAuth().setCustomUserClaims(uid, { role: null });
        console.log(`Claims usunięte dla ${uid}`);
      } catch (e) {
        // Skasowany dokument mógł stać pod LOSOWYM ID (sierota po założeniu konta
        // z wyprzedzeniem) — wtedy nie ma żadnego konta Auth, któremu odebrać
        // uprawnienia, i to nie jest błąd. Bez tego rozróżnienia sprzątanie
        // duplikatu zostawiało w logach `console.error`.
        if (e.code === "auth/user-not-found") {
          console.log(`Usunięto users/${uid} — to nie jest UID żadnego konta, brak claims do odebrania.`);
          // Prostujemy wpis w audycie: to nie było odebranie roli, tylko sprzątnięcie
          // dokumentu, który nigdy nie wskazywał na konto.
          if (auditRef) {
            try {
              await auditRef.update({
                note: "dokument nie był UID-em żadnego konta — sprzątnięcie duplikatu, nie odebranie roli",
                noRealAccount: true,
              });
            } catch (err) {
              console.warn(`Nie udało się dopisać notki do audytu ${auditRef.id}:`, err.message);
            }
          }
        } else {
          console.error(`Błąd usuwania claims dla ${uid}:`, e);
        }
      }
      return;
    }

    const newRole = after.role;

    // Walidacja roli
    if (!newRole || !VALID_ROLES.includes(newRole)) {
      console.warn(`Nieprawidłowa rola "${newRole}" dla ${uid}`);
      return;
    }

    // Dokument `users` bywa zakładany Z WYPRZEDZENIEM pod LOSOWYM ID — admin tworzy
    // kierowcę, zanim ten pierwszy raz się zaloguje. Wtedy ID dokumentu NIE jest
    // UID-em, `getUser` leci wyjątkiem i przed tą obsługą rola takiego dokumentu
    // NIGDY nie trafiała do Custom Claims: każda jej zmiana była cichym no-opem.
    // Drugi problem: po pierwszym logowaniu klient kopiuje dokument na UID, ale nie
    // potrafi skasować starego (`firestore.rules` daje `delete` tylko adminowi, a
    // wywołanie siedzi w try{}catch{}), więc zostaje duplikat wyglądający jak żywy
    // wiersz w panelu Użytkowników. Diagnoza: SESJA-LOG 2026-10-20 (konto Mykoły).
    let userRecord;
    try {
      userRecord = await getAuth().getUser(uid);
    } catch (e) {
      if (e.code !== "auth/user-not-found") {
        console.error(`Błąd odczytu konta ${uid}:`, e);
        return;
      }
      const email = after.email;
      if (!email) {
        console.warn(`users/${uid} nie jest UID-em i nie ma e-maila — nie wiadomo, komu nadać rolę.`);
        return;
      }
      let realUser;
      try {
        realUser = await getAuth().getUserByEmail(email);
      } catch {
        // Normalny stan dokumentu założonego z wyprzedzeniem: konta Auth jeszcze nie ma.
        console.log(`users/${uid} (${email}) czeka na konto Auth — rola pojedzie, gdy ono powstanie.`);
        return;
      }
      // Konto istnieje, tylko pod innym UID-em — domykamy migrację za klienta.
      const realRef = getFirestore().doc(`users/${realUser.uid}`);
      try {
        if ((await realRef.get()).exists) {
          // Dokument na UID jest źródłem prawdy. Roli z sieroty NIE przepisujemy —
          // nadpisalibyśmy nią rolę ustawioną pod prawdziwym UID-em. Tu tylko sprzątamy.
          await getFirestore().doc(`users/${uid}`).delete();
          console.log(`🧹 Usunięto duplikat users/${uid} — źródłem prawdy jest users/${realUser.uid}.`);
        } else {
          await realRef.set({ ...after, email, migratedFrom: uid, migratedAt: new Date().toISOString() });
          await getFirestore().doc(`users/${uid}`).delete();
          console.log(`🔀 users/${uid} → users/${realUser.uid} (rola ${newRole}); claim ustawi trigger tego zapisu.`);
        }
      } catch (err) {
        console.error(`Błąd domykania migracji users/${uid} → ${realUser.uid}:`, err);
      }
      return;
    }

    // PIERWSZE LOGOWANIE konta założonego z wyprzedzeniem (audyt 2026-12-03, K1).
    // Od tej daty klient może utworzyć własny `users/{uid}` WYŁĄCZNIE z rolą `podglad` (firestore.rules) —
    // wcześniej mógł wpisać dowolną, także `admin`, a ten trigger posłusznie nadawał claim. Dlatego rolę
    // z dokumentu przygotowanego przez admina pod losowym ID przenosimy TUTAJ, po stronie serwera:
    // przy utworzeniu dokumentu pod prawdziwym UID-em szukamy sieroty z tym samym e-mailem. E-mail bierzemy
    // z konta Auth (nie z dokumentu — ten pisze klient), a sierotą jest tylko dokument, którego ID nie jest
    // UID-em żadnego konta, więc nikt nie „adoptuje" cudzego prawdziwego profilu.
    if (!before && userRecord.email) {
      try {
        const mail = userRecord.email.toLowerCase();
        const wszyscy = await getFirestore().collection("users").get();
        for (const d of wszyscy.docs) {
          if (d.id === uid) continue;
          const dd = d.data() || {};
          if (String(dd.email || "").toLowerCase() !== mail) continue;
          if (!dd.role || !VALID_ROLES.includes(dd.role)) continue;
          let toKonto = true;
          try { await getAuth().getUser(d.id); }
          catch (err) { if (err.code === "auth/user-not-found") toKonto = false; else throw err; }
          if (toKonto) continue;
          await getFirestore().doc(`users/${uid}`).set({
            ...dd, email: userRecord.email, migratedFrom: d.id, migratedAt: new Date().toISOString(),
          });
          await d.ref.delete();
          console.log(`🔀 users/${d.id} → users/${uid} (rola ${dd.role}) przy pierwszym logowaniu; claim ustawi trigger tego zapisu.`);
          return;
        }
      } catch (err) {
        // Nie idziemy dalej: nadanie teraz claimu `podglad` mogłoby nadpisać wyższą rolę, którą konto
        // już ma w tokenie. Zostaje stan sprzed zapisu; kolejny zapis dokumentu ponowi próbę.
        console.error(`Błąd przejmowania dokumentu założonego z wyprzedzeniem dla ${uid}:`, err);
        return;
      }
    }

    // Sprawdź czy claim się zmienił (unikaj pętli)
    try {
      const currentClaim = userRecord.customClaims?.role;

      if (currentClaim === newRole) {
        console.log(`Rola ${newRole} dla ${uid} już ustawiona, pomijam.`);
        return;
      }

      // Ustaw Custom Claim
      await getAuth().setCustomUserClaims(uid, {
        ...userRecord.customClaims,
        role: newRole,
      });

      // Zapisz timestamp wymuszający odświeżenie tokena po stronie klienta
      await getFirestore().doc(`users/${uid}`).update({
        claimsUpdatedAt: new Date().toISOString(),
      });

      console.log(`✅ Custom Claim ustawiony: ${uid} → ${newRole}`);
    } catch (e) {
      console.error(`Błąd ustawiania claims dla ${uid}:`, e);
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// 2. CALLABLE FUNCTION — admin ustawia rolę przez API
//    Użycie z klienta: const setRole = httpsCallable(functions, "setUserRole");
//    await setRole({ uid: "abc123", role: "dyspozytor" });
// ═══════════════════════════════════════════════════════════════
exports.setUserRole = onCall(
  { region: "europe-west1" },
  async (request) => {
    // Sprawdź czy wywołujący jest adminem
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Musisz być zalogowany.");
    }

    const callerRole = request.auth.token.role;
    if (callerRole !== "admin") {
      throw new HttpsError("permission-denied", "Tylko admin może zmieniać role.");
    }

    const { uid, role } = request.data;

    if (!uid || !role) {
      throw new HttpsError("invalid-argument", "Wymagane: uid i role.");
    }

    if (!VALID_ROLES.includes(role)) {
      throw new HttpsError("invalid-argument", `Nieprawidłowa rola. Dozwolone: ${VALID_ROLES.join(", ")}`);
    }

    // Nie pozwól adminowi usunąć sobie admina
    if (uid === request.auth.uid && role !== "admin") {
      throw new HttpsError("failed-precondition", "Nie możesz odebrać sobie roli admin.");
    }

    try {
      // Ustaw Custom Claim
      const userRecord = await getAuth().getUser(uid);
      await getAuth().setCustomUserClaims(uid, {
        ...userRecord.customClaims,
        role: role,
      });

      // Zaktualizuj też Firestore (żeby UI widział natychmiast)
      await getFirestore().doc(`users/${uid}`).set(
        { role: role, claimsUpdatedAt: new Date().toISOString() },
        { merge: true }
      );

      console.log(`✅ Admin ${request.auth.uid} zmienił rolę ${uid} → ${role}`);
      return { success: true, message: `Rola zmieniona na ${role}` };
    } catch (e) {
      console.error("Błąd setUserRole:", e);
      throw new HttpsError("internal", "Błąd zmiany roli.");
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// 2b. CALLABLE — admin dodaje kierowcę po emailu
//     Szuka UID w Firebase Auth, ustawia rolę kierowca + tworzy/aktualizuje Firestore
// ═══════════════════════════════════════════════════════════════
exports.addDriverByEmail = onCall(
  { region: "europe-west1" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz być zalogowany.");
    const callerRole = request.auth.token.role;
    if (callerRole !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");

    const { email, displayName } = request.data;
    if (!email) throw new HttpsError("invalid-argument", "Wymagany email.");

    try {
      // Szukaj użytkownika w Firebase Auth po emailu
      let userRecord;
      try {
        userRecord = await getAuth().getUserByEmail(email.trim().toLowerCase());
      } catch (e) {
        // Użytkownik nie istnieje w Auth — zwróć błąd
        throw new HttpsError("not-found", `Konto ${email} nie istnieje w Firebase Auth. Najpierw załóż konto w konsoli Firebase.`);
      }

      const uid = userRecord.uid;

      // Ustaw Custom Claims
      await getAuth().setCustomUserClaims(uid, {
        ...userRecord.customClaims,
        role: "kierowca",
      });

      // Utwórz/aktualizuj dokument w Firestore
      await getFirestore().doc(`users/${uid}`).set({
        email: email.trim().toLowerCase(),
        role: "kierowca",
        displayName: displayName || userRecord.displayName || email.split("@")[0],
        claimsUpdatedAt: new Date().toISOString(),
      }, { merge: true });

      console.log(`✅ Admin ${request.auth.uid} dodał kierowcę: ${email} (uid: ${uid})`);
      return { success: true, uid, email, displayName: displayName || userRecord.displayName || email.split("@")[0] };
    } catch (e) {
      if (e.code) throw e; // re-throw HttpsError
      console.error("Błąd addDriverByEmail:", e);
      throw new HttpsError("internal", "Błąd dodawania kierowcy.");
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// 3. SCHEDULED — wysyłka emaili ze statusami pojazdów
//    3x dziennie: 8:00, 14:00, 20:00 (Europe/Warsaw)
//    Odbiorcy z kolekcji Firestore: emailRecipients
// ═══════════════════════════════════════════════════════════════
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onRequest }  = require("firebase-functions/v2/https");
// Resend REST API — wysyłka email (zastąpiło @sendgrid/mail; trial SendGrid wygasł
// 1.06.2026 → wszystkie wysyłki 401 Unauthorized). Node 20 ma globalny fetch.
// Batch endpoint: 1..100 wiadomości jednym żądaniem, każda z własnym `to`
// (odbiorcy nie widzą się nawzajem — jak stare sgMail.sendMultiple).
async function sendEmailsResend(apiKey, messages) {
  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(messages),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`Resend ${res.status}: ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : {};
}

// Helper: pobierz dziś w formacie YYYY-MM-DD (Warsaw timezone)
function getTodayISO() {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Warsaw" });
}

// Helper: formatuj datę po polsku
function fmtDate(d) {
  if (!d) return "—";
  return new Date(d + "T00:00:00").toLocaleDateString("pl-PL", {
    day: "numeric", month: "long", timeZone: "Europe/Warsaw"
  });
}

// Helper: generuj HTML emaila
// Status rozładunku — parytet z frontendem (src/utils/frachtStatus.js computeFrachtStatus).
// CommonJS CF nie importuje ESM utila → port inline. Hierarchia: statusRozladunkuManual
// (admin override) > statusRozladunku legacy > najnowszy driverEvent rozladowano (nie
// cofnięty) > w_trasie. Bez tego email czytał tylko puste `statusRozladunku` → auta
// rozładowane (ręcznie lub przez kierowcę) pokazywały się błędnie jako "W trasie".
function isFrachtRozladowanyCF(fracht, events = []) {
  if (!fracht) return false;
  if (fracht.statusRozladunkuManual) return fracht.statusRozladunkuManual === "rozladowano";
  if (fracht.statusRozladunku === "rozladowano") return true;
  if (Array.isArray(events) && events.length > 0) {
    const roz = events
      .filter(e => e && (e.type === "rozladowano" || e.type === "cofnij_rozladowano"))
      .sort((a, b) => (b.ts || "").localeCompare(a.ts || ""));
    if (roz.length > 0 && roz[0].type === "rozladowano") return true;
  }
  return false;
}

function buildEmailHTML(vehicles, frachtyList, pauzyList, eventsByFracht = {}) {
  const todayISO = getTodayISO();

  // Oblicz statusy osobno, żeby mieć dostęp do danych w podsumowaniu
  const vehicleData = vehicles.filter(v => !v.archived).map(v => {
    const driverName = (v.driverHistory || []).find(d => !d.to)?.name || "—";
    const vFrachty = frachtyList
      .filter(r => r.vehicleId === v.id && r.dataZaladunku)
      .sort((a, b) => (b.dataZaladunku || "").localeCompare(a.dataZaladunku || ""));

    // Aktywny fracht — w trasie
    const activeF = vFrachty.find(r => {
      if (!r.dataZaladunku || !r.dataRozladunku) return false;
      if (isFrachtRozladowanyCF(r, eventsByFracht[r.id])) return false;
      return r.dataZaladunku <= todayISO && todayISO <= r.dataRozladunku;
    });

    // Następny fracht (przyszły załadunek)
    const nextF = vFrachty
      .filter(r => r.dataZaladunku && r.dataZaladunku > todayISO && !isFrachtRozladowanyCF(r, eventsByFracht[r.id]))
      .sort((a, b) => a.dataZaladunku.localeCompare(b.dataZaladunku))[0] || null;

    // Ostatni rozładowany fracht
    const lastDoneF = vFrachty
      .filter(r => isFrachtRozladowanyCF(r, eventsByFracht[r.id]) || (r.dataRozladunku && r.dataRozladunku < todayISO))
      .sort((a, b) => (b.dataRozladunku || "").localeCompare(a.dataRozladunku || ""))[0] || null;

    // Aktywna pauza
    const vehiclePauza = pauzyList.find(p =>
      p.vehicleId === v.id &&
      p.status !== "jazda" &&
      p.start <= todayISO &&
      p.end >= todayISO
    );

    // Pauza zaplanowana w przyszłości (najwcześniejsza)
    const futurePauza = pauzyList
      .filter(p => p.vehicleId === v.id && p.status !== "jazda" && p.start > todayISO)
      .sort((a, b) => a.start.localeCompare(b.start))[0] || null;

    // Smart baza — kierowca rozładował się + ma zaplanowaną bazę → JEST już na bazie
    // (logika z UI commit 3c7392a). Tylko dla status="baza" (pauza9/11/24/45 to konkretne odpoczynki).
    const isCurrentlyAtBaza = !vehiclePauza
      && futurePauza?.status === "baza"
      && lastDoneF?.dataRozladunku && lastDoneF.dataRozladunku <= todayISO
      && (!nextF || futurePauza.start <= nextF.dataZaladunku);

    // Info o pojeździe — typ, wymiary, wyposażenie
    const hasWinda = (v.equipment || []).includes("winda");
    const hasPrzyczepa = v.plate2 && v.plate2.trim() !== "";
    const typeLabel = hasPrzyczepa ? `${v.type || "Bus"} + Przyczepa` : (v.type || "");
    const dims = v.dimensions || "";
    const dims2 = v.dimensions2 || "";
    const dimsLabel = hasPrzyczepa && dims && dims2
      ? `${dims} + ${dims2}`
      : dims;
    const vehicleInfo = [typeLabel, dimsLabel, hasWinda ? "Winda" : ""].filter(Boolean).join(" · ");
    const plate2 = v.plate2 ? ` + ${v.plate2}` : "";

    let statusText = "";
    let statusColor = "#d97706";
    let statusBg = "#fffbeb";
    let statusType = "wolny";
    let details = "";

    // Etykieta ostatniego rozładunku w ciągu R1..R5 (patrz getMaxRouteIndex).
    // Wcześniej lista urywała się na `dokod3` → auta z 4-5 stopami pokazywały zły cel.
    const lastDokod = (f) => {
      let out = null;
      for (let i = 1; i <= 5; i++) {
        const sfx = i === 1 ? "" : String(i);
        const kod = [f[`dokodPocztowy${sfx}`], f[`dokodMiasto${sfx}`]].filter(s => s && String(s).trim()).join(" ").trim()
          || (f[`dokod${sfx}`] || "").trim();
        if (kod) out = kod;
      }
      return out;
    };

    if (activeF) {
      statusText = "🚛 W trasie";
      statusColor = "#15803d";
      statusBg = "#f0fdf4";
      statusType = "trasa";
      // Pokaż OSTATNI rozładunek w ciągu (jeśli po aktywnym jest nextF — tam auto jedzie na końcu)
      const pendingFrachty = vFrachty
        .filter(r => !isFrachtRozladowanyCF(r, eventsByFracht[r.id]) && r.dataRozladunku && r.dataRozladunku >= todayISO)
        .sort((a, b) => (b.dataRozladunku || "").localeCompare(a.dataRozladunku || ""));
      const lastPending = pendingFrachty[0] || activeF;
      const rozlKod = lastDokod(lastPending) || "—";
      const rozlDate = lastPending.dataRozladunku ? fmtDate(lastPending.dataRozladunku) : "";
      details = rozlDate ? `${rozlKod} · ${rozlDate}` : rozlKod;
    } else if (vehiclePauza || isCurrentlyAtBaza) {
      // Smart baza: gdy auto rozładowane + ma future pauzę baza, traktuj jako pauzę aktywną
      const effectivePauza = vehiclePauza || futurePauza;
      const pauzaLabels = { pauza9: "Pauza 9h", pauza11: "Pauza 11h", pauza24: "Pauza 24h", pauza45: "Pauza 45h", pauzaInne: "Pauza", baza: "Baza" };
      statusText = effectivePauza.status === "baza" ? "🏠 Baza" : `⏸️ ${pauzaLabels[effectivePauza.status] || "Pauza"}`;
      statusColor = effectivePauza.status === "baza" ? "#0369a1" : "#9333ea";
      statusBg = effectivePauza.status === "baza" ? "#f0f9ff" : "#faf5ff";
      statusType = "pauza";
      const BAZA_KOD = "PL 25-611 Kielce";
      // Dla statusu "baza" → kod bazy; dla pauzy w trasie → ostatni kod rozładunku
      let locationKod = BAZA_KOD;
      if (effectivePauza.status !== "baza") {
        // Weź kod z ostatniego rozładowanego frachtu (tam kierowca faktycznie stoi)
        const refF = lastDoneF || activeF;
        if (refF) {
          locationKod = lastDokod(refF) || BAZA_KOD;
        }
      }
      details = `Dostępny od: ${fmtDate(effectivePauza.end)} · ${locationKod}`;
    } else if (nextF) {
      // Załadunek zaplanowany = traktuj jako "W trasie" (auto nie jest dostępne)
      statusText = "🚛 W trasie";
      statusColor = "#15803d";
      statusBg = "#f0fdf4";
      statusType = "trasa";
      // Pokaż OSTATNI rozładunek z przyszłych frachtów (tam auto jedzie na końcu)
      const futureFrachty = vFrachty
        .filter(r => !isFrachtRozladowanyCF(r, eventsByFracht[r.id]) && r.dataRozladunku && r.dataRozladunku >= todayISO)
        .sort((a, b) => (b.dataRozladunku || "").localeCompare(a.dataRozladunku || ""));
      const lastFuture = futureFrachty[0] || nextF;
      const nextKod = lastDokod(lastFuture) || "—";
      const nextDate = lastFuture.dataRozladunku ? fmtDate(lastFuture.dataRozladunku) : "";
      details = nextDate ? `${nextKod} · ${nextDate}` : nextKod;
    } else {
      const daysSince = lastDoneF
        ? Math.round((new Date(todayISO + "T00:00:00").getTime() - new Date(lastDoneF.dataRozladunku + "T00:00:00").getTime()) / 86400000)
        : null;
      statusText = `🔴 DO PODJĘCIA${daysSince ? ` · ${daysSince}d` : ""}`;
      statusColor = "#dc2626";
      statusBg = "#fef2f2";
      statusType = "wolny";
      // Pokaż ostatni kod rozładunku + datę rozładunku
      const lastKod = lastDoneF
        ? (lastDokod(lastDoneF) || "—")
        : "—";
      const lastDate = lastDoneF?.dataRozladunku ? fmtDate(lastDoneF.dataRozladunku) : "";
      details = lastDoneF ? (lastDate ? `${lastKod} · ${lastDate}` : lastKod) : "Brak frachtów";
    }

    return { v, driverName, vehicleInfo, plate2, statusText, statusColor, statusBg, statusType, details };
  });

  // Filtruj: ukryj pojazdy "wolny" powyżej 30 dni
  const INACTIVE_DAYS = 30;
  const activeVehicles = vehicleData.filter(d => {
    if (d.statusType !== "wolny") return true;
    // Sprawdź ile dni wolny
    const match = d.statusText.match(/(\d+)d/);
    const days = match ? parseInt(match[1]) : 0;
    return days < INACTIVE_DAYS;
  });

  // Sortuj: DO PODJĘCIA (wolny) na górze → W trasie → Pauza/Baza
  const order = { wolny: 0, trasa: 1, pauza: 2 };
  activeVehicles.sort((a, b) => (order[a.statusType] ?? 9) - (order[b.statusType] ?? 9));

  // Layout kartowy (mobile-friendly): 1 wiersz per pojazd, w środku nazwa + plakietka + detale.
  // Rezygnujemy z tabeli 3-kolumnowej bo na iPhone łamała kolumny i plakietka nachodziła na tekst.
  const rows = activeVehicles.map(({ v, vehicleInfo, plate2, statusText, statusColor, statusBg, details }) => {
    return `
      <tr>
        <td style="padding:16px 24px;border-bottom:1px solid #f0f0f2;">
          <div style="font-size:15px;font-weight:700;color:#1d1d1f;line-height:1.35;margin-bottom:6px;word-break:break-word;">
            ${vehicleInfo || v.type || "—"}
          </div>
          <div style="font-size:13px;color:#6e6e73;line-height:1.45;word-break:break-word;">
            <span style="display:inline-block;padding:3px 10px;border-radius:20px;font-size:11px;font-weight:600;color:${statusColor};background:${statusBg};white-space:nowrap;vertical-align:middle;margin-right:8px;">
              ${statusText}
            </span>
            ${details}
          </div>
        </td>
      </tr>`;
  });

  const timeStr = new Date().toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw" });
  const dateStr = new Date().toLocaleDateString("pl-PL", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Warsaw" });

  return `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin:0;padding:28px 14px;background:#f5f5f7;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:18px;overflow:hidden;border:1px solid #ececed;box-shadow:0 10px 30px rgba(0,0,0,0.06),0 2px 6px rgba(0,0,0,0.04);">

    <!-- LOGO VBS -->
    <div style="text-align:center;padding:26px 20px 0 20px;">
      <img src="https://fleetstat.pl/vbs-logo.png" alt="VBS Transport" style="max-width:170px;height:auto;display:inline-block;">
    </div>

    <!-- HEADER -->
    <div style="padding:22px 36px 26px;margin-top:16px;text-align:center;border-top:1px solid #f0f0f2;border-bottom:1px solid #f0f0f2;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;margin:0 auto;">
        <tr>
          <td style="vertical-align:middle;padding-right:18px;">
            <img src="https://fleetstat.pl/logodologowania.png" alt="FleetStat" width="140" style="display:block;width:140px;height:auto;">
          </td>
          <td style="vertical-align:middle;padding-left:18px;border-left:2px solid #e5e7eb;font-size:19px;font-weight:700;color:#1d1d1f;">Status floty</td>
        </tr>
      </table>
      <p style="margin:16px 0 0;font-size:13px;color:#86868b;">${dateStr} · ${timeStr}</p>
    </div>

    <!-- PODSUMOWANIE -->
    <div style="padding:16px 32px;text-align:center;background:#fafafa;border-bottom:1px solid #f0f0f2;">
      <span style="font-size:13px;color:#6e6e73;">
        W trasie: <strong style="color:#1d1d1f;">${activeVehicles.filter(d => d.statusType === "trasa").length}</strong> &nbsp;·&nbsp;
        Pauza/Baza: <strong style="color:#1d1d1f;">${activeVehicles.filter(d => d.statusType === "pauza").length}</strong>
      </span>
    </div>

    <!-- LISTA POJAZDÓW -->
    <table style="width:100%;border-collapse:collapse;">
      <tbody>
        ${rows.join("")}
      </tbody>
    </table>

    <!-- FOOTER -->
    <div style="padding:18px 32px;background:#fafafa;text-align:center;border-top:1px solid #f0f0f2;">
      <p style="margin:0;font-size:11px;color:#86868b;">
        Wygenerowano automatycznie przez <a href="https://fleetstat.pl" style="color:#0071e3;text-decoration:none;">FleetStat</a>
      </p>
    </div>
  </div>
</body>
</html>`;
}

// Główna funkcja wysyłki emaili
async function sendFleetStatusEmail() {
  const db = getFirestore();

  // 1. Pobierz klucz API email z konfiguracji (Resend; klucz re_... trzymany w polu
  //    sendgridApiKey dla zgodności z istniejącym panelem, resendApiKey opcjonalnie).
  const configSnap = await db.doc("config/email").get();
  const config = configSnap.exists ? configSnap.data() : {};
  const apiKey = config.resendApiKey || config.sendgridApiKey;
  if (!apiKey) {
    console.error("Brak klucza API email w config/email");
    return { success: false, error: "Brak konfiguracji email" };
  }

  // 2. Pobierz aktywnych odbiorców
  const recipientsSnap = await db.collection("emailRecipients").where("active", "==", true).get();
  if (recipientsSnap.empty) {
    console.log("Brak aktywnych odbiorców emaili");
    return { success: false, error: "Brak odbiorców" };
  }
  const recipients = recipientsSnap.docs.map(d => d.data().email);

  // 3. Pobierz dane floty
  const fleetSnap = await db.doc("fleet/data").get();
  if (!fleetSnap.exists) {
    console.error("Brak danych floty");
    return { success: false, error: "Brak danych floty" };
  }
  const fleetData = fleetSnap.data();
  const vehicles = fleetData.fleetv2_vehicles || [];
  const frachtyList = await pobierzFrachty(db);

  // 4. Pobierz pauzy
  const pauzySnap = await db.collection("pauzy").get();
  const pauzyList = pauzySnap.docs.map(d => ({ id: d.id, ...d.data() }));

  // 4b. Pobierz driverEvents → status rozładunku (parytet z frontendem). Email nie może
  //     polegać tylko na statusRozladunkuManual — trasy zamknięte przez kierowcę mają
  //     status wyłącznie w eventach. Grupuj per frachtId (kolekcja mała, ~250 dok.).
  const eventsSnap = await db.collection("driverEvents").get();
  const eventsByFracht = {};
  eventsSnap.docs.forEach(d => {
    const e = d.data();
    if (!e.frachtId) return;
    (eventsByFracht[e.frachtId] = eventsByFracht[e.frachtId] || []).push(e);
  });

  // 5. Generuj HTML
  const html = buildEmailHTML(vehicles, frachtyList, pauzyList, eventsByFracht);

  const todayPL = new Date().toLocaleDateString("pl-PL", {
    day: "numeric", month: "long", timeZone: "Europe/Warsaw"
  });
  const timeStr = new Date().toLocaleTimeString("pl-PL", {
    hour: "2-digit", minute: "2-digit", timeZone: "Europe/Warsaw"
  });

  // 6. Wyślij
  try {
    const from = config.senderEmail || "flotaVBS@fleetstat.pl";
    const subject = `🚛 FleetStat — Status floty · ${todayPL} · ${timeStr}`;
    // Osobny mail na każdego odbiorcę (batch) — odbiorcy nie widzą się nawzajem.
    await sendEmailsResend(apiKey, recipients.map(r => ({ from, to: [r], subject, html })));
    console.log(`✅ Email wysłany do ${recipients.length} odbiorców: ${recipients.join(", ")}`);

    // 7. Zapisz log wysyłki
    await db.collection("emailLogs").add({
      sentAt: new Date().toISOString(),
      recipients: recipients,
      vehicleCount: vehicles.length,
      status: "sent",
    });

    return { success: true, recipients: recipients.length };
  } catch (e) {
    console.error("Błąd wysyłki email:", e);
    await db.collection("emailLogs").add({
      sentAt: new Date().toISOString(),
      recipients: recipients,
      status: "error",
      error: e.message,
    });
    return { success: false, error: e.message };
  }
}

// ═══════════════════════════════════════════════════════════════
// 3b. „DO ZROBIENIA NA BAZIE" — maile o zadaniach przy autach (kolekcja `zadaniaAuta`).
//     Treść i dobór odbiorców: lib/zadaniaAuta.js. Reguły (user, 20.11.2026): od razu po dodaniu,
//     od razu po zmianie terminu, codziennie 7:00 pon–pt aż do odhaczenia.
// ═══════════════════════════════════════════════════════════════
const zadaniaMail = require("./lib/zadaniaAuta");

async function zadaniaKontekst() {
  const db = getFirestore();
  const cfg = (await db.doc("config/email").get()).data() || {};
  const apiKey = cfg.resendApiKey || cfg.sendgridApiKey;
  const usersSnap = await db.collection("users").where("role", "in", ["admin", "dyspozytor"]).get();
  const biuro = new Set(usersSnap.docs.map(d => String(d.data().email || "").trim().toLowerCase()).filter(Boolean));
  return { db, apiKey, from: cfg.senderEmail || "flotaVBS@fleetstat.pl", biuro };
}

async function zadaniaWyslij(ctx, doKogo, mail, opis) {
  if (!ctx.apiKey) { console.error(`zadaniaAuta [${opis}]: brak klucza API email w config/email`); return; }
  if (!doKogo.length) { console.log(`zadaniaAuta [${opis}]: brak odbiorców — nic nie wysyłam`); return; }
  await sendEmailsResend(ctx.apiKey, doKogo.map(to => ({ from: ctx.from, to: [to], subject: mail.subject, html: mail.html })));
  console.log(`✅ zadaniaAuta [${opis}]: wysłano do ${doKogo.join(", ")}`);
}

exports.zadanieAutaDodane = onDocumentCreated(
  { document: "zadaniaAuta/{zadanieId}", region: "europe-west1" },
  async (event) => {
    const z = event.data?.data();
    if (!z || z.status !== "otwarte") return;
    const ctx = await zadaniaKontekst();
    await zadaniaWyslij(ctx, zadaniaMail.odbiorcy(z, ctx.biuro), zadaniaMail.mailNowe(z, getTodayISO()), `nowe ${event.params.zadanieId}`);
  }
);

exports.zadanieAutaZmienione = onDocumentUpdated(
  { document: "zadaniaAuta/{zadanieId}", region: "europe-west1" },
  async (event) => {
    const przed = event.data?.before?.data(), po = event.data?.after?.data();
    if (!przed || !po || po.status !== "otwarte" || (przed.termin || "") === (po.termin || "")) return;
    const zmiana = zadaniaMail.ostatniaZmianaTerminu(po) || { z: przed.termin || "", na: po.termin || "", kto: po.updatedBy || "", powod: "" };
    const ctx = await zadaniaKontekst();
    await zadaniaWyslij(ctx, zadaniaMail.odbiorcy(po, ctx.biuro), zadaniaMail.mailTermin(po, zmiana, getTodayISO()), `termin ${event.params.zadanieId}`);
  }
);

async function zadaniaPoranne() {
  const ctx = await zadaniaKontekst();
  const snap = await ctx.db.collection("zadaniaAuta").where("status", "==", "otwarte").get();
  const maile = zadaniaMail.mailePoranne(snap.docs.map(d => d.data()), ctx.biuro, getTodayISO());
  const adresy = Object.keys(maile);
  if (!ctx.apiKey) { console.error("zadaniaAuta [poranne]: brak klucza API email w config/email"); return { wyslano: 0, blad: "brak klucza" }; }
  if (!adresy.length) { console.log(`zadaniaAuta [poranne]: ${snap.size} otwartych, nikt do powiadomienia`); return { wyslano: 0, otwarte: snap.size }; }
  await sendEmailsResend(ctx.apiKey, adresy.map(to => ({ from: ctx.from, to: [to], subject: maile[to].subject, html: maile[to].html })));
  console.log(`✅ zadaniaAuta [poranne]: ${snap.size} otwartych → ${adresy.join(", ")}`);
  return { wyslano: adresy.length, otwarte: snap.size };
}

exports.zadaniaAutaPoranne = onSchedule(
  { schedule: "0 7 * * 1-5", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => { await zadanieWTle("zadaniaAutaPoranne", zadaniaPoranne); }
);

// ── Terminy aut: przypomnienie mailem w poniedziałki i czwartki 7:00 (user, 23.11.2026) ──
// Odbiorcy: wszystkie konta biura (admin + dyspozytor), bez kont pomijanych w powiadomieniach.
// Treść: co jest PO TERMINIE i czemu termin SIĘ ZBLIŻA (30 dni przed). Gdy nie ma nic — mail nie wychodzi.
const terminyFloty = require("./lib/terminyFloty");

async function terminyFlotyWyslij() {
  const ctx = await zadaniaKontekst();
  const dzis = getTodayISO();
  const fleet = (await ctx.db.doc("fleet/data").get()).data() || {};
  const pojazdy = fleet.fleetv2_vehicles || [];
  // Dokumenty firmowe (XII.2026): terminy z panelu „Dok. firmowe” — sama nazwa, kontrahent i data.
  const listaFirmowych = terminyFloty.terminyFirmoweDoMaila(fleet.fleetv2_docs || [], dzis);
  const docs = (await ctx.db.collection("vehicleDocs").get()).docs.map(d => d.data());
  const lista = terminyFloty.terminyDoMaila(pojazdy, docs, dzis);
  // Kierowcy (XII.2026): terminy dokumentów z kartoteki + koniec umowy. Do całego biura idzie sama data
  // i nazwisko — decyzja usera 30.11.2026; skanów i treści umów w mailu nie ma.
  const kierowcy = (await ctx.db.collection("kierowcy").get()).docs.map(d => ({ id: d.id, ...d.data() }));
  const kierowcyDocs = (await ctx.db.collection("kierowcyDocs").where("kind", "==", "umowa").get()).docs.map(d => d.data());
  const listaKierowcow = terminyFloty.terminyKierowcowDoMaila(kierowcy, kierowcyDocs, dzis);
  const doKogo = [...ctx.biuro].filter(zadaniaMail.czyPowiadamiac);
  if (!lista.length && !listaKierowcow.length && !listaFirmowych.length) { console.log("terminyFloty: nic po terminie ani w ciągu 30 dni — mail nie wychodzi"); return { wyslano: 0, terminow: 0 }; }
  if (!ctx.apiKey) { console.error("terminyFloty: brak klucza API email w config/email"); return { wyslano: 0, blad: "brak klucza" }; }
  if (!doKogo.length) { console.log("terminyFloty: brak odbiorców"); return { wyslano: 0, terminow: lista.length }; }
  const mail = terminyFloty.mailTerminy(lista, dzis, listaKierowcow, listaFirmowych);
  await sendEmailsResend(ctx.apiKey, doKogo.map(to => ({ from: ctx.from, to: [to], subject: mail.subject, html: mail.html })));
  console.log(`✅ terminyFloty: auta ${lista.length}, kierowcy ${listaKierowcow.length}, firmowe ${listaFirmowych.length} → ${doKogo.length} odbiorców`);
  return { wyslano: doKogo.length, terminow: lista.length + listaKierowcow.length + listaFirmowych.length };
}

// ── Koszt z faktury ze skanu → arkusz Total_26 (user, 25.11.2026: „automat od razu”) ──
// Odpala się, gdy dokument w `costs` ma `zrodlo: "skan"` i `arkusz: false` — nowy (tak zapisuje
// `zapiszKosztZFaktury` w App.jsx po zatwierdzeniu przez admina). Od 16.12.2026 także `zrodlo: "karty"`
// = suma paliwa z kart za miesiąc (Paliwo → Podsumowanie miesiąca → „Wpisz do Kosztów”). Wynik wraca do dokumentu kosztu:
// `arkusz: true` + `arkuszKomorka`, albo `arkusz: "blad"` + `arkuszBlad` (wtedy arkusz NIE został ruszony).
// Ponowienie po błędzie = ustawić w dokumencie kosztu `arkusz: false`.
// Jedna instancja naraz — dwa koszty do tej samej komórki nie mogą się nadpisać.
// Arkusz musi być udostępniony (Edytor) kontu, na którym działają funkcje:
// 331217061974-compute@developer.gserviceaccount.com. `google-auth-library` przychodzi z firebase-admin.
exports.kosztDoArkusza = onDocumentWritten(
  { document: "costs/{id}", region: "europe-west1", maxInstances: 1, concurrency: 1, timeoutSeconds: 120 },
  async (event) => {
    const k = event.data?.after?.data();
    if (!k || !["skan", "karty"].includes(k.zrodlo) || k.arkusz !== false) return;
    const ref = event.data.after.ref;
    // Znacznik „w toku” w transakcji — ponowne dostarczenie zdarzenia nie dopisze kwoty drugi raz.
    const moje = await getFirestore().runTransaction(async (t) => {
      const d = (await t.get(ref)).data();
      if (!d || d.arkusz !== false) return false;
      t.update(ref, { arkusz: "w-toku" });
      return true;
    });
    if (!moje) return;
    try {
      const { GoogleAuth } = require("google-auth-library");
      const { wpiszKoszt } = require("./lib/arkuszKosztow");
      const klient = await new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/spreadsheets"] }).getClient();
      const pojazdy = (await getFirestore().doc("fleet/data").get()).data()?.fleetv2_vehicles || [];
      const auto = pojazdy.find(v => v && v.id === k.vehicleId);
      if (!auto) throw new Error(`nie ma auta ${k.vehicleId} w kartotece`);
      const w = await wpiszKoszt({ koszt: k, rejestracja: auto.plate, zadanie: async (o) => (await klient.request(o)).data });
      await ref.update({ arkusz: true, arkuszKomorka: w.komorka, arkuszWiersz: w.wiersz, arkuszKiedy: new Date().toISOString() });
      console.log(`kosztDoArkusza: ${event.params.id} → ${w.komorka} (${w.przed} → ${w.po})`);
    } catch (e) {
      console.error("kosztDoArkusza", event.params.id, e);
      await ref.update({ arkusz: "blad", arkuszBlad: String(e?.message || e).slice(0, 300), arkuszKiedy: new Date().toISOString() });
    }
  }
);

exports.terminyFlotyMail = onSchedule(
  { schedule: "0 7 * * 1,4", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => { await zadanieWTle("terminyFlotyMail", terminyFlotyWyslij); }
);

// SCHEDULER: 8:00 CET
exports.sendFleetEmail8 = onSchedule(
  { schedule: "0 8 * * *", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => { await zadanieWTle("sendFleetEmail", sendFleetStatusEmail); }
);

// SCHEDULER: 14:00 CET
exports.sendFleetEmail14 = onSchedule(
  { schedule: "0 14 * * *", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => { await zadanieWTle("sendFleetEmail", sendFleetStatusEmail); }
);

// SCHEDULER: 20:00 CET
exports.sendFleetEmail20 = onSchedule(
  { schedule: "0 20 * * *", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => { await zadanieWTle("sendFleetEmail", sendFleetStatusEmail); }
);

// ═══════════════════════════════════════════════════════════════
// SCHEDULED GPS POLL — co 5 min pobiera Atlas positionsWithCanDetails
// dla wszystkich pojazdów i aktualizuje breadcrumby + auto-detect
// driverActivities (drive/rest). Działa 24/7 niezależnie od sesji klienta.
// ═══════════════════════════════════════════════════════════════

// Helper: konwersja Atlas DateTime ({year, month, day, hour, minute, seconds, timezone})
// do unix millis. Używane w CF (backend) — odpowiednik atlasDateTimeToMs z App.jsx.
function atlasDateTimeToMsBackend(dt) {
  if (!dt) return null;
  if (typeof dt === "number") return dt > 1e12 ? dt : dt * 1000;
  if (typeof dt === "string") {
    const n = Date.parse(dt);
    return isNaN(n) ? null : n;
  }
  if (typeof dt === "object" && dt.year) {
    const y = dt.year, mo = dt.month || 1, d = dt.day || 1;
    const h = dt.hour || 0, mi = dt.minute || 0, s = dt.seconds || 0;
    const tz = (dt.timezone && String(dt.timezone)) || "UTC";
    const tzPart = tz === "UTC" || tz === "Z" ? "Z" : tz;
    const str = `${y}-${String(mo).padStart(2,"0")}-${String(d).padStart(2,"0")}T${String(h).padStart(2,"0")}:${String(mi).padStart(2,"0")}:${String(s).padStart(2,"0")}${tzPart}`;
    const n = Date.parse(str);
    return isNaN(n) ? null : n;
  }
  return null;
}

exports.scheduledGpsPoll = onSchedule(
  { schedule: "* * * * *", timeZone: "Europe/Warsaw", region: "europe-west1", timeoutSeconds: 120 },
  async () => {
    const db = getFirestore();
    const startMs = Date.now();

    // 1. Fleet vehicles
    const fleetSnap = await db.doc("fleet/data").get();
    const fleetData = fleetSnap.data() || {};
    const vehicles = fleetData.fleetv2_vehicles || [];
    if (vehicles.length === 0) { console.log("scheduledGpsPoll: brak pojazdów"); return; }

    // 2. Atlas credentials
    const configSnap = await db.doc("config/gps").get();
    const cfg = configSnap.data() || {};
    if (!cfg.username || !cfg.password) { console.error("scheduledGpsPoll: brak credentials Atlas w config/gps"); return; }

    const authHeader = "Basic " + Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64");

    // 3a. Fetch device list (mapowanie deviceId → deviceName).
    // Atlas zmienił format response ~28.04.2026 — positions teraz mają tylko `deviceId`
    // zamiast zagnieżdżonego `dev.deviceName`. Trzymamy lookup po obu.
    const deviceMap = {};
    try {
      const devUrl = `https://widziszwszystko.eu/atlas/${cfg.group}/${cfg.username}/devices`;
      const devResp = await fetch(devUrl, {
        method: "GET",
        headers: { "Accept": "application/json", "Authorization": authHeader },
        signal: AbortSignal.timeout(10000),
      });
      if (devResp.ok) {
        const devBody = await devResp.json();
        const devList = devBody?.deviceList || devBody?.data?.deviceList || [];
        for (const d of devList) {
          if (d?.deviceId) deviceMap[String(d.deviceId)] = String(d.deviceName || d.plate || "");
        }
      } else {
        console.warn(`scheduledGpsPoll: /devices ${devResp.status}`);
      }
    } catch (e) {
      console.warn("scheduledGpsPoll: /devices fetch error:", e.message);
    }

    // 3b. Fetch positions z Atlas
    let positions = [];
    try {
      const url = `https://widziszwszystko.eu/atlas/${cfg.group}/${cfg.username}/positionsWithCanDetails`;
      const resp = await fetch(url, {
        method: "GET",
        headers: { "Accept": "application/json", "Authorization": authHeader },
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) { console.error(`scheduledGpsPoll: Atlas ${resp.status}`); return; }
      const body = await resp.json();
      const payload = body?.data || body || {};
      positions = Array.isArray(payload) ? payload
        : Array.isArray(payload?.positionList) ? payload.positionList
        : Array.isArray(payload?.historyList) ? payload.historyList
        : [];
    } catch (e) {
      console.error("scheduledGpsPoll: Atlas fetch error:", e.message);
      return;
    }
    if (positions.length === 0) { console.log("scheduledGpsPoll: pusta lista pozycji"); return; }

    const nowIso = new Date(startMs).toISOString();
    let breadcrumbsWritten = 0, segmentsOpened = 0, segmentsClosed = 0;
    let skippedNoPlate = 0, skippedNoTs = 0;

    // 4. Per-pozycja: match + breadcrumb + activity
    for (const pos of positions) {
      const devNameFromMap = pos?.deviceId ? deviceMap[String(pos.deviceId)] : "";
      const devPlate = String(pos?.dev?.deviceName || pos?.dev?.plate || pos?.deviceName || pos?.plate || devNameFromMap || "")
        .replace(/\s+/g, "").toUpperCase();
      // Bez rejestracji NIE zgadujemy pojazdu. Wcześniej pusty devPlate (np. gdy /devices
      // padło na timeoucie) przechodził przez `fp.includes("")`, które jest zawsze prawdziwe,
      // i CAŁY ruch — łącznie z urządzeniem spoza floty — lądował w pierwszym pojeździe listy.
      // Ślad w bazie: breadcrumby v1 z licznikami v3/v4/v5 i WE 2CG94 (2026-09-16).
      if (devPlate.length < 4) { skippedNoPlate++; continue; }
      const vehicle = vehicles.find(v => {
        const fp = String(v.plate || "").replace(/\s+/g, "").toUpperCase();
        return fp && (fp === devPlate || devPlate.includes(fp) || fp.includes(devPlate));
      });
      if (!vehicle) continue;

      const lat = pos?.coordinate?.latitude ?? pos?.latitude;
      const lng = pos?.coordinate?.longitude ?? pos?.longitude;
      if (typeof lat !== "number" || typeof lng !== "number") continue;

      const speed = Number(pos?.speed) || 0;
      const mileage = pos?.can?.mileage?.value ?? null;
      // CAN paliwowy (fuelUsage / fuelLevelCan) CELOWO NIE zapisywany — decyzja usera 2026-07-24:
      // paliwo liczymy z raportów kart (dokument księgowy), CAN to szacunek z czujnika i myliłby się
      // (bak raportowany w % u ciężarówek, w litrach u WE 2CG94; brak kalibracji, tankowania do pełna).
      // Punkt bez wiarygodnego czasu ODRZUCAMY. Wcześniejszy fallback na startMs datował
      // zaległą pozycję "na teraz", przez co stary punkt udawał bieżący — stąd przeskoki
      // rzędu 141 km w jedną minutę (v3: 1205 takich skoków = 96 308 km fikcji w tydzień).
      const atlasTs = atlasDateTimeToMsBackend(pos?.dateTime);
      if (!atlasTs) { skippedNoTs++; continue; }

      // 4a. Breadcrumb (docId = ts, dedup idempotentnie)
      // `cc` = kraj wyliczony offline z granic (lib/geo). Zapisujemy przy punkcie, bo
      // breadcrumby żyją 7 dni — agregat dobowy ma potem gotową daną, a nie musi
      // odtwarzać geografii. Null poza zasięgiem granic (np. prom, Afryka).
      const cc = countryOf(lat, lng);
      try {
        await db.collection("gpsBreadcrumbs").doc(vehicle.id).collection("points").doc(String(atlasTs))
          .set({ lat, lng, ts: atlasTs, speed, mileage, cc });
        breadcrumbsWritten++;
      } catch (e) {
        console.warn(`scheduledGpsPoll: breadcrumb write ${vehicle.id}:`, e.message);
      }

      // 4b. Auto-detect driverActivity
      const activeDriver = (vehicle.driverHistory || []).find(d => !d.to);
      if (!activeDriver?.email) continue;
      const detectedType = speed > 3 ? "drive" : "rest";

      // Ostatni segment tego kierowcy (jakiegokolwiek źródła)
      let latest = null;
      try {
        const snap = await db.collection("driverActivities")
          .where("driverEmail", "==", activeDriver.email)
          .orderBy("startTs", "desc")
          .limit(1)
          .get();
        if (!snap.empty) latest = { id: snap.docs[0].id, ...snap.docs[0].data() };
      } catch (e) {
        console.warn(`scheduledGpsPoll: query latest ${activeDriver.email}:`, e.message);
        continue;
      }

      // Jeśli latest jest OTWARTY segment manual/ddd — nie ruszaj (priorytet dowodowy)
      if (latest && !latest.endTs && (latest.source === "manual" || latest.source === "ddd")) continue;

      // Jeśli latest jest OTWARTY auto_gps tego samego typu — segment trwa (noop)
      if (latest && !latest.endTs && latest.source === "auto_gps" && latest.type === detectedType) continue;

      // Zamknij stary otwarty auto_gps jeśli typ się zmienił
      if (latest && !latest.endTs && latest.source === "auto_gps" && latest.type !== detectedType) {
        try {
          await db.collection("driverActivities").doc(latest.id).update({ endTs: nowIso });
          segmentsClosed++;
        } catch (e) {
          console.warn(`scheduledGpsPoll: close segment ${latest.id}:`, e.message);
        }
      }

      // Otwórz nowy
      try {
        await db.collection("driverActivities").add({
          driverEmail: activeDriver.email,
          driverName: activeDriver.name || activeDriver.email || "—",
          vehicleId: vehicle.id,
          type: detectedType,
          startTs: nowIso,
          endTs: null,
          source: "auto_gps",
          createdAt: nowIso,
        });
        segmentsOpened++;
      } catch (e) {
        console.warn(`scheduledGpsPoll: open segment ${activeDriver.email}:`, e.message);
      }
    }

    const durMs = Date.now() - startMs;
    const skipped = skippedNoPlate || skippedNoTs
      ? `, pominięte: bez rejestracji ${skippedNoPlate}, bez czasu ${skippedNoTs}` : "";
    console.log(`scheduledGpsPoll OK — ${positions.length} pozycji, breadcrumby ${breadcrumbsWritten}, segmenty +${segmentsOpened}/−${segmentsClosed}${skipped}, ${durMs}ms`);
    // Stała obecność pominięć oznacza awarię /devices albo zmianę formatu dateTime po stronie Atlasa.
    if (skippedNoPlate > 0) console.warn(`scheduledGpsPoll: ${skippedNoPlate} pozycji bez rejestracji — sprawdź /devices`);
    if (skippedNoTs > 0) console.warn(`scheduledGpsPoll: ${skippedNoTs} pozycji bez czasu — sprawdź format dateTime z Atlasa`);
  }
);

// ═══════════════════════════════════════════════════════════════
// SCHEDULED HISTORY SYNC — raz dziennie o 3:00 pobiera z Atlas /history
// gęste dane wczorajszego dnia (zwykle zsynchronizowane w nocy) i
// uzupełnia breadcrumby. Scheduled poll co minutę daje 1440 punktów/dobę;
// Atlas /history może mieć ich wielokrotnie więcej (co zmianę speed/RPM).
// Dedup po docId = timestamp → wielokrotne runy bez duplikatów.
// ═══════════════════════════════════════════════════════════════
exports.scheduledHistorySync = onSchedule(
  { schedule: "0 3 * * *", timeZone: "Europe/Warsaw", region: "europe-west1", timeoutSeconds: 540 },
  async () => {
    const db = getFirestore();
    const startMs = Date.now();

    // Wczoraj (Europe/Warsaw) → zakres UTC od lokalnej północy do następnej lokalnej północy.
    // Offset liczony dla daty (zimą +01:00), a doba przy zmianie czasu ma 23/25 h —
    // wcześniej sztywne `+02:00` i 24 h przesuwały dobę o godzinę od końca października.
    const wczoraj = dataLokalna(Date.now() - 24 * 3600 * 1000);
    const [year, month, day] = wczoraj.split("-").map(Number);
    const dayStartMs = lokalnaPolnoc(wczoraj);
    const dayEndMs = lokalnaPolnoc(nastepnyDzien(wczoraj));

    // Fleet + credentials
    const fleetSnap = await db.doc("fleet/data").get();
    const vehicles = fleetSnap.data()?.fleetv2_vehicles || [];
    if (vehicles.length === 0) { console.log("scheduledHistorySync: brak pojazdów"); return; }

    const configSnap = await db.doc("config/gps").get();
    const cfg = configSnap.data() || {};
    if (!cfg.username || !cfg.password) { console.error("scheduledHistorySync: brak credentials"); return; }

    const authHeader = "Basic " + Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64");

    // Cache deviceId → deviceName (Atlas zmienił format ~28.04.2026)
    const deviceMap = {};
    try {
      const devUrl = `https://widziszwszystko.eu/atlas/${cfg.group}/${cfg.username}/devices`;
      const devResp = await fetch(devUrl, {
        method: "GET",
        headers: { "Accept": "application/json", "Authorization": authHeader },
        signal: AbortSignal.timeout(10000),
      });
      if (devResp.ok) {
        const devBody = await devResp.json();
        const devList = devBody?.deviceList || devBody?.data?.deviceList || [];
        for (const d of devList) {
          if (d?.deviceId) deviceMap[String(d.deviceId)] = String(d.deviceName || d.plate || "");
        }
      }
    } catch (e) {
      console.warn("scheduledHistorySync: /devices fetch error:", e.message);
    }

    // Fetch /history dla roku+miesiąca
    let items = [];
    try {
      const url = `https://widziszwszystko.eu/atlas/${cfg.group}/${cfg.username}/history?year=${year}&month=${month}`;
      const resp = await fetch(url, {
        method: "GET",
        headers: { "Accept": "application/json", "Authorization": authHeader },
        signal: AbortSignal.timeout(60000),
      });
      if (!resp.ok) { console.error(`scheduledHistorySync: Atlas ${resp.status}`); return; }
      const body = await resp.json();
      const payload = body?.data || body || {};
      items = Array.isArray(payload) ? payload
        : Array.isArray(payload?.positionList) ? payload.positionList
        : Array.isArray(payload?.historyList) ? payload.historyList
        : [];
    } catch (e) {
      console.error("scheduledHistorySync: Atlas fetch error:", e.message);
      return;
    }
    if (items.length === 0) {
      console.log(`scheduledHistorySync: Atlas /history zwróciło pusto dla ${year}-${month}`);
      return;
    }

    let totalAdded = 0;
    for (const vehicle of vehicles) {
      const vPlate = String(vehicle.plate || "").replace(/\s+/g, "").toUpperCase();
      if (!vPlate || !vehicle.id) continue;

      // Filter punkty dla tego pojazdu + wczorajszego dnia
      const matches = [];
      for (const p of items) {
        const devNameFromMap = p?.deviceId ? deviceMap[String(p.deviceId)] : "";
        const pPlate = String(p?.dev?.deviceName || p?.dev?.plate || p?.deviceName || p?.plate || devNameFromMap || "")
          .replace(/\s+/g, "").toUpperCase();
        if (pPlate && !(pPlate === vPlate || pPlate.includes(vPlate) || vPlate.includes(pPlate))) continue;

        const lat = p?.coordinate?.latitude ?? p?.latitude;
        const lng = p?.coordinate?.longitude ?? p?.longitude;
        if (typeof lat !== "number" || typeof lng !== "number") continue;

        const ts = atlasDateTimeToMsBackend(p?.dateTime);
        if (!ts || ts < dayStartMs || ts >= dayEndMs) continue;

        matches.push({
          ts, lat, lng,
          speed: Number(p?.speed) || 0,
          mileage: p?.can?.mileage?.value ?? null,
        });
      }

      if (matches.length === 0) continue;

      // Batch write (Firestore limit 500 per batch, zostawiamy zapas na 450)
      const col = db.collection("gpsBreadcrumbs").doc(vehicle.id).collection("points");
      for (let i = 0; i < matches.length; i += 450) {
        const batch = db.batch();
        matches.slice(i, i + 450).forEach(m => {
          const ref = col.doc(String(m.ts));
          // merge:true — jeśli scheduledGpsPoll już zapisał ten ts, zachowaj wartości
          batch.set(ref, { lat: m.lat, lng: m.lng, ts: m.ts, speed: m.speed, mileage: m.mileage, source: "atlas_history" }, { merge: true });
        });
        await batch.commit();
      }
      totalAdded += matches.length;
      console.log(`scheduledHistorySync: ${vehicle.plate} (${vehicle.id}) — ${matches.length} punktów`);
    }
    const durMs = Date.now() - startMs;
    console.log(`scheduledHistorySync OK — łącznie ${totalAdded} punktów wczoraj (${year}-${month}-${day}), ${durMs}ms`);
  }
);

// ═══════════════════════════════════════════════════════════════
// CLOSE STALE DRIVER ACTIVITIES — auto-close segmentów otwartych >24h
// 1:00 CET codziennie. Bug 2026-05-04: kierowca/admin kliknął "Jazda"
// w driver app i zapomniał zamknąć — segment rósł 5 dni → 121h fałszywej jazdy.
// Auto-close ustawia endTs = startTs + 5 min (token close — segment nie liczy czasu).
// ═══════════════════════════════════════════════════════════════
exports.closeStaleActivities = onSchedule(
  { schedule: "0 1 * * *", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => {
    const db = getFirestore();
    const cutoff24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    try {
      // Wszystkie open segments (endTs == null)
      const snap = await db.collection("driverActivities").where("endTs", "==", null).get();
      let closed = 0;
      for (const doc of snap.docs) {
        const a = doc.data();
        if (!a.startTs || a.startTs >= cutoff24h) continue; // świeży, OK
        // Token close: endTs = startTs + 5 min (segment nie liczy realnego czasu jazdy)
        const tokenEnd = new Date(new Date(a.startTs).getTime() + 5 * 60 * 1000).toISOString();
        await doc.ref.update({
          endTs: tokenEnd,
          autoClosedAt: new Date().toISOString(),
          autoCloseReason: "stale_>24h_no_close",
        });
        closed++;
        console.log(`[closeStaleActivities] Closed ${doc.id}: ${a.driverEmail} ${a.type} from ${a.startTs}`);
      }
      console.log(`[closeStaleActivities] Total closed: ${closed} (z ${snap.size} open)`);
      if (closed > 0) {
        await db.collection("auditLog").add({
          ts: new Date().toISOString(),
          action: "auto_close_stale",
          module: "driverActivities",
          details: { count: closed, totalOpen: snap.size },
        });
      }
    } catch (e) {
      console.error("[closeStaleActivities] error:", e.message);
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// DAILY BACKUP — eksport fleet/data + driverEvents do GCS bucket
// 3:00 CET, 30d retention. Druga warstwa obrony obok PITR (7d).
// Po incident 2026-04-30 (10 frachtów wyparowało przez array race
// condition) — backup pozwala zrekonstruować konkretne pola sprzed
// problemu, nawet gdy PITR wygasł.
// ═══════════════════════════════════════════════════════════════
// Kolekcje kopiowane w całości (audyt 2026-12-03, K5). Do tej daty backup obejmował tylko fleet/data,
// frachty, koszty i IMI — cały panel kierowców, wypłaty, umowy, dokumenty pojazdów i użytkownicy miały
// za siatkę wyłącznie 7 dni PITR. NOWA KOLEKCJA W APLIKACJI = DOPISAĆ JĄ TUTAJ.
// Poza kopią celowo: `config` (klucze — nie mnożymy ich kopii), `gpsBreadcrumbs` (żyją 7 dni),
// `chatRooms`, `fcmTokens`, `loginEvents`, `emailLogs` (nie są danymi firmy do odtwarzania).
const KOLEKCJE_BACKUPU = [
  "users", "kierowcy", "kierowcyDocs", "zatrudnienia", "kierowcyWyplaty", "pracownicy", "pracownicyDocs",
  "vehicleDocs", "uruchomienia", "zadaniaAuta", "przekroczeniaGranic", "sprawy", "operacyjne", "pauzy",
  "planerAuta", "planyTras", "realizacjeTras", "emailRecipients", "vehicleKmMonthly", "odometerSnapshots",
  "countryKmDaily", "tollAnalysis", "fuelTransactions", "tollTransactions", "fuelStations",
  "driverDocs", "fuelEntries", "dddFiles", "driverActivities",
];
// Podkolekcje `tx` (fuelTransactions/{mc}/tx i tollTransactions/{mc}/tx) — jednym zapytaniem grupowym.
const GRUPY_BACKUPU = ["tx"];

exports.dailyBackup = onSchedule(
  { schedule: "0 3 * * *", timeZone: "Europe/Warsaw", region: "europe-west1", memory: "1GiB", timeoutSeconds: 540 },
  async () => {
    const db = getFirestore();
    const bucket = getStorage().bucket();
    const ts = new Date().toISOString().replace(/[:.]/g, "-");

    try {
      // 1. fleet/data — pojazdy, koszty, kategorie, docs, imi, rent (frachtów tu NIE MA od 24.09.2026)
      const fleetSnap = await db.doc("fleet/data").get();
      const fleetData = fleetSnap.data() || {};
      const vehCount = (fleetData.fleetv2_vehicles || []).length;
      const costCount = (fleetData.fleetv2_costs || []).length;
      const fleetFile = bucket.file(`backups/${ts}_fleet-data.json`);
      await fleetFile.save(JSON.stringify(fleetData), { contentType: "application/json" });
      console.log(`✓ fleet backup: ${vehCount} pojazdów → ${fleetFile.name}`);

      // 1a. frachty — kolekcja `frachty/{id}`, JEDYNE źródło od 24.09.2026 (tablica i dokument
      // archiwum usunięte). Zapisujemy BEZWARUNKOWO: pusty odczyt to nie jest „nic do backupu",
      // tylko najgorszy możliwy stan i musi być głośny, a nie cicho pominięty.
      const frSnap = await db.collection("frachty").get();
      const frDane = frSnap.docs.map(d => ({ ...d.data(), id: d.id }));
      const frFile = bucket.file(`backups/${ts}_frachty-kolekcja.json`);
      await frFile.save(JSON.stringify(frDane), { contentType: "application/json" });
      if (frDane.length < 200) {
        console.error(`🚨 frachty: tylko ${frDane.length} dokumentów w kolekcji (oczekiwane >200) — SPRAWDŹ BAZĘ`);
      } else {
        console.log(`✓ frachty (kolekcja): ${frDane.length} dokumentów → ${frFile.name}`);
      }

      // 1b. koszty i IMI — własne kolekcje od 2026-09-25 (wcześniej tablice w fleet/data).
      // Backup wchodzi PRZED migracją, żeby dane nie spędziły ani jednej nocy bez kopii.
      // Progi to minimum z chwili przenosin (1185 kosztów, 120 IMI) z zapasem w dół.
      // Dopóki kolekcja jest pusta, danych pilnuje tablica w fleet/data (kopia wyżej),
      // więc alarm odzywa się dopiero, gdy kolekcja RAZ miała dane.
      const licznikiKolekcji = {};
      for (const [nazwa, prog] of [["costs", 900], ["imi", 100]]) {
        const snap = await db.collection(nazwa).get();
        licznikiKolekcji[nazwa] = snap.size;
        if (snap.empty) { console.log(`· ${nazwa}: kolekcja pusta — dane wciąż w fleet/data`); continue; }
        const dane = snap.docs.map(d => ({ ...d.data(), id: d.id }));
        const plik = bucket.file(`backups/${ts}_${nazwa}-kolekcja.json`);
        await plik.save(JSON.stringify(dane), { contentType: "application/json" });
        if (dane.length < prog) {
          console.error(`🚨 ${nazwa}: tylko ${dane.length} dokumentów (oczekiwane >${prog}) — SPRAWDŹ BAZĘ`);
        } else {
          console.log(`✓ ${nazwa} (kolekcja): ${dane.length} dokumentów → ${plik.name}`);
        }
      }

      // 1c. Pozostałe kolekcje — w całości. Alarm, gdy kolekcja skurczyła się o ponad 20% (i o więcej
      // niż 3 dokumenty) względem ostatniego udanego backupu: to ślad masowego skasowania, nie zwykłej pracy.
      const alarmy = [];
      let poprzednie = {};
      try {
        const ost = await db.collection("backupLog").orderBy("ts", "desc").limit(10).get();
        const ok = ost.docs.map(d => d.data()).find(d => d.status === "ok" && d.kolekcje);
        if (ok) poprzednie = ok.kolekcje;
      } catch (e) { console.warn("dailyBackup: brak odczytu poprzedniego backupLog:", e.message); }
      const kolekcje = {};
      const zapiszKopie = async (nazwa, snap, zeSciezka) => {
        kolekcje[nazwa] = snap.size;
        const dane = snap.docs.map(d => zeSciezka ? { ...d.data(), id: d.id, _sciezka: d.ref.path } : { ...d.data(), id: d.id });
        await bucket.file(`backups/${ts}_${nazwa}-kolekcja.json`).save(JSON.stringify(dane), { contentType: "application/json" });
        const bylo = Number(poprzednie[nazwa]) || 0;
        if (bylo >= 5 && snap.size < bylo * 0.8 && bylo - snap.size > 3) {
          alarmy.push(`${nazwa}: ${snap.size} dokumentów, w poprzednim backupie ${bylo}`);
          console.error(`🚨 ${nazwa}: ${snap.size} dokumentów, w poprzednim backupie ${bylo} — SPRAWDŹ BAZĘ`);
        } else {
          console.log(`✓ ${nazwa}: ${snap.size} dokumentów`);
        }
      };
      for (const nazwa of KOLEKCJE_BACKUPU) await zapiszKopie(nazwa, await db.collection(nazwa).get(), false);
      for (const nazwa of GRUPY_BACKUPU) await zapiszKopie(`grupa-${nazwa}`, await db.collectionGroup(nazwa).get(), true);
      if (frDane.length < 200) alarmy.push(`frachty: tylko ${frDane.length} dokumentów`);

      // 2. driverEvents — ostatnie 90 dni (krytyczne dla audytu trasy)
      const cutoff = new Date(Date.now() - 90 * 86400000).toISOString();
      const evSnap = await db.collection("driverEvents").where("ts", ">=", cutoff).get();
      const events = evSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const evFile = bucket.file(`backups/${ts}_driverEvents-90d.json`);
      await evFile.save(JSON.stringify(events), { contentType: "application/json" });
      console.log(`✓ driverEvents backup: ${events.length} eventów (90d)`);

      // 3. auditLog — ostatnie 30 dni (po incident — żeby śledzić kto co zrobił)
      const auditCutoff = new Date(Date.now() - 30 * 86400000).toISOString();
      const auditSnap = await db.collection("auditLog").where("ts", ">=", auditCutoff).get();
      const audit = auditSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const auditFile = bucket.file(`backups/${ts}_auditLog-30d.json`);
      await auditFile.save(JSON.stringify(audit), { contentType: "application/json" });
      console.log(`✓ auditLog backup: ${audit.length} wpisów (30d)`);

      // 4. Cleanup — usuń backupy starsze niż 30 dni
      const [files] = await bucket.getFiles({ prefix: "backups/" });
      const cleanupCutoff = Date.now() - 30 * 86400000;
      let deleted = 0;
      for (const f of files) {
        const created = new Date(f.metadata.timeCreated).getTime();
        if (created < cleanupCutoff) {
          await f.delete();
          deleted++;
        }
      }
      console.log(`✓ Cleanup: usunięto ${deleted} starych backupów (>30d)`);

      // 5. Audit trail — zapisz w Firestore meta o backup (do monitoring)
      await db.collection("backupLog").add({
        ts: new Date().toISOString(),
        frachtyCount: frDane.length,   // od 24.09.2026 z kolekcji, nie z tablicy w fleet/data
        kosztyCount: licznikiKolekcji.costs,   // 0 = jeszcze w tablicy fleet/data
        imiCount: licznikiKolekcji.imi,
        vehCount,
        costCount,
        eventsCount: events.length,
        auditCount: audit.length,
        cleanedOldBackups: deleted,
        kolekcje,
        alarmy,
        status: "ok",
      });
      if (alarmy.length) await zglosAwarie("dailyBackup", `Backup wykonany, ale kolekcje się skurczyły: ${alarmy.join("; ")}`);
      else await db.doc("zadaniaLog/dailyBackup").set({ ostatniOkKiedy: new Date().toISOString(), bledowZRzedu: 0 }, { merge: true });
    } catch (e) {
      console.error("dailyBackup error:", e);
      await zglosAwarie("dailyBackup", `Backup NIE wykonany: ${e.message}`);
      try {
        await db.collection("backupLog").add({
          ts: new Date().toISOString(),
          status: "error",
          error: e.message,
        });
      } catch {}
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// MONTHLY ODOMETER + FUEL SNAPSHOT — 1. dnia miesiąca o 00:05 CET
//
// PO CO: Atlas API nie umie policzyć km za zakres dat (`history?from=&to=` → 422,
// `&device=`/`&day=` ignorowane). Zwraca tylko licznik BIEŻĄCY (`distance`) oraz
// jeden rekord na miesiąc w `/history` (ostatnia pozycja, np. 30.06 21:50) — delta
// z tego zaniża km o ~0,7% (WGM 0507M: 7862 vs raport panelu 7920,14 za 01–30.06).
// Snapshot licznika na granicy miesiąca daje km kalendarzowe z dokładnością do 5 min.
//
// TYLKO LICZNIK. Litrów z CAN (`fuelUsage`) świadomie nie bierzemy — decyzja usera 2026-07-24:
// paliwo pochodzi z raportów kart paliwowych, CAN dawałby błędy (czujnik, brak kalibracji,
// niespójne jednostki między urządzeniami).
//
// Kolekcje:
//   odometerSnapshots/{YYYY-MM-DD}  — surowy stan liczników na granicy miesiąca
//   vehicleKmMonthly/{YYYY-MM}      — policzone km za miesiąc, per vehicleId
//     source: "snapshot" (dokładne) | "atlas_history" (±1%, seed wstecz) | "report"
//     (ręcznie z raportu panelu — NIGDY nie nadpisujemy, to źródło wygrywa)
// ═══════════════════════════════════════════════════════════════

// WGM5367K raportuje licznik w METRACH (202603000), pozostałe w km — normalizuj.
function atlasDistanceToKm(v) {
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return null;
  return n > 1e6 ? Math.round(n / 1000) : Math.round(n);
}

// Pobiera bieżący stan liczników (km) z Atlas dla wszystkich urządzeń.
async function fetchAtlasOdometers(db) {
  const cfg = (await db.doc("config/gps").get()).data() || {};
  if (!cfg.username || !cfg.password) throw new Error("brak credentials Atlas w config/gps");
  const base = `${ATLAS_BASE}/${cfg.group}/${cfg.username}`;
  const headers = {
    Accept: "application/json",
    Authorization: "Basic " + Buffer.from(`${cfg.username}:${cfg.password}`).toString("base64"),
  };
  const devResp = await fetch(`${base}/devices`, { headers, signal: AbortSignal.timeout(15000) });
  const devBody = devResp.ok ? await devResp.json() : {};
  const devMap = {};
  for (const d of (devBody?.deviceList || devBody?.data?.deviceList || [])) {
    if (d?.deviceId) devMap[String(d.deviceId)] = String(d.deviceName || d.plate || "");
  }
  const posResp = await fetch(`${base}/positionsWithCanDetails`, { headers, signal: AbortSignal.timeout(20000) });
  if (!posResp.ok) throw new Error(`Atlas positionsWithCanDetails ${posResp.status}`);
  const posBody = await posResp.json();
  const payload = posBody?.data || posBody || {};
  const positions = Array.isArray(payload) ? payload : (payload.positionList || []);

  return positions.map(p => ({
    deviceId: String(p.deviceId ?? ""),
    deviceName: devMap[String(p.deviceId)] || "",
    distanceKm: atlasDistanceToKm(p?.can?.mileage?.value ?? p?.distance),
    atlasTs: atlasDateTimeToMsBackend(p?.dateTime) || Date.now(),
  })).filter(d => d.deviceId);
}

// Dopasowanie urządzenia Atlas → pojazd floty (ta sama logika co w scheduledGpsPoll)
function matchVehicleByPlate(vehicles, deviceName) {
  const dev = String(deviceName || "").replace(/\s+/g, "").toUpperCase();
  if (!dev) return null;
  return vehicles.find(v => {
    const fp = String(v.plate || "").replace(/\s+/g, "").toUpperCase();
    return fp && (fp === dev || dev.includes(fp) || fp.includes(dev));
  }) || null;
}

// Wspólna logika: zapis snapshotu + policzenie miesiąca który się właśnie zamknął.
async function runOdometerSnapshot(db, nowMs) {
  const now = new Date(nowMs);
  // Granicę datujemy czasem LOKALNYM, nie UTC. Harmonogram to 00:05 Europe/Warsaw
  // 1. dnia miesiąca, czyli latem 22:05 UTC dnia POPRZEDNIEGO — przez `toISOString()`
  // snapshot lądował pod datą ostatniego dnia starego miesiąca. Kolejny przebieg szukał
  // wtedy punktu odniesienia, którego nie było, i liczył dwa miesiące naraz:
  // `vehicleKmMonthly/2026-07` dostał przebieg od 1.07 do 1.09 (incydent 17.09.2026).
  const boundary = dataLokalna(nowMs, TZ_PL);                            // np. "2026-09-01"
  const devices = await fetchAtlasOdometers(db);
  const vehicles = ((await db.doc("fleet/data").get()).data() || {}).fleetv2_vehicles || [];

  const devMap = {};
  for (const d of devices) {
    const v = matchVehicleByPlate(vehicles, d.deviceName);
    devMap[d.deviceId] = {
      plate: d.deviceName, vehicleId: v?.id || null,
      distanceKm: d.distanceKm, atlasTs: d.atlasTs,
    };
  }
  await db.doc(`odometerSnapshots/${boundary}`).set({
    boundary, takenAt: now.toISOString(), source: "atlas_positions", devices: devMap,
  }, { merge: true });

  // Deltę miesięczną liczymy TYLKO na granicy miesiąca. Ręczny przebieg w połowie
  // miesiąca ma zapisać sam odczyt liczników i nic więcej — inaczej podstawiłby
  // do miesiąca okno „1. dnia do dziś".
  if (!boundary.endsWith("-01")) {
    console.log(`odometerSnapshot: zapisany ${boundary} (poza granicą miesiąca — km nieliczone)`);
    return { boundary, month: null, computed: 0 };
  }

  // Miesiąc który się zamknął = miesiąc poprzedzający granicę (liczony z daty lokalnej)
  const [bYear, bMonth] = boundary.split("-").map(Number);
  const prevYear = bMonth === 1 ? bYear - 1 : bYear;
  const prevNum = bMonth === 1 ? 12 : bMonth - 1;
  const prevBoundary = `${prevYear}-${String(prevNum).padStart(2, "0")}-01`;   // "2026-08-01"
  const prevMonth = prevBoundary.slice(0, 7);                                  // "2026-08"
  const prevSnap = await db.doc(`odometerSnapshots/${prevBoundary}`).get();
  if (!prevSnap.exists) {
    console.log(`odometerSnapshot: zapisany ${boundary}; brak ${prevBoundary} → km za ${prevMonth} nieliczone (pierwszy miesiąc)`);
    return { boundary, month: prevMonth, computed: 0 };
  }

  const before = prevSnap.data().devices || {};
  const existing = (await db.doc(`vehicleKmMonthly/${prevMonth}`).get()).data() || {};
  const out = { ...(existing.vehicles || {}) };
  let computed = 0;
  for (const [devId, after] of Object.entries(devMap)) {
    const vid = after.vehicleId; if (!vid) continue;
    if (out[vid]?.source === "report") continue;                          // raport usera wygrywa
    const b = before[devId]; if (!b) continue;
    const km = (after.distanceKm != null && b.distanceKm != null) ? after.distanceKm - b.distanceKm : null;
    if (km == null || km < 0) continue;                                   // licznik cofnięty = wymiana urządzenia
    // Jeśli punkt startowy był zasiany z /history (ostatnia pozycja miesiąca, nie 00:05),
    // to wynik jest przybliżony (~1%) — nie udawaj że jest dokładny.
    const source = prevSnap.data().approx ? "snapshot_approx_start" : "snapshot";
    out[vid] = { km, plate: after.plate, source, from: prevBoundary, to: boundary };
    // from/to MUSZĄ być odległe o jeden miesiąc — jeśli nie są, mamy znowu incydent z 17.09
    computed++;
  }
  await db.doc(`vehicleKmMonthly/${prevMonth}`).set({
    month: prevMonth, vehicles: out, updatedAt: now.toISOString(),
  }, { merge: true });
  console.log(`odometerSnapshot: ${boundary} OK, km policzone dla ${computed} pojazdów za ${prevMonth}`);
  return { boundary, month: prevMonth, computed };
}

exports.monthlyOdometerSnapshot = onSchedule(
  { schedule: "5 0 1 * *", timeZone: "Europe/Warsaw", region: "europe-west1", timeoutSeconds: 120 },
  async () => {
    // Utracony odczyt licznika z 1. dnia miesiąca jest nie do odtworzenia — błąd musi dojść do admina.
    await zadanieWTle("monthlyOdometerSnapshot", () => runOdometerSnapshot(getFirestore(), Date.now()));
  }
);

// CALLABLE: ręczny snapshot (admin) — do testu i do zasiania pierwszej granicy
exports.snapshotOdometerNow = onCall(
  { region: "europe-west1", timeoutSeconds: 120 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz być zalogowany.");
    if (request.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");
    const db = getFirestore();
    return await runOdometerSnapshot(db, Date.now());
  }
);

// ═══════════════════════════════════════════════════════════════
// KM PER KRAJ — agregat dobowy. Breadcrumby żyją 7 dni, więc zanim znikną,
// przeliczamy je na kilometry w rozbiciu na kraje i zapisujemy trwale.
// Dystans z PRZYROSTU LICZNIKA CAN (nie z odległości między punktami — przy
// postoju szum GPS zawyża). Po co: rozliczanie myta per kraj i kontrola,
// czy stawki dostawców (Toll Collect, e-TOLL) zgadzają się z przebiegiem.
// Dokument dzienny nadpisywany w całości → ponowne uruchomienie jest bezpieczne.
// ═══════════════════════════════════════════════════════════════

async function agregujDobe(db, dateStr) {
  const od = lokalnaPolnoc(dateStr, TZ_PL);
  // Koniec doby = północ następnego dnia LOKALNIE. +36 h zawsze wpada w następny dzień,
  // także gdy doba ma 23 lub 25 godzin przy zmianie czasu.
  const koniec = lokalnaPolnoc(nastepnyDzien(dateStr), TZ_PL);

  const vehicles = ((await db.doc("fleet/data").get()).data() || {}).fleetv2_vehicles || [];
  const pojazdy = {}, jakosc = {};
  for (const v of vehicles) {
    let snap;
    try {
      snap = await db.collection("gpsBreadcrumbs").doc(v.id).collection("points")
        .where("ts", ">=", od).where("ts", "<", koniec).orderBy("ts").get();
    } catch (e) { console.warn(`aggregateCountryKm: odczyt ${v.id} ${dateStr}:`, e.message); continue; }
    if (snap.empty) continue;
    const r = kmPerKraj(snap.docs.map(d => d.data()));
    if (r.kmPrzypisane <= 0 && !Object.keys(r.perKraj).length) continue;
    pojazdy[v.id] = r.perKraj;
    jakosc[v.id] = {
      kmPrzypisane: r.kmPrzypisane, kmLicznik: r.kmLicznik,
      punkty: r.punkty, odrzucone: r.odrzucone,
      // Przy postoju (kilka km na dobę) wskaźnik nic nie mówi — 2 km wobec 1 km to 200%.
      pokrycie: r.kmLicznik >= 20 ? Math.round((r.kmPrzypisane / r.kmLicznik) * 1000) / 10 : null,
    };
  }
  await db.collection("countryKmDaily").doc(dateStr).set({
    date: dateStr, vehicles: pojazdy, jakosc,
    metoda: "licznik CAN + granice offline (lib/geo)", tz: TZ_PL,
    updatedAt: new Date().toISOString(),
  });
  const suma = Object.values(pojazdy).reduce((a, k) => a + Object.values(k).reduce((x, y) => x + y, 0), 0);
  return { pojazdy: Object.keys(pojazdy).length, km: Math.round(suma), jakosc };
}

exports.aggregateCountryKm = onSchedule(
  // 2:10 — przed cleanupBreadcrumbs (2:30), żeby liczyć na pełnym komplecie punktów
  { schedule: "10 2 * * *", timeZone: TZ_PL, region: "europe-west1", timeoutSeconds: 300 },
  async () => {
    const db = getFirestore();
    const wczoraj = dataLokalna(Date.now() - 24 * 3600000);
    try {
      const r = await agregujDobe(db, wczoraj);
      console.log(`aggregateCountryKm ${wczoraj}: ${r.pojazdy} pojazdów, ${r.km} km`, JSON.stringify(r.jakosc));
      for (const [vid, j] of Object.entries(r.jakosc)) {
        // Pokrycie daleko od 100% = luki w punktach albo odcinki odrzucone przez filtry.
        if (j.pokrycie != null && (j.pokrycie < 90 || j.pokrycie > 110)) {
          console.warn(`aggregateCountryKm ${wczoraj}: ${vid} pokrycie ${j.pokrycie}% (${j.kmPrzypisane}/${j.kmLicznik} km, odrzucone ${j.odrzucone})`);
        }
      }
    } catch (e) { console.error(`aggregateCountryKm ${wczoraj}:`, e.message); }
  }
);

// Ręczne przeliczenie zakresu dni (admin) — po zmianie metody albo gdy agregat
// nie wystartował. Ograniczone do tego, co jeszcze jest w breadcrumbach (7 dni).
exports.backfillCountryKm = onCall(
  { region: "europe-west1", timeoutSeconds: 540 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    if (request.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");
    const { from, to } = request.data || {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from || "") || !/^\d{4}-\d{2}-\d{2}$/.test(to || "")) {
      throw new HttpsError("invalid-argument", "Wymagane from i to w formacie YYYY-MM-DD.");
    }
    const db = getFirestore();
    const wyniki = [];
    let d = lokalnaPolnoc(from, TZ_PL);
    const stop = lokalnaPolnoc(to, TZ_PL);
    if (stop < d) throw new HttpsError("invalid-argument", "to wcześniejsze niż from.");
    if ((stop - d) / 86400000 > 40) throw new HttpsError("invalid-argument", "Zakres max 40 dni.");
    while (d <= stop) {
      const ds = dataLokalna(d);
      const r = await agregujDobe(db, ds);
      wyniki.push({ date: ds, ...r });
      d = lokalnaPolnoc(nastepnyDzien(ds), TZ_PL);
    }
    return { success: true, dni: wyniki.length, wyniki };
  }
);

// ═══════════════════════════════════════════════════════════════
// CLEANUP GPS BREADCRUMBS — kasuje punkty starsze niż 7 dni
// Raz dziennie o 2:30 CET. Chroni przed niekontrolowanym wzrostem storage.
// ═══════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════
// ROZLICZENIE TRASY — „plan kontra wykonanie" (Etap 2 planera).
// Ślad GPS żyje 7 dni, więc rozliczenie robimy przy ZAMYKANIU kursu
// (finalizeTrip) i zamrażamy w `realizacjeTras/{frachtId}`.
// ═══════════════════════════════════════════════════════════════
async function zapiszRozliczenieTrasy(db, fracht, events, zrodlo) {
  const { rozliczTrase } = require("./lib/rozliczenieTrasy");
  const planSnap = await db.doc(`planyTras/${fracht.id}`).get();
  const plan = planSnap.exists ? planSnap.data() : null;
  const r = await rozliczTrase(db, fracht, plan, events);
  await db.doc(`realizacjeTras/${fracht.id}`).set({ ...r, zrodlo }, { merge: true });
  console.log(`rozliczenieTrasy ${fracht.id} (${zrodlo}): km ${r.fakt.km}, odchyleń ${r.odchylenia.length}, punktów GPS ${r.punktowGps}${r.braki.length ? ", braki: " + r.braki.join("; ") : ""}`);
  return r;
}

// Ręczne przeliczenie z panelu (przycisk przy zleceniu).
exports.rozliczTraseNow = onCall(
  { region: "europe-west1", timeoutSeconds: 300 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    const rola = request.auth.token.role;
    if (rola !== "admin" && rola !== "dyspozytor") throw new HttpsError("permission-denied", "Tylko admin albo dyspozytor.");
    const { frachtId } = request.data || {};
    if (!frachtId || typeof frachtId !== "string") throw new HttpsError("invalid-argument", "Brak frachtId");
    const db = getFirestore();
    const fracht = await pobierzFracht(db, frachtId);
    if (!fracht) throw new HttpsError("not-found", "Fracht nie znaleziony");
    const events = (await db.collection("driverEvents").where("frachtId", "==", frachtId).get()).docs.map(d => d.data());
    const r = await zapiszRozliczenieTrasy(db, fracht, events, `recznie:${request.auth.token.email || request.auth.uid}`);
    return { success: true, ...r };
  }
);

// ═══════════════════════════════════════════════════════════════
// STAWKI KALKULATORA TRAS — ceny paliwa i myto z WŁASNYCH danych floty
// (3 ostatnie miesiące). Zapis do config/kalkulatorTras.auto — ręczne
// nadpisania usera (pola fuelPrice/tollPerKm na górnym poziomie) zostają
// nietknięte i mają pierwszeństwo we froncie.
// ═══════════════════════════════════════════════════════════════
async function zapiszStawkiKalkulatora(db, zrodlo) {
  const { policzStawki } = require("./lib/kalkulatorStawki");
  const auto = await policzStawki(db, dataLokalna().slice(0, 7), 3);
  const krajowPaliwo = Object.keys(auto.fuelPrice).length;
  const krajowMyto = Object.keys(auto.tollPerKm).length;
  if (krajowPaliwo === 0 && krajowMyto === 0) {
    console.warn("stawkiKalkulatora: zero krajów z danymi — nie nadpisuję configu");
    return { ...auto, zapisane: false };
  }
  await db.doc("config/kalkulatorTras").set({ auto: { ...auto, zrodlo } }, { merge: true });
  console.log(`stawkiKalkulatora (${zrodlo}): paliwo ${krajowPaliwo} krajów, myto ${krajowMyto} krajów, okno ${auto.miesiace.join(", ")}`);
  return { ...auto, zapisane: true };
}

exports.refreshKalkulatorRates = onSchedule(
  // 5. dnia miesiąca — po imporcie paliwa za poprzedni miesiąc (zamknięcie 5–10.)
  { schedule: "0 6 5 * *", timeZone: TZ_PL, region: "europe-west1", timeoutSeconds: 300 },
  async () => {
    await zadanieWTle("refreshKalkulatorRates", () => zapiszStawkiKalkulatora(getFirestore(), "harmonogram"));
  }
);

// Ręczne przeliczenie z panelu (przycisk w Kalkulatorze tras) — admin.
exports.refreshKalkulatorRatesNow = onCall(
  { region: "europe-west1", timeoutSeconds: 300 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    if (request.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");
    const wynik = await zapiszStawkiKalkulatora(getFirestore(), `recznie:${request.auth.token.email || request.auth.uid}`);
    return { success: true, ...wynik };
  }
);

exports.cleanupBreadcrumbs = onSchedule(
  { schedule: "30 2 * * *", timeZone: "Europe/Warsaw", region: "europe-west1" },
  async () => {
    const db = getFirestore();
    const cutoffMs = Date.now() - 7 * 24 * 3600 * 1000;
    let totalDeleted = 0;
    try {
      const vehicleDocs = await db.collection("gpsBreadcrumbs").listDocuments();
      for (const vehRef of vehicleDocs) {
        const snap = await vehRef.collection("points").where("ts", "<", cutoffMs).get();
        if (snap.empty) continue;
        // Firestore batch limit 500 operacji — tnij na chunki
        const docs = snap.docs;
        for (let i = 0; i < docs.length; i += 500) {
          const batch = db.batch();
          docs.slice(i, i + 500).forEach(d => batch.delete(d.ref));
          await batch.commit();
        }
        totalDeleted += docs.length;
        console.log(`cleanupBreadcrumbs: vehicle ${vehRef.id} — skasowano ${docs.length}`);
      }
      console.log(`cleanupBreadcrumbs: łącznie skasowano ${totalDeleted} punktów starszych niż 7 dni`);
    } catch (e) {
      console.error("cleanupBreadcrumbs error:", e);
    }
  }
);

// CALLABLE: ręczna wysyłka testowa (admin)
exports.sendFleetEmailNow = onCall(
  { region: "europe-west1" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz być zalogowany.");
    if (request.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");
    return await sendFleetStatusEmail();
  }
);

// ═══════════════════════════════════════════════════════════════
// 4. PUSH NOTIFICATIONS — nowa wiadomość w czacie
//    Trigger: nowy dokument w chatRooms/{roomId}/messages
//    Wysyła push do wszystkich członków pokoju OPRÓCZ nadawcy
// ═══════════════════════════════════════════════════════════════
exports.onNewChatMessage = onDocumentCreated(
  { document: "chatRooms/{roomId}/messages/{msgId}", region: "europe-west1" },
  async (event) => {
    const msgData = event.data?.data();
    if (!msgData) { console.log("❌ No message data"); return; }

    const roomId = event.params.roomId;
    const senderId = msgData.senderId;
    const senderName = msgData.senderName || msgData.senderEmail?.split("@")[0] || "Ktoś";
    const text = msgData.deleted ? "Wiadomość usunięta" : (msgData.text || "📎 Plik");

    console.log(`📨 New msg in room ${roomId} from ${senderName} (${senderId}): "${text.slice(0, 50)}"`);

    const db = getFirestore();

    // 1. Pobierz dane pokoju (członkowie, nazwa)
    const roomSnap = await db.doc(`chatRooms/${roomId}`).get();
    if (!roomSnap.exists) { console.log("❌ Room not found:", roomId); return; }
    const room = roomSnap.data();
    const roomName = room.name || "Czat";
    const members = room.members || [];

    console.log(`📋 Room "${roomName}" type=${room.type} members=[${members.join(", ")}]`);

    // 2. Pobierz FCM tokeny członków (oprócz nadawcy)
    const recipientUids = members.filter(uid => uid !== senderId);
    if (recipientUids.length === 0) { console.log("⚠️ No recipients (sender is only member)"); return; }

    console.log(`👥 Recipients: [${recipientUids.join(", ")}]`);

    // Pobierz WSZYSTKIE tokeny dla odbiorców (wiele urządzeń per user)
    const allTokenSnaps = await db.collection("fcmTokens")
      .where("uid", "in", recipientUids.slice(0, 30))
      .get();
    const tokens = allTokenSnaps.docs
      .filter(d => d.data().token)
      .map(d => ({ docId: d.id, uid: d.data().uid, token: d.data().token, platform: d.data().platform || "unknown" }));

    console.log(`🔑 Found ${tokens.length} tokens: ${tokens.map(t => `${t.platform}(${t.token.slice(0,8)}...)`).join(", ")}`);

    if (tokens.length === 0) { console.log("⚠️ No FCM tokens found for recipients"); return; }

    // 3. Wyślij push notifications (DATA-ONLY — iOS Safari PWA wymaga tego)
    const pushTitle = room.type === "dm" ? senderName : `${roomName}`;
    const pushBody = room.type === "dm" ? text : `${senderName}: ${text}`;
    const messaging = getMessaging();
    const results = await Promise.allSettled(
      tokens.map(({ token }) =>
        messaging.send({
          token,
          // BEZ notification — data-only message wymusza obsługę przez Service Worker push event
          data: {
            title: pushTitle,
            body: pushBody,
            roomId,
            senderId,
            type: "chat",
            icon: "/icon-192.png",
          },
          webpush: {
            headers: { Urgency: "high", TTL: "86400" },
          },
        })
      )
    );

    // 4. Loguj wyniki per token
    results.forEach((r, i) => {
      if (r.status === "fulfilled") {
        console.log(`✅ Push OK → ${tokens[i].platform} (${tokens[i].token.slice(0,8)}...)`);
      } else {
        console.log(`❌ Push FAIL → ${tokens[i].platform} (${tokens[i].token.slice(0,8)}...): ${r.reason?.code || r.reason?.message || r.reason}`);
      }
    });

    // 5. Usuń nieaktywne tokeny
    const failedDocIds = [];
    results.forEach((r, i) => {
      if (r.status === "rejected" && r.reason?.code === "messaging/registration-token-not-registered") {
        failedDocIds.push(tokens[i].docId);
      }
    });
    if (failedDocIds.length > 0) {
      console.log(`🗑️ Removing ${failedDocIds.length} invalid tokens`);
      await Promise.all(failedDocIds.map(id => db.doc(`fcmTokens/${id}`).delete()));
    }

    const sent = results.filter(r => r.status === "fulfilled").length;
    console.log(`📊 Push sent: ${sent}/${tokens.length} for room ${roomName}`);
  }
);

// ═══════════════════════════════════════════════════════════════
// 5. GPS PROXY — Atlas API (widziszwszystko.eu)
//    Callable function: pośredniczy w zapytaniach do API GPS.
//    Credentiale w Firestore: config/gps
//    Dostępne endpointy: devices, positions, positionsWithCanDetails, history
// ═══════════════════════════════════════════════════════════════
const { countryOf } = require("./lib/geo");
const { kmPerKraj } = require("./lib/countryKm");

const ATLAS_BASE = "https://widziszwszystko.eu/atlas";
const ATLAS_ALLOWED = ["devices", "positions", "positionsWithDistance", "positionsWithCanDistance", "positionsWithCanDetails", "history"];

exports.gpsProxy = onCall(
  { region: "europe-west1", timeoutSeconds: 30 },
  async (request) => {
    // Auth check — must be logged in
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    }
    const callerRole = request.auth.token.role;
    if (!["admin", "dyspozytor"].includes(callerRole)) {
      throw new HttpsError("permission-denied", "Brak dostepu do GPS.");
    }

    const { endpoint, params } = request.data || {};
    if (!endpoint || !ATLAS_ALLOWED.includes(endpoint)) {
      throw new HttpsError("invalid-argument", `Nieprawidlowy endpoint. Dozwolone: ${ATLAS_ALLOWED.join(", ")}`);
    }

    // Get GPS credentials from Firestore config (or fallback defaults)
    const db = getFirestore();
    let group, username, password;
    const configSnap = await db.doc("config/gps").get();
    if (configSnap.exists && configSnap.data().group) {
      ({ group, username, password } = configSnap.data());
    } else {
      // Bez danych dostępowych w kodzie (audyt 2026-12-03, W10). Brak `config/gps` to błąd konfiguracji —
      // admin ustawia ją w aplikacji (CF `setGpsConfig`), nie funkcja po cichu z wartości zaszytych w repo.
      throw new HttpsError("failed-precondition", "Brak konfiguracji GPS (config/gps). Ustaw ją w panelu GPS.");
    }

    // Build URL
    let url = `${ATLAS_BASE}/${group}/${username}/${endpoint}`;

    // For history endpoint, add year/month params
    if (endpoint === "history" && params) {
      const qp = new URLSearchParams();
      if (params.year) qp.set("year", params.year);
      if (params.month) qp.set("month", params.month);
      if (params.device) qp.set("device", params.device);
      const qs = qp.toString();
      if (qs) url += `?${qs}`;
    }

    // Try multiple auth methods (API docs are ambiguous)
    const authVariants = [
      { name: "base64-pass", headers: { "Authorization": Buffer.from(password).toString("base64") } },
      { name: "basic-user-pass", headers: { "Authorization": "Basic " + Buffer.from(`${username}:${password}`).toString("base64") } },
      { name: "basic-pass", headers: { "Authorization": "Basic " + Buffer.from(password).toString("base64") } },
      // Wariant z hasłem w adresie usunięty 2026-12-03 — adres lądował w logach funkcji.
    ];

    // If specific auth method is known (saved from previous success), use only that
    const knownAuth = request.data?.authMethod;
    const znane = knownAuth ? authVariants.filter(v => v.name === knownAuth) : [];
    const tryVariants = znane.length ? znane : authVariants;

    const results = [];
    for (const variant of tryVariants) {
      const tryUrl = url;
      try {
        console.log(`GPS Proxy: trying ${variant.name} -> ${endpoint}`);
        const resp = await fetch(tryUrl, {
          method: "GET",
          headers: { "Accept": "application/json", ...variant.headers },
          signal: AbortSignal.timeout(15000),
        });

        const body = await resp.text();
        results.push({ method: variant.name, status: resp.status, bodyPreview: body.slice(0, 500) });

        if (resp.ok) {
          let data;
          try { data = JSON.parse(body); } catch { data = body; }
          console.log(`GPS Proxy OK with ${variant.name}: ${endpoint}`);
          return { success: true, data, endpoint, authMethod: variant.name, timestamp: new Date().toISOString() };
        }
      } catch (e) {
        results.push({ method: variant.name, error: e.message });
      }
    }

    // All failed — return diagnostic info
    console.error("GPS Proxy: all auth methods failed", JSON.stringify(results));
    return { success: false, error: "Wszystkie metody auth zawiodly", diagnostics: results, url, endpoint };
  }
);

// ── TOLL PROXY — PTV Developer Routing API (realne myto per kraj, oficjalne stawki UE) ──
//    Waypoints trasy + profil pojazdu → myto per kraj w EUR (PTV sam konwertuje waluty).
//    Klucz z config/toll.ptvKey (admin). Europejski dostawca, liczy TEŻ Polskę; darmowy
//    plan 500 wywołań/dzień. Kalkulator używa jako główne źródło; flat-rate = fallback.
const PTV_URL = "https://api.myptv.com/routing/v1/routes";

exports.tollProxy = onCall(
  { region: "europe-west1", timeoutSeconds: 60 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    if (!["admin", "dyspozytor"].includes(request.auth.token.role)) {
      throw new HttpsError("permission-denied", "Brak dostepu.");
    }
    const { waypoints, profile, plInRoute } = request.data || {};
    if (!Array.isArray(waypoints) || waypoints.length < 2) {
      throw new HttpsError("invalid-argument", "Wymagane min. 2 punkty trasy (lat,lng).");
    }

    const db = getFirestore();
    const cfg = (await db.doc("config/toll").get()).data() || {};
    const key = cfg.ptvKey || cfg.apiKey;
    if (!key) return { success: false, reason: "no-key" };

    const prof = profile || "EUR_TRUCK_7_49T"; // solówka 3,5-7,49t (Iveco 70C18)

    // Jedno wywołanie PTV — z opcjonalnym omijaniem płatnych (options[avoid]=TOLL).
    // withSections: TOLL_SECTIONS/SYSTEMS pobieramy TYLKO gdy trasa dotyka PL (do e-TOLL) —
    // dla długich tras zagr. (np. Berlin→Madryt, 2300 km) sekcje bardzo obciążają odpowiedź
    // PTV i przekraczały timeout. Bez PL sekcje są zbędne → lekki, szybki request.
    async function ptvRoute(avoidToll, withSections) {
      const p = new URLSearchParams();
      for (const w of waypoints) p.append("waypoints", `${Number(w.lat)},${Number(w.lng)}`);
      p.append("results", withSections ? "TOLL_COSTS,TOLL_SECTIONS,TOLL_SYSTEMS" : "TOLL_COSTS");
      p.append("profile", prof);
      if (avoidToll) p.append("options[avoid]", "TOLL");
      const resp = await fetch(`${PTV_URL}?${p.toString()}`, { headers: { apiKey: key }, signal: AbortSignal.timeout(50000) });
      if (!resp.ok) { console.error("tollProxy: PTV", resp.status, (await resp.text()).slice(0, 200)); return null; }
      const data = await resp.json();
      const costs = data?.toll?.costs || {};
      const systems = data?.toll?.systems || [];
      const sections = data?.toll?.sections || [];
      const perCountry = {};
      for (const c of (costs.countries || [])) {
        perCountry[String(c.countryCode || "??").toUpperCase()] = c.convertedPrice?.price ?? c.price?.price ?? 0;
      }
      // PL: policz koszt TYLKO systemu e-TOLL (państwowego). Pomija koncesje (A2
      // AWSA, A4 Stalexport) — kierowcy jeżdżą krajówkami, płacą tylko e-TOLL.
      // Sekcje niosą realną taryfę (~0,41 PLN/km = 0,095 €/km, zweryfikowane 2026-07-23).
      let plEtoll = 0, plEtollKm = 0, plHasEtoll = false;
      for (const s of sections) {
        if (String(s.countryCode || "").toUpperCase() !== "PL") continue;
        const sys = systems[s.tollSystemIndex] || {};
        const label = String(sys.operatorName || sys.name || "").toLowerCase();
        if (!label.includes("e-toll") && !label.includes("etoll")) continue; // koncesje pomijamy
        plHasEtoll = true;
        const cost = (s.costs && s.costs[0]) || {};
        plEtoll += cost.convertedPrice?.price ?? 0;
        plEtollKm += (s.officialDistance || 0) / 1000;
      }
      return {
        perCountry,
        plEtoll: Math.round(plEtoll * 100) / 100,
        plEtollKm: Math.round(plEtollKm * 10) / 10,
        plHasEtoll,
        total: costs.convertedPrice?.price ?? Object.values(perCountry).reduce((a, b) => a + b, 0),
        km: (data.distance || 0) / 1000,
        durationH: (data.travelTime || 0) / 3600,
      };
    }

    let tolled;
    try {
      // Jedno wywołanie: wariant płatny (per-kraj rozbicie). Sekcje e-TOLL tylko gdy trasa dotyka PL.
      // Wariant „landem" liczymy politycznie per kraj po stronie frontu (zerujemy myto w krajach
      // spoza listy) — NIE wołamy avoid=TOLL, bo globalny avoid dawał bezsensowne objazdy
      // (np. Berlin→Madryt przez Austrię, +1100 km). Dzięki temu też szybciej (1 wywołanie zamiast 2).
      tolled = await ptvRoute(false, !!plInRoute);
    } catch (e) {
      console.error("tollProxy: fetch error", e.message);
      return { success: false, reason: "fetch-error", error: e.message };
    }
    if (!tolled) return { success: false, reason: "api-error" };

    return {
      success: true,
      perCountry: tolled.perCountry, // wariant płatny = główne rozbicie
      plEtoll: tolled.plEtoll,       // PL: realny e-TOLL bez koncesji (nadpisuje PL)
      plEtollKm: tolled.plEtollKm,
      plHasEtoll: tolled.plHasEtoll,
      total: tolled.total,
      tolled,
      profile: prof,
    };
  }
);

// ── SET TOLL KEY (admin) — zapis klucza TollGuru bez czytania z klienta ──
exports.setTollKey = onCall(
  { region: "europe-west1" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    if (request.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");
    const { apiKey } = request.data || {};
    if (typeof apiKey !== "string") throw new HttpsError("invalid-argument", "Wymagany apiKey.");
    const db = getFirestore();
    await db.doc("config/toll").set({
      ptvKey: apiKey.trim(),      // klucz PTV Developer
      provider: "ptv",
      updatedAt: new Date().toISOString(),
      updatedBy: request.auth.token.email || null,
    }, { merge: true });
    return { success: true, hasKey: !!apiKey.trim() };
  }
);

// ── GPS CONFIG SETUP (one-time admin callable) ──
exports.setGpsConfig = onCall(
  { region: "europe-west1" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    if (request.auth.token.role !== "admin") throw new HttpsError("permission-denied", "Tylko admin.");

    const { group, username, password } = request.data || {};
    if (!group || !username || !password) {
      throw new HttpsError("invalid-argument", "Wymagane: group, username, password.");
    }

    await getFirestore().doc("config/gps").set({
      group, username, password,
      updatedAt: new Date().toISOString(),
      updatedBy: request.auth.uid,
    });

    console.log(`GPS config updated by ${request.auth.uid}`);
    return { success: true };
  }
);

// ═══════════════════════════════════════════════════════════════
// PARSER DDD — odczyt plików .ddd z tachografu / karty kierowcy
//   Trigger: onCall (client wywołuje po uploadzie do Storage)
//   Flow: client → Storage → wywołuje parseDddFile → Cloud Function
//         → readesm-js.convertToJson → ekstrakcja → dddFiles (Firestore)
//
// UWAGA: dane DDD NIE trafiają do driverActivities (live state Czas pracy).
//   DDD = archive snapshot per kierowca (do 365 dni historii). Wpisanie
//   do driverActivities zaburzyłoby compliance bieżącego tygodnia.
//   Surowe segmenty + summary zapisane w dddFiles, raport per kierowca
//   generowany w UI z compact daily ribbons.
//
// readesm-js v1.x zwraca obiekt z kluczami top-level per block class
// (Identification, CardDriverActivity, CardVehiclesUsed, ...) — NIE
// tablicę `blocks[]` jak zakładała poprzednia implementacja.
// ═══════════════════════════════════════════════════════════════

// TimeReal / BcdDate → ISO string (fallback gdy readesm-js zwraca raw)
function timeRealToIso(tr) {
  if (!tr) return null;
  if (typeof tr === "string") return tr;
  if (typeof tr === "number") return new Date(tr * 1000).toISOString();
  if (tr.timestamp) return new Date(tr.timestamp * 1000).toISOString();
  if (tr.date instanceof Date) return tr.date.toISOString();
  if (tr.year && tr.month) {
    try { return new Date(tr.year, (tr.month || 1) - 1, tr.day || 1).toISOString(); }
    catch { return null; }
  }
  return null;
}

// Wyciąga metadane karty kierowcy / pliku VU
function extractDddMetadata(parsed) {
  const meta = {
    fileType: "unknown",
    cardNumber: null,
    driverFirstName: null,
    driverSurname: null,
    driverName: null,
    vehicleVrn: null,
    cardValidityBegin: null,
    cardExpiryDate: null,
    periodStart: null,
    periodEnd: null,
  };
  if (!parsed) return meta;

  const appId = parsed.DriverCardApplicationIdentification;
  if (appId?.typeOfTachographCardId === "Driver Card") {
    meta.fileType = "card";
  } else if (parsed.VuOverview || parsed.VuIdentification) {
    meta.fileType = "vu";
  }

  const ident = parsed.Identification;
  if (ident) {
    meta.cardNumber = ident.cardNumber || null;
    if (ident.cardHolderName) {
      meta.driverFirstName = ident.cardHolderName.firstNames || null;
      meta.driverSurname = ident.cardHolderName.surname || null;
      meta.driverName = [meta.driverFirstName, meta.driverSurname].filter(Boolean).join(" ") || null;
    }
    meta.cardValidityBegin = typeof ident.cardValidityBegin === "string"
      ? ident.cardValidityBegin : timeRealToIso(ident.cardValidityBegin);
    meta.cardExpiryDate = typeof ident.cardExpiryDate === "string"
      ? ident.cardExpiryDate : timeRealToIso(ident.cardExpiryDate);
  }

  // VRN: VuOverview (pliki VU) → CardVehiclesUsed last record (karta kierowcy)
  if (parsed.VuOverview?.vehicleRegistrationNumber) {
    const vrn = parsed.VuOverview.vehicleRegistrationNumber;
    meta.vehicleVrn = vrn?.vehicleRegistrationNumber || (typeof vrn === "string" ? vrn : null);
  } else {
    const recs = parsed.CardVehiclesUsed?.CardVehicleRecord?.records;
    if (Array.isArray(recs) && recs.length > 0) {
      meta.vehicleVrn = recs[recs.length - 1]?.registration?.vehicleRegistrationNumber || null;
    }
  }

  // periodStart/End — z dailyRecords keys (deterministyczne, daty już ISO)
  const dailyRecords = parsed.CardDriverActivity?.CardActivityDailyRecord?.dailyRecords;
  if (dailyRecords && typeof dailyRecords === "object") {
    const dates = Object.keys(dailyRecords).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
    if (dates.length > 0) {
      meta.periodStart = dates[0];
      meta.periodEnd = dates[dates.length - 1];
    }
  }

  return meta;
}

// Lista pojazdów używanych przez kierowcę (CardVehiclesUsed)
// Każdy record: { vehicleVrn, vehicleId, country, from, to, odometerBegin, odometerEnd }
function extractDddVehicleRecords(parsed, vehicles = []) {
  const records = parsed?.CardVehiclesUsed?.CardVehicleRecord?.records;
  if (!Array.isArray(records)) return [];
  const plateToId = new Map();
  for (const v of vehicles) {
    const p = String(v.plate || "").replace(/\s+/g, "").toUpperCase();
    if (p && v.id) plateToId.set(p, v.id);
  }
  const out = [];
  for (const vr of records) {
    const vrn = vr?.registration?.vehicleRegistrationNumber || null;
    if (!vrn) continue;
    // "From X To Y" albo sam "From X" — okres OTWARTY (trasa w toku w chwili zgrania karty).
    // Wcześniej regex wymagał obu dat, więc otwarty okres dawał from=to=null i cały rekord
    // był pomijany niżej → dni na końcu pliku zostawały BEZ vehicleId (bug 2026-09-13:
    // 359 sierot w 60 dniach, w tym 129 segmentów jazdy).
    const use = String(vr.vehicleUse || "");
    const mFrom = use.match(/From (\d{4}-\d{2}-\d{2})/);
    const mTo = use.match(/To (\d{4}-\d{2}-\d{2})/);
    const m = mFrom ? [null, mFrom[1], mTo ? mTo[1] : null] : null;
    const odoBegin = parseInt(String(vr.vehicleOdometerBegin || "").replace(/[^\d]/g, ""), 10);
    const odoEnd = parseInt(String(vr.vehicleOdometerEnd || "").replace(/[^\d]/g, ""), 10);
    out.push({
      vehicleVrn: vrn,
      vehicleId: plateToId.get(vrn.replace(/\s+/g, "").toUpperCase()) || null,
      country: vr?.registration?.vehicleRegistrationNation || null,
      from: m ? m[1] : null,
      to: m ? m[2] : null,          // null = okres otwarty (patrz wyżej)
      odometerBegin: Number.isFinite(odoBegin) ? odoBegin : null,
      odometerEnd: Number.isFinite(odoEnd) ? odoEnd : null,
    });
  }
  return out;
}

// Buduje raport dzienny: compact segments (do narysowania 24h ribbon w UI)
// + sumy minut per dzień + km + total summary.
//
// Format compact (fromMin/durMin zamiast ISO timestamps) żeby cały dokument
// dddFiles zmieścił się w limicie Firestore 1 MB. Dla pliku 365-dniowego
// ~4500 segmentów × ~30 bytes = ~140 KB.
//
// Mapowanie kodów tachografu → naszych typów:
//   activityCode 0 = break/rest → "rest"
//   activityCode 1 = available  → "avail"
//   activityCode 2 = work       → "work"
//   activityCode 3 = driving    → "drive"
//
// Czas Gen2 tachografu jest w UTC. Lokalny PL = UTC+1 zima / UTC+2 lato.
function computeDddDailyReport(parsed, vehicles = [], downloadCutoff = null) {
  const typeMap = { 0: "rest", 1: "avail", 2: "work", 3: "drive" };
  const dailyRecords = parsed?.CardDriverActivity?.CardActivityDailyRecord?.dailyRecords;
  const dailyTotals = {};

  // Map: data → który pojazd kierowca prowadził (z CardVehiclesUsed)
  const vehicleRecords = extractDddVehicleRecords(parsed, vehicles);
  // Ostatni dzień, dla którego plik ma aktywności — domyka okresy bez daty końcowej.
  const lastActivityDay = Object.keys(dailyRecords || {})
    .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .pop() || new Date().toISOString().slice(0, 10);
  const vehicleByDate = {};
  for (const vr of vehicleRecords) {
    if (!vr.from || !vr.vehicleVrn) continue;      // brak daty KOŃCOWEJ już nie dyskwalifikuje
    let cur = new Date(vr.from + "T00:00:00Z");
    const end = new Date((vr.to || lastActivityDay) + "T00:00:00Z");
    while (cur <= end) {
      const day = cur.toISOString().slice(0, 10);
      if (!vehicleByDate[day]) {
        vehicleByDate[day] = { vehicleVrn: vr.vehicleVrn, vehicleId: vr.vehicleId };
      }
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
  }

  // Walk daily activity records
  if (dailyRecords && typeof dailyRecords === "object") {
    for (const [day, rec] of Object.entries(dailyRecords)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const segs = rec?.ActivityChangeInfo?.records;
      if (!Array.isArray(segs)) continue;

      const veh = vehicleByDate[day] || { vehicleVrn: null, vehicleId: null };
      const slot = {
        drive: 0, work: 0, rest: 0, avail: 0, km: 0,
        vehicleVrn: veh.vehicleVrn,
        vehicleId: veh.vehicleId,
        segments: [],
      };

      for (const r of segs) {
        const type = typeMap[r.activityCode];
        if (!type) continue;
        const fromStr = r.from;
        const durStr = r.duration;
        if (!fromStr || !durStr) continue;
        const [fH, fM] = fromStr.split(":").map(Number);
        const [dH, dM] = durStr.split(":").map(Number);
        if (![fH, fM, dH, dM].every(Number.isFinite)) continue;
        const fromMin = fH * 60 + fM;
        const durMin = dH * 60 + dM;
        if (durMin === 0) continue;
        slot[type] += durMin;
        slot.segments.push({ type, fromMin, durMin });
      }

      dailyTotals[day] = slot;
    }
  }

  // km per dzień z vehicleRecords (single-day records — typowe dla kart)
  for (const vr of vehicleRecords) {
    if (vr.from && vr.from === vr.to && vr.odometerBegin != null && vr.odometerEnd != null) {
      const day = vr.from;
      const km = vr.odometerEnd - vr.odometerBegin;
      if (km <= 0) continue;
      if (!dailyTotals[day]) {
        dailyTotals[day] = { drive: 0, work: 0, rest: 0, avail: 0, km: 0,
                             vehicleVrn: vr.vehicleVrn, vehicleId: vr.vehicleId, segments: [] };
      }
      dailyTotals[day].km += km;
      if (!dailyTotals[day].vehicleVrn) dailyTotals[day].vehicleVrn = vr.vehicleVrn;
      if (!dailyTotals[day].vehicleId) dailyTotals[day].vehicleId = vr.vehicleId;
    }
  }

  // Fix dnia POBRANIA karty: readesm-js rozciąga ostatnią (otwartą) czynność dnia
  // do północy (fromMin+durMin = 1440). Dla dnia zgrania to fałsz — karta przestała
  // rejestrować w momencie pobrania (~godzina z nazwy pliku C_YYYYMMDD_HHMM), nie o 24:00.
  // Bez tego dzień pobrania pokazywał np. 18h34 jazdy (13h+ phantom) → false compliance.
  // Urywamy TYLKO gdy ostatni segment realnie sięga północy i cutoff mieści się w nim.
  if (downloadCutoff && dailyTotals[downloadCutoff.day]) {
    const slot = dailyTotals[downloadCutoff.day];
    const segs = slot.segments;
    if (segs.length) {
      const last = segs[segs.length - 1];
      const lastEnd = last.fromMin + last.durMin;
      if (lastEnd >= 1440 && downloadCutoff.min > last.fromMin && downloadCutoff.min < lastEnd) {
        const trimmedDur = downloadCutoff.min - last.fromMin;
        slot[last.type] -= (last.durMin - trimmedDur);
        last.durMin = trimmedDur;
      }
    }
  }

  // Total summary
  const summary = {
    totalDriveMin: 0, totalWorkMin: 0, totalRestMin: 0, totalAvailMin: 0,
    totalKm: 0, daysWorked: 0, daysWithCard: 0, vehiclesUsed: [],
  };
  const vrnSet = new Set();
  let totalSegments = 0;
  for (const day of Object.keys(dailyTotals)) {
    const d = dailyTotals[day];
    summary.totalDriveMin += d.drive;
    summary.totalWorkMin += d.work;
    summary.totalRestMin += d.rest;
    summary.totalAvailMin += d.avail;
    summary.totalKm += d.km;
    summary.daysWithCard++;
    if (d.drive > 0) summary.daysWorked++;
    if (d.vehicleVrn) vrnSet.add(d.vehicleVrn);
    totalSegments += d.segments.length;
  }
  summary.vehiclesUsed = Array.from(vrnSet);

  return { dailyTotals, vehicleRecords, summary, totalSegments };
}

exports.parseDddFile = onCall(
  { region: "europe-west1", memory: "512MiB", timeoutSeconds: 120 },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Musisz byc zalogowany.");
    }
    const callerRole = request.auth.token.role;
    if (!["admin", "dyspozytor"].includes(callerRole)) {
      throw new HttpsError("permission-denied", "Brak dostepu do parsera DDD.");
    }
    const { storagePath, originalFileName } = request.data || {};
    if (!storagePath) {
      throw new HttpsError("invalid-argument", "Wymagany: storagePath");
    }

    console.log(`[DDD parse] Starting for ${storagePath}`);

    const bucket = getStorage().bucket();
    const file = bucket.file(storagePath);
    const [exists] = await file.exists();
    if (!exists) {
      throw new HttpsError("not-found", `Plik nie istnieje: ${storagePath}`);
    }
    const [buffer] = await file.download();
    const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);

    // readesm-js czasem rzuca RangeError przy końcowym BlockParseError, ale
    // parsed obiekt zawiera już większość bloków. Próbujemy czytać dalej.
    let parsed;
    try {
      const { convertToJson } = require("readesm-js");
      parsed = convertToJson(arrayBuffer);
    } catch (e) {
      console.warn(`[DDD parse] readesm-js threw (continuing if parsed partial): ${e.message}`);
    }
    if (!parsed) {
      throw new HttpsError("internal", "Nie udało się sparsować pliku DDD.");
    }

    const db = getFirestore();
    const fleetSnap = await db.doc("fleet/data").get();
    const vehicles = fleetSnap.data()?.fleetv2_vehicles || [];

    // ═══ VU (pamięć pojazdu / plik M_) — osobna ścieżka ═══
    // readesm-js NIE obsługuje Gen2 V2 (nowoczesne tachografy). Własny parser
    // `lib/vuParser.js` (zdekodowany format record-array wg Annex 1C) czyta pełną treść:
    // identyfikacja + aktywności dobowe (slot kierowcy) + karty + liczniki zdarzeń.
    // Fallback metadanych = nazwa pliku (M_YYYYMMDD_HHMM_VRN_VIN.DDD). Surowy plik archiwizowany.
    const vuBaseName = (originalFileName || storagePath.split("/").pop() || "");
    const isVuFile = (buffer.length > 0 && buffer[0] === 0x76) || /^M_/i.test(vuBaseName);
    if (isVuFile) {
      let vu = null;
      try { const { parseVuFile } = require("./lib/vuParser"); vu = parseVuFile(buffer); }
      catch (e) { console.warn(`[DDD parse] VU parser error: ${e.message}`); }

      // Nazwa pliku jako fallback (i preferowana dla VRN/VIN — czysta, bez znaków sterujących)
      const vm = vuBaseName.match(/^M_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})_(.+)_([A-HJ-NPR-Z0-9]{17})\.ddd$/i);
      const fnDate = vm ? `${vm[1]}-${vm[2]}-${vm[3]}` : null;
      const vuVrn = (vm && vm[6].replace(/_/g, " ").trim()) || vu?.vrn || null;
      const vin = (vm && vm[7]) || vu?.vin || null;
      const downloadDate = fnDate || (vu?.downloadTime ? vu.downloadTime.slice(0, 10) : null);
      const periodEnd = (vu?.periodEnd ? vu.periodEnd.slice(0, 10) : null) || downloadDate;

      // Mapuj karty kierowców → nazwiska (z driverHistory floty)
      const drivers = (vu?.drivers || []).map((d) => {
        let name = null;
        outer: for (const v of vehicles) {
          for (const h of (v.driverHistory || [])) {
            if (h?.cardNumber && String(h.cardNumber).trim() === d.cardNumber) { name = h.name || null; break outer; }
          }
        }
        return { cardNumber: d.cardNumber, insertions: d.insertions, name };
      });

      const hasContent = !!(vu && vu.days && vu.days.length);
      const vuDoc = {
        storagePath,
        originalFileName: vuBaseName,
        uploadedBy: request.auth.token.email || request.auth.uid,
        uploadedAt: new Date().toISOString(),
        fileSize: buffer.length,
        fileType: "vu",
        vehicleVrn: vuVrn,
        vin: vin || null,
        driverName: null,
        cardNumber: null,
        periodStart: (vu?.periodStart ? vu.periodStart.slice(0, 10) : null),
        periodEnd,                 // kotwica 90 dni
        downloadDate,
        downloadTime: vu?.downloadTime || null,
        activitiesCount: hasContent ? vu.days.length : 0,
        vuDays: hasContent ? vu.days : [],
        vuDrivers: drivers,
        vuEventCounts: vu?.eventCounts || { events: 0, faults: 0, overspeed: 0 },
        vuSummary: vu?.summary || null,
        parseStatus: hasContent ? "success" : "vu_metadata_only",
        vuNote: hasContent ? null : "Nie udało się odczytać aktywności VU — zapisano metadane z nazwy pliku; surowy plik zarchiwizowany.",
      };
      const vuRef = await db.collection("dddFiles").add(vuDoc);
      console.log(`[DDD parse] OK VU fileId=${vuRef.id} vrn=${vuVrn} days=${vuDoc.activitiesCount} drivers=${drivers.length} events=${JSON.stringify(vuDoc.vuEventCounts)} level=${vuDoc.parseStatus}`);
      return { ok: true, fileId: vuRef.id, fileType: "vu", vehicleVrn: vuVrn, downloadDate, days: vuDoc.activitiesCount, parseStatus: vuDoc.parseStatus };
    }

    const metadata = extractDddMetadata(parsed);
    // Czas pobrania karty z nazwy pliku (C_YYYYMMDD_HHMM_...) — do urwania ostatniej
    // czynności dnia pobrania (readesm rozciąga ją do północy → fałszywa jazda).
    // Godzina jest w tej samej strefie co segmenty (UTC tachografu).
    const fname = originalFileName || storagePath.split("/").pop() || "";
    const dlMatch = fname.match(/^[A-Za-z]_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})/);
    const downloadCutoff = dlMatch
      ? { day: `${dlMatch[1]}-${dlMatch[2]}-${dlMatch[3]}`, min: (+dlMatch[4]) * 60 + (+dlMatch[5]) }
      : null;
    const { dailyTotals, vehicleRecords, summary, totalSegments } =
      computeDddDailyReport(parsed, vehicles, downloadCutoff);

    // Zapisz dokument z pełnymi danymi raportu w jednym dddFiles document
    const dddDoc = {
      storagePath,
      originalFileName: originalFileName || storagePath.split("/").pop(),
      uploadedBy: request.auth.token.email || request.auth.uid,
      uploadedAt: new Date().toISOString(),
      fileSize: buffer.length,
      ...metadata,
      activitiesCount: totalSegments,
      vehicleRecords,
      dailyTotals,
      summary,
      parseStatus: "success",
    };
    const dddRef = await db.collection("dddFiles").add(dddDoc);

    console.log(`[DDD parse] OK fileId=${dddRef.id} type=${metadata.fileType} segments=${totalSegments} days=${summary.daysWithCard} drive=${summary.totalDriveMin}min km=${summary.totalKm}`);

    // ── 2026-05-08: DDD → driverActivities (compliance live, decyzja zrewidowana 2026-05-05).
    // Pakiet Mobilności wymaga compliance opartego na danych tachografu.
    // GPS/CSV są źródłem live (gdy kierowca w trasie), DDD = nadrzędne źródło prawdy gdy wraca do bazy.
    // preferDddSegments w czasPracy.js wycinka GPS/CSV w zakresach pokrytych przez DDD.
    let activitiesWritten = 0;
    let driverEmail = null;
    let matchMethod = null;

    // Priorytet 1: po cardNumber (deterministyczne, niezależne od pisowni nazwiska)
    const targetCard = (metadata.cardNumber || "").trim();
    if (targetCard) {
      outerCard: for (const v of vehicles) {
        for (const d of (v.driverHistory || [])) {
          if (d?.cardNumber && String(d.cardNumber).trim() === targetCard && d?.email) {
            driverEmail = d.email;
            matchMethod = "cardNumber";
            break outerCard;
          }
        }
      }
    }

    // Priorytet 2 (fallback): po nazwie (case-insensitive trim)
    if (!driverEmail && metadata.driverName) {
      const targetName = metadata.driverName.trim().toLowerCase();
      outerName: for (const v of vehicles) {
        for (const d of (v.driverHistory || [])) {
          if (d?.name?.trim().toLowerCase() === targetName && d?.email) {
            driverEmail = d.email;
            matchMethod = "name";
            break outerName;
          }
        }
      }
    }

    if (!driverEmail) {
      console.warn(`[DDD parse] No driverEmail found for cardNumber=${targetCard}, name=${metadata.driverName} — skipping driverActivities write`);
    } else {
      console.log(`[DDD parse] Matched driver by ${matchMethod}: ${driverEmail}`);
      // Reupload safety: usuń stare segmenty source=ddd dla tego kierowcy w zakresie pliku.
      // Single-field query (driverEmail) — composite filter w JS, żeby uniknąć wymogu
      // composite index w Firestore. Per kierowca segmenty są małą collection (~5000 max).
      if (metadata.periodStart && metadata.periodEnd) {
        const startISO = new Date(metadata.periodStart + "T00:00:00Z").toISOString();
        const endISO = new Date(metadata.periodEnd + "T23:59:59.999Z").toISOString();
        const oldSnap = await db.collection("driverActivities")
          .where("driverEmail", "==", driverEmail)
          .get();
        const toDelete = oldSnap.docs.filter(d => {
          const data = d.data();
          return data.source === "ddd" && data.startTs >= startISO && data.startTs <= endISO;
        });
        if (toDelete.length > 0) {
          let delBatch = db.batch();
          let delCount = 0;
          for (const d of toDelete) {
            delBatch.delete(d.ref);
            delCount++;
            if (delCount % 400 === 0) {
              await delBatch.commit();
              delBatch = db.batch();
            }
          }
          if (delCount % 400 !== 0) await delBatch.commit();
          console.log(`[DDD parse] Replaced ${toDelete.length} old DDD activities for ${driverEmail} ${metadata.periodStart}→${metadata.periodEnd}`);
        }
      }

      // Insert nowe segmenty z source=ddd
      // Zapas na wypadek dnia bez bloku "Vehicles Used" w pliku (np. doba samego
      // odpoczynku poza pojazdem): pojazd bierzemy z przypisania kierowcy na ten dzień.
      // Bez tego segment rodzi się bez `vehicleId` i wypada z widoku timeline, który
      // filtruje po pojeździe (bug 2026-09-13).
      const vehicleForDay = (day) => {
        if (!driverEmail) return null;
        const em = String(driverEmail).toLowerCase();
        for (const v of vehicles) {
          for (const d of (v.driverHistory || [])) {
            if (!d?.email || String(d.email).toLowerCase() !== em) continue;
            const from = d.from || "0000-01-01";
            const to = d.to || "9999-12-31";
            if (day >= from && day <= to) return v.id;
          }
        }
        return null;
      };
      let batch = db.batch();
      let writeCount = 0;
      let rescuedByDriver = 0;
      for (const [day, slot] of Object.entries(dailyTotals)) {
        let vehicleId = slot.vehicleId || null;
        if (!vehicleId) { vehicleId = vehicleForDay(day); if (vehicleId) rescuedByDriver++; }
        for (const seg of slot.segments) {
          const startMs = Date.UTC(
            +day.slice(0,4), +day.slice(5,7) - 1, +day.slice(8,10),
            Math.floor(seg.fromMin / 60), seg.fromMin % 60, 0
          );
          const endMs = startMs + seg.durMin * 60000;
          const ref = db.collection("driverActivities").doc();
          batch.set(ref, {
            driverEmail,
            driverName: metadata.driverName,
            vehicleId,
            type: seg.type,
            startTs: new Date(startMs).toISOString(),
            endTs: new Date(endMs).toISOString(),
            source: "ddd",
            dddFileId: dddRef.id,
            distanceKm: 0,
            address: null,
            createdAt: new Date().toISOString(),
          });
          writeCount++;
          activitiesWritten++;
          if (writeCount >= 400) {
            await batch.commit();
            batch = db.batch();
            writeCount = 0;
          }
        }
      }
      if (writeCount > 0) await batch.commit();
      console.log(`[DDD parse] Wrote ${activitiesWritten} segments to driverActivities (source=ddd, driver=${driverEmail})`);
      const daysNoVehicle = Object.entries(dailyTotals).filter(([, sl]) => !sl.vehicleId).length;
      if (daysNoVehicle || rescuedByDriver) {
        console.log(`[DDD parse] vehicleId: ${daysNoVehicle} dni bez pojazdu w pliku, ${rescuedByDriver} uzupełnionych z przypisania kierowcy`);
      }
    }

    return {
      success: true,
      fileId: dddRef.id,
      metadata,
      activitiesCount: totalSegments,
      activitiesWritten,
      driverEmail,
      summary,
    };
  }
);

// ═══════════════════════════════════════════════════════════════
// WHATSAPP BUSINESS CLOUD API — wysyłka i odbiór wiadomości
//   sendWhatsappMessage — onCall, admin/dyspozytor wysyła do kierowcy
//   whatsappWebhook     — onRequest, Meta push (incoming + delivery status)
// ═══════════════════════════════════════════════════════════════

const WHATSAPP_TOKEN          = defineSecret("WHATSAPP_TOKEN");
const WHATSAPP_PHONE_ID       = defineSecret("WHATSAPP_PHONE_ID");
const WHATSAPP_APP_SECRET     = defineSecret("WHATSAPP_APP_SECRET");
const WHATSAPP_VERIFY_TOKEN   = defineSecret("WHATSAPP_VERIFY_TOKEN");

const WA_API_VERSION = "v25.0";
const WA_ROOM_PREFIX = "whatsapp_"; // chatRooms/whatsapp_{driverUid}

// Helper — wywołanie Graph API z payloadem
async function callWhatsappApi(phoneId, token, payload) {
  const url = `https://graph.facebook.com/${WA_API_VERSION}/${phoneId}/messages`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  const body = await resp.text();
  let data;
  try { data = JSON.parse(body); } catch { data = { raw: body }; }
  if (!resp.ok) {
    const errMsg = data?.error?.message || `HTTP ${resp.status}`;
    const errCode = data?.error?.code || resp.status;
    const errType = data?.error?.type || "";
    const errDetails = data?.error?.error_data?.details || "";
    const fbtrace = data?.error?.fbtrace_id || "";
    // Log błąd Mety do GCP Logging — bez dump'owania całego HTML jeśli dostaliśmy stronę
    const rawPreview = typeof data?.raw === "string" ? data.raw.slice(0, 200) + "..." : null;
    console.error("[WA send] Meta API error", {
      status: resp.status,
      code: errCode,
      type: errType,
      message: errMsg,
      details: errDetails,
      fbtrace,
      ...(rawPreview ? { rawPreview } : {}),
    });
    const fullMsg = errDetails ? `${errMsg} — ${errDetails}` : errMsg;
    throw new HttpsError("internal", `WhatsApp API (${errCode}): ${fullMsg}`, { code: errCode, type: errType });
  }
  return data;
}

// Helper — zapewnia że pokój kierowcy istnieje (shared dla wszystkich dyspozytorów)
async function ensureWhatsappRoom(driverUid, driverData) {
  const db = getFirestore();
  const roomId = `${WA_ROOM_PREFIX}${driverUid}`;
  const roomRef = db.doc(`chatRooms/${roomId}`);
  const snap = await roomRef.get();
  if (!snap.exists) {
    await roomRef.set({
      id: roomId,
      type: "whatsapp",
      channel: "whatsapp",
      name: driverData?.displayName || driverData?.email || "Kierowca",
      driverUid,
      driverEmail: driverData?.email || null,
      whatsappNumber: driverData?.whatsappNumber || null,
      members: [driverUid], // dyspozytorzy widzą przez type==="whatsapp"
      createdAt: new Date().toISOString(),
      lastMessageAt: new Date().toISOString(),
      lastMessagePreview: "",
    });
  }
  return roomRef;
}

// ── sendWhatsappMessage — onCall ──
// Request data:
//   { driverUid, type: "text"|"location"|"template", content: {...}, frachtId? }
// type="text":     content = { body: "...", signature?: "Agnieszka Wrona" }
// type="location": content = { latitude, longitude, name?, address? }
// type="template": content = { templateName, languageCode, components: [...] }
exports.sendWhatsappMessage = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 30,
    secrets: [WHATSAPP_TOKEN, WHATSAPP_PHONE_ID],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz być zalogowany.");
    const callerRole = request.auth.token.role;
    if (!["admin", "dyspozytor"].includes(callerRole)) {
      throw new HttpsError("permission-denied", "Tylko admin/dyspozytor może wysyłać wiadomości.");
    }

    const { driverUid, type, content, frachtId } = request.data || {};
    if (!driverUid || !type || !content) {
      throw new HttpsError("invalid-argument", "Wymagane: driverUid, type, content.");
    }
    if (!["text", "location", "template"].includes(type)) {
      throw new HttpsError("invalid-argument", `Nieprawidłowy typ: ${type}`);
    }

    const db = getFirestore();
    const driverSnap = await db.doc(`users/${driverUid}`).get();
    if (!driverSnap.exists) throw new HttpsError("not-found", "Kierowca nie istnieje.");
    const driver = driverSnap.data();
    const toNumber = driver.whatsappNumber;
    if (!toNumber) throw new HttpsError("failed-precondition", "Kierowca nie ma przypisanego numeru WhatsApp.");

    // Pobierz nadawcę
    const senderSnap = await db.doc(`users/${request.auth.uid}`).get();
    const sender = senderSnap.exists ? senderSnap.data() : {};
    const senderName = sender.displayName || sender.name || (sender.email || "").split("@")[0] || "Dyspozytor";

    // Zbuduj payload Meta
    let payload;
    let previewText = "";
    if (type === "text") {
      // Dyspozytor podpisuje treść na początku: *Imię Nazwisko:*\n{body}
      const rawBody = content.body || "";
      const useSignature = content.signature !== false; // default true
      const finalBody = useSignature ? `*${senderName}:*\n${rawBody}` : rawBody;
      payload = {
        messaging_product: "whatsapp",
        to: toNumber,
        type: "text",
        text: { body: finalBody, preview_url: true },
      };
      previewText = rawBody.slice(0, 80);
    } else if (type === "location") {
      const lat = Number(content.latitude);
      const lng = Number(content.longitude);
      if (isNaN(lat) || isNaN(lng)) throw new HttpsError("invalid-argument", "latitude/longitude muszą być liczbami.");
      payload = {
        messaging_product: "whatsapp",
        to: toNumber,
        type: "location",
        location: {
          latitude: lat,
          longitude: lng,
          ...(content.name ? { name: content.name } : {}),
          ...(content.address ? { address: content.address } : {}),
        },
      };
      previewText = `📍 ${content.name || "Lokalizacja"}`;
    } else if (type === "template") {
      if (!content.templateName) throw new HttpsError("invalid-argument", "templateName wymagane.");
      payload = {
        messaging_product: "whatsapp",
        to: toNumber,
        type: "template",
        template: {
          name: content.templateName,
          language: { code: content.languageCode || "pl" },
          ...(content.components ? { components: content.components } : {}),
        },
      };
      previewText = `📋 ${content.templateName}`;
    }

    // Wyślij przez Graph API
    const apiResp = await callWhatsappApi(
      WHATSAPP_PHONE_ID.value(),
      WHATSAPP_TOKEN.value(),
      payload
    );
    const wamid = apiResp?.messages?.[0]?.id || null;

    // Zapewnij pokój i zapisz wiadomość
    const roomRef = await ensureWhatsappRoom(driverUid, { ...driver, uid: driverSnap.id });
    const now = new Date().toISOString();
    const msgRef = roomRef.collection("messages").doc();
    const msgDoc = {
      id: msgRef.id,
      channel: "whatsapp",
      direction: "outbound",
      type,
      senderId: request.auth.uid,
      senderName,
      senderEmail: sender.email || null,
      timestamp: now,
      waMessageId: wamid,
      deliveryStatus: "sent",
      ...(type === "text" ? { text: content.body || "", signed: true } : {}),
      ...(type === "location" ? { location: { latitude: Number(content.latitude), longitude: Number(content.longitude), name: content.name || null, address: content.address || null } } : {}),
      ...(type === "template" ? { template: { name: content.templateName, language: content.languageCode || "pl" } } : {}),
      ...(frachtId ? { frachtId } : {}),
    };
    await msgRef.set(msgDoc);
    await roomRef.update({
      lastMessageAt: now,
      lastMessagePreview: previewText,
      lastSender: sender.email || request.auth.uid,
    });

    return { success: true, wamid, messageId: msgRef.id, roomId: roomRef.id };
  }
);

// ── whatsappWebhook — onRequest (HTTPS) ──
// GET  → weryfikacja Meta (hub.challenge)
// POST → przychodzące wiadomości + statusy dostawy
exports.whatsappWebhook = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 30,
    secrets: [WHATSAPP_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN],
    cors: false,
  },
  async (req, res) => {
    try {
      // ── GET: weryfikacja webhooka przez Metę ──
      if (req.method === "GET") {
        const mode = req.query["hub.mode"];
        const token = req.query["hub.verify_token"];
        const challenge = req.query["hub.challenge"];
        if (mode === "subscribe" && token === WHATSAPP_VERIFY_TOKEN.value()) {
          console.log("[WA webhook] verified");
          return res.status(200).send(challenge);
        }
        console.warn("[WA webhook] verify failed", { mode, token: token ? "***" : null });
        return res.status(403).send("Forbidden");
      }

      if (req.method !== "POST") {
        return res.status(405).send("Method not allowed");
      }

      // ── Weryfikacja HMAC X-Hub-Signature-256 ──
      const signature = req.get("x-hub-signature-256") || "";
      const rawBody = req.rawBody ? req.rawBody.toString("utf8") : JSON.stringify(req.body || {});
      const expected = "sha256=" + crypto
        .createHmac("sha256", WHATSAPP_APP_SECRET.value())
        .update(rawBody)
        .digest("hex");
      if (signature !== expected) {
        console.warn("[WA webhook] signature mismatch");
        return res.status(401).send("Invalid signature");
      }

      const body = req.body || {};
      const db = getFirestore();

      // Meta webhook struktura: entry[0].changes[0].value
      for (const entry of body.entry || []) {
        for (const change of entry.changes || []) {
          const value = change.value || {};

          // ── messages[]: przychodzące od kierowcy ──
          for (const msg of value.messages || []) {
            const from = msg.from; // numer WhatsApp bez +
            const wamid = msg.id;
            const ts = msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : new Date().toISOString();

            // Znajdź kierowcę po numerze
            const driversSnap = await db.collection("users")
              .where("whatsappNumber", "==", from)
              .limit(1)
              .get();
            if (driversSnap.empty) {
              console.warn(`[WA webhook] nieznany numer ${from}`);
              continue;
            }
            const driverDoc = driversSnap.docs[0];
            const driver = { uid: driverDoc.id, ...driverDoc.data() };
            const roomRef = await ensureWhatsappRoom(driver.uid, driver);

            // Dedup po wamid
            const existing = await roomRef.collection("messages").where("waMessageId", "==", wamid).limit(1).get();
            if (!existing.empty) continue;

            const msgRef = roomRef.collection("messages").doc();
            const base = {
              id: msgRef.id,
              channel: "whatsapp",
              direction: "inbound",
              senderId: driver.uid,
              senderName: driver.displayName || driver.email || from,
              timestamp: ts,
              waMessageId: wamid,
              deliveryStatus: "delivered",
            };
            let previewText = "";

            if (msg.type === "text") {
              await msgRef.set({ ...base, type: "text", text: msg.text?.body || "" });
              previewText = (msg.text?.body || "").slice(0, 80);
            } else if (msg.type === "location") {
              await msgRef.set({
                ...base, type: "location",
                location: { latitude: msg.location?.latitude, longitude: msg.location?.longitude, name: msg.location?.name || null, address: msg.location?.address || null },
              });
              previewText = "📍 Lokalizacja";
            } else if (["image", "document", "audio", "video", "voice"].includes(msg.type)) {
              const media = msg[msg.type] || {};
              await msgRef.set({
                ...base, type: msg.type,
                media: { mediaId: media.id, mimeType: media.mime_type, caption: media.caption || null, filename: media.filename || null },
              });
              previewText = msg.type === "image" ? "🖼️ Zdjęcie" :
                           msg.type === "document" ? `📄 ${media.filename || "Dokument"}` :
                           msg.type === "audio" || msg.type === "voice" ? "🎤 Głosówka" :
                           msg.type === "video" ? "🎥 Film" : `📎 ${msg.type}`;
            } else {
              await msgRef.set({ ...base, type: msg.type, raw: msg });
              previewText = `📎 ${msg.type}`;
            }

            await roomRef.update({
              lastMessageAt: ts,
              lastMessagePreview: previewText,
              lastSender: driver.email || driver.uid,
            });
          }

          // ── statuses[]: delivery status updates ──
          for (const st of value.statuses || []) {
            const wamid = st.id;
            const status = st.status; // sent | delivered | read | failed
            const ts = st.timestamp ? new Date(Number(st.timestamp) * 1000).toISOString() : new Date().toISOString();

            // Log KAŻDY status — szczególnie błędy dostarczenia od Mety
            console.log("[WA webhook] status update", {
              wamid: wamid?.slice(-20),
              status,
              recipient: st.recipient_id,
              ts,
              ...(st.errors?.[0] ? {
                errorCode: st.errors[0].code,
                errorTitle: st.errors[0].title,
                errorMessage: st.errors[0].message,
                errorDetails: st.errors[0].error_data?.details,
              } : {}),
            });

            // Znajdź wiadomość po wamid — skanujemy pokoje WhatsApp
            const roomsSnap = await db.collection("chatRooms").where("channel", "==", "whatsapp").get();
            let found = false;
            for (const roomDoc of roomsSnap.docs) {
              const msgsSnap = await roomDoc.ref.collection("messages")
                .where("waMessageId", "==", wamid)
                .limit(1)
                .get();
              if (!msgsSnap.empty) {
                await msgsSnap.docs[0].ref.update({
                  deliveryStatus: status,
                  [`deliveryTimes.${status}`]: ts,
                  ...(status === "failed" && st.errors?.[0] ? { deliveryError: st.errors[0] } : {}),
                });
                found = true;
                break;
              }
            }
            if (!found) {
              console.warn("[WA webhook] status: wamid nie znaleziony w bazie", { wamid: wamid?.slice(-20), status, roomsScanned: roomsSnap.size });
            }
          }
        }
      }

      return res.status(200).send("OK");
    } catch (e) {
      console.error("[WA webhook] error:", e);
      // 200 mimo błędu — Meta nie retryuje bez sensu
      return res.status(200).send("ERR");
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// TRACKER DATA — publiczny endpoint dla trackera klienta
//   Token w URL jest jedyną formą autoryzacji (losowy UUID).
//   Zwraca: nr zlecenia, % trasy, km do celu, ETA uwzględniającą
//   wymagane przerwy kierowcy (rozp. 561/2006 — uproszczone).
// ═══════════════════════════════════════════════════════════════

function parseGeoStringBackend(geo) {
  if (!geo || typeof geo !== "string") return null;
  const [latStr, lngStr] = geo.split(",").map(s => s.trim());
  const lat = Number(latStr), lng = Number(lngStr);
  if (isNaN(lat) || isNaN(lng)) return null;
  return { lat, lng };
}

async function geocodeAddress(query) {
  if (!query || !String(query).trim()) return null;
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(String(query))}`;
    const resp = await fetch(url, {
      headers: { "User-Agent": "FleetStat/1.0 (fleetstat.pl)" },
      signal: AbortSignal.timeout(10000),
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!Array.isArray(data) || data.length === 0) return null;
    return { lat: parseFloat(data[0].lat), lng: parseFloat(data[0].lon) };
  } catch {
    return null;
  }
}

async function osrmRoute(from, to) {
  return osrmMultiRoute([from, to]);
}

// Multi-waypoint routing — np. pos → R1 → R2 (przez R1 jako waypoint).
// Zwraca sumaryczny dystans i czas dla całej trasy.
async function osrmMultiRoute(points) {
  if (!Array.isArray(points) || points.length < 2) return null;
  if (points.some(p => !p || typeof p.lat !== "number" || typeof p.lng !== "number")) return null;
  try {
    const coords = points.map(p => `${p.lng},${p.lat}`).join(";");
    const url = `https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!resp.ok) return null;
    const data = await resp.json();
    const r = data?.routes?.[0];
    if (!r) return null;
    return { distanceKm: r.distance / 1000, durationMin: r.duration / 60 };
  } catch {
    return null;
  }
}

function normalizeSegmentBackend(s, nowIso) {
  const startTs = s.startTs || s.start;
  const endTs = s.endTs || s.end || nowIso;
  const startMs = new Date(startTs).getTime();
  const endMs = new Date(endTs).getTime();
  return {
    type: s.type || "avail",
    source: s.source || "unknown",
    startMs,
    endMs,
    durMin: Math.max(0, Math.round((endMs - startMs) / 60000)),
  };
}

// Oblicza: continuousDrive (min od ostatniej przerwy >= 45min rest)
//          dailyDrive (min od ostatniego >= 9h rest / fallback 24h w tył).
function computeTrackerCompliance(rawSegments, now) {
  const nowIso = now.toISOString();
  const nowMs = now.getTime();
  const segments = rawSegments
    .map(s => normalizeSegmentBackend(s, nowIso))
    .sort((a, b) => a.startMs - b.startMs);

  let contCutoff = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    const s = segments[i];
    if (s.type === "rest" && s.durMin >= 45 && s.endMs <= nowMs) {
      contCutoff = s.endMs;
      break;
    }
  }
  let continuousDrive = 0;
  for (const s of segments) {
    if (s.type !== "drive") continue;
    const sMs = Math.max(s.startMs, contCutoff);
    const eMs = Math.min(s.endMs, nowMs);
    if (eMs > sMs) continuousDrive += Math.round((eMs - sMs) / 60000);
  }

  let dailyCutoff = nowMs - 24 * 3600000;
  for (let i = segments.length - 1; i >= 0; i--) {
    const s = segments[i];
    if (s.type === "rest" && s.durMin >= 540 && s.endMs <= nowMs) {
      dailyCutoff = s.endMs;
      break;
    }
  }
  let dailyDrive = 0;
  for (const s of segments) {
    if (s.type !== "drive") continue;
    const sMs = Math.max(s.startMs, dailyCutoff);
    const eMs = Math.min(s.endMs, nowMs);
    if (eMs > sMs) dailyDrive += Math.round((eMs - sMs) / 60000);
  }

  return { continuousDrive, dailyDrive };
}

// ETA z uwzględnieniem przerw. Dodaje 45min przerwę po każdych 4.5h jazdy,
// oraz 11h odpoczynek po osiągnięciu dziennego limitu 9h jazdy.
function calcEtaWithBreaks(startMs, driveMinutes, continuousDrive, dailyDrive) {
  const CONT_LIMIT = 270;
  const BREAK = 45;
  const DAILY_LIMIT = 540;
  const DAILY_REST = 11 * 60;

  let now = startMs;
  let remaining = Math.max(0, driveMinutes);
  let contLeft = Math.max(0, CONT_LIMIT - continuousDrive);
  let dailyLeft = Math.max(0, DAILY_LIMIT - dailyDrive);
  let totalBreaks = 0;
  let iter = 0;

  while (remaining > 0 && iter < 100) {
    iter++;
    if (dailyLeft <= 0) {
      now += DAILY_REST * 60000;
      totalBreaks += DAILY_REST;
      dailyLeft = DAILY_LIMIT;
      contLeft = CONT_LIMIT;
      continue;
    }
    if (contLeft <= 0) {
      now += BREAK * 60000;
      totalBreaks += BREAK;
      contLeft = CONT_LIMIT;
      continue;
    }
    const canDrive = Math.min(remaining, contLeft, dailyLeft);
    now += canDrive * 60000;
    remaining -= canDrive;
    contLeft -= canDrive;
    dailyLeft -= canDrive;
  }

  return { etaMs: now, breakMinutes: totalBreaks };
}

exports.trackerData = onRequest(
  { region: "europe-west1", cors: true, timeoutSeconds: 30 },
  async (req, res) => {
    try {
      const token = String(req.query.token || "").trim();
      if (!token || token.length < 16) {
        return res.status(400).json({ error: "missing_token" });
      }

      const db = getFirestore();

      // 1. Dane fleet — pojazdy z fleet/data, frachty z kolekcji `frachty`
      const fleetSnap = await db.doc("fleet/data").get();
      const fleetData = fleetSnap.data() || {};
      const vehicles = fleetData.fleetv2_vehicles || [];
      const frachtyList = await pobierzFrachty(db);

      const fracht = frachtyList.find(f => f && f.trackerToken === token);
      if (!fracht) return res.status(404).json({ error: "not_found" });

      // Tracker może być ręcznie wyłączony przez spedytora (fracht.trackerEnabled === false).
      // Brak pola = domyślnie włączony (backward compat dla istniejących trackerów).
      if (fracht.trackerEnabled === false) {
        return res.status(403).json({ error: "disabled" });
      }

      const nrZlecenia = fracht.nrZlecenia || fracht.nrRef || (fracht.id || "").slice(0, 8) || "—";

      // Rejestracja pojazdu + ładowność do wyświetlenia w nagłówku trackera
      const vehicleForDisplay = vehicles.find(v => v && v.id === fracht.vehicleId);
      const vehiclePlate = (vehicleForDisplay?.plate || "").trim() || null;
      const mw1 = parseInt(vehicleForDisplay?.maxWeight) || 0;
      const mw2 = parseInt(vehicleForDisplay?.maxWeight2) || 0;
      const vehicleMaxWeight = mw1 + mw2 > 0 ? (mw1 + mw2) : null;

      // Ile rozładunków (R1..R5) — steruje liczbą kroków steppera (maxR + 3).
      // `hasR2` zostaje w odpowiedzi dla wstecznej zgodności: Service Worker może
      // jeszcze serwować starą wersję frontu, która zna tylko R1+R2.
      const maxR = getMaxRouteIndex(fracht);
      const hasR2 = maxR > 1;
      const sfxR = (i) => (i === 1 ? "" : String(i));

      // UWAGA: numeracja stopów bywa DZIURAWA — w produkcji zdarza się fracht
      // z wypełnionym R1, R3, R4 i pustym R2 (dyspozytor pominął slot).
      // `stopIdx` = tylko realnie wypełnione sloty, z zachowanym prawdziwym `r`
      // (bo eventy kierowcy niosą ten indeks). Klientowi pokazujemy numerację
      // sekwencyjną `pos` (1,2,3), żeby publiczny tracker nie wyglądał na zepsuty.
      const slotFilled = (i) => {
        const s = sfxR(i);
        return !!(
          (fracht[`dokodPocztowy${s}`] && String(fracht[`dokodPocztowy${s}`]).trim()) ||
          (fracht[`dokodMiasto${s}`] && String(fracht[`dokodMiasto${s}`]).trim()) ||
          (fracht[`dokod${s}`] && String(fracht[`dokod${s}`]).trim()) ||
          (fracht[`rozladunekGeo${s}`] && String(fracht[`rozladunekGeo${s}`]).trim())
        );
      };
      const stopIdx = [];
      for (let i = 1; i <= maxR; i++) if (slotFilled(i)) stopIdx.push(i);
      if (!stopIdx.length) stopIdx.push(1);
      const nStops = stopIdx.length;
      // prawdziwy `r` → pozycja 1..nStops (do mapowania na kroki steppera)
      const posOf = (r) => stopIdx.indexOf(r) + 1;

      // Jedno query driverEvents — używane do: (a) activeStep, (b) zdjęcia do galerii
      let events = [];
      try {
        const eventsSnap = await db.collection("driverEvents").where("frachtId", "==", fracht.id).get();
        events = eventsSnap.docs.map(e => e.data());
      } catch (e) {
        console.warn("trackerData: events query failed:", e.message);
      }

      // Round-trip linker: czy fracht jest częścią kółka? Jeśli tak, dorzuć info o partnerze.
      // (linkedFrachtId set → ja jestem powrotem, partner = etap1 oryginał;
      //  inny fracht ma linkedFrachtId === my id → ja jestem etap1, partner = powrót)
      let linkedInfo = null;
      const linkedId = fracht.linkedFrachtId
        || frachtyList.find(o => o && o.linkedFrachtId === fracht.id)?.id;
      if (linkedId) {
        const linked = frachtyList.find(o => o && o.id === linkedId);
        if (linked) {
          let linkedRozladowano = linked.statusRozladunkuManual === "rozladowano"
            || linked.statusRozladunku === "rozladowano";
          if (!linkedRozladowano) {
            try {
              const linkedEvSnap = await db.collection("driverEvents").where("frachtId", "==", linkedId).get();
              const linkedEvts = linkedEvSnap.docs.map(e => e.data());
              const lastRoz = linkedEvts.filter(e => e.type === "rozladowano").sort((a,b) => (b.ts||"").localeCompare(a.ts||""))[0];
              const lastRozUndo = linkedEvts.filter(e => e.type === "cofnij_rozladowano").sort((a,b) => (b.ts||"").localeCompare(a.ts||""))[0];
              if (lastRoz && (!lastRozUndo || lastRoz.ts > lastRozUndo.ts)) linkedRozladowano = true;
            } catch (e) { console.warn("trackerData linked events:", e.message); }
          }
          linkedInfo = {
            role: fracht.linkedFrachtId ? "etap1" : "etap2",
            // role = co partner reprezentuje względem aktualnego frachta
            from: linked.zaladunekKod || linked.zaladunekMiasto || "—",
            to: linked.dokod || linked.dokodMiasto || "—",
            dataZaladunku: linked.dataZaladunku || null,
            dataRozladunku: linked.dataRozladunku || null,
            status: linkedRozladowano ? "zakonczony" : "w_trasie",
            nrZlecenia: linked.nrZlecenia || linked.nrRef || null,
          };
        }
      }

      // Dotarcia per stop (R1..maxR). Nowe eventy niosą `r`; legacy (bez `r`)
      // przypisujemy chronologicznie — n-te dotarcie = n-ty rozładunek.
      const arrivalTs = {};   // { 1: ts, 2: ts, ... } — tylko stopy z potwierdzonym dotarciem
      {
        const sortTs = (a, b) => ((a.value || a.ts) || "").localeCompare((b.value || b.ts) || "");
        const arrivals = events.filter(e => e.type === "dotarcie_rozladunek").sort(sortTs);
        const undos = events.filter(e => e.type === "cofnij_dotarcie_rozladunek").sort(sortTs);
        const legacy = arrivals.filter(e => e.r == null);
        for (const [pos0, i] of stopIdx.entries()) {
          let ev = arrivals.filter(e => e.r === i).pop();
          // legacy fallback: bez `r` — bierz kolejne dotarcie wg pozycji stopu
          if (!ev && legacy.length) ev = legacy[pos0] || null;
          if (!ev) continue;
          const un = undos.filter(u => (u.r == null || u.r === i)).pop();
          if (un && (un.value || un.ts) > (ev.value || ev.ts)) continue;
          arrivalTs[i] = ev.value || ev.ts;
        }
      }

      // Aktywny krok — stepper ma maxR + 3 pozycje:
      //   0 Dojazd do załadunku, 1 Załadowano, 2 W trasie do R1,
      //   2+k po dotarciu na k-ty rozładunek, maxR+2 Dostarczono
      let activeStep = 0;
      {
        const effective = (type) => {
          const ev = events.filter(e => e.type === type).sort((a, b) => (a.ts || "").localeCompare(b.ts || "")).pop();
          const un = events.filter(e => e.type === `cofnij_${type}`).sort((a, b) => (a.ts || "").localeCompare(b.ts || "")).pop();
          if (!ev) return null;
          if (un && un.ts > ev.ts) return null;
          return ev;
        };
        const dotarcieZal = !!effective("dotarcie_zaladunek");
        const startRoz = !!effective("start_rozladunek");
        const rozladowano = !!effective("rozladowano") || fracht.statusRozladunku === "rozladowano";
        const arrivedCount = Object.keys(arrivalTs).length;
        // "Dostarczono" (maxR+2) TYLKO po rozładowano. Samo dotarcie na ostatni stop
        // zatrzymuje się na kroku tego stopu (maxR+1) — inaczej klient widziałby
        // "Dostarczono" zanim kierowca faktycznie rozładował.
        // Wyjątek maxR=1: stepper nie ma osobnego kroku "Rozładunek 1", więc dotarcie
        // od zawsze awansuje do "Dostarczono" (zachowane dla zgodności).
        const capArrived = nStops > 1 ? nStops + 1 : nStops + 2;
        if (rozladowano) activeStep = nStops + 2;
        else if (arrivedCount > 0) activeStep = Math.min(capArrived, 2 + arrivedCount);
        else if (startRoz) activeStep = 2;
        else if (dotarcieZal) activeStep = 1;
        else activeStep = 0;
      }

      // Zdjęcia — tylko te kategorie, które admin zaznaczył w trackerShow.
      // Dla 2 rozładunków (hasR2): CMR rozładunkowe rozdzielone na R1/R2 wg ts
      // drugiego eventu 'dotarcie_rozladunek' (kierowca klika 2x — pierwszy = R1).
      const show = fracht.trackerShow || {};
      const photos = {};
      if (show.cmrZal || show.cmrRoz || show.towar || show.damage) {
        // Przypisanie CMR-a do stopu: jawne `r` na evencie, a dla legacy (bez `r`)
        // chronologicznie — zdjęcie należy do ostatniego stopu, na który już dotarł.
        const stopOfPhoto = (e) => {
          if (e.r != null && stopIdx.includes(e.r)) return e.r;
          const t = e.value || e.ts || "";
          let s = 1;
          for (const i of stopIdx) if (arrivalTs[i] && t >= arrivalTs[i]) s = i;
          return s;
        };

        const urls = { cmrZal: [], cmrRoz: [], towar: [], damage: [] };
        const cmrRozPerStop = {}; // { 1: [...], 2: [...], ... }
        for (const e of events) {
          if (!naszPlik(e.photoUrl)) continue;
          if (e.type === "cmr_zaladunek_photo") {
            urls.cmrZal.push(e.photoUrl);
          } else if (e.type === "cmr_rozladunek_photo" || e.type === "cmr_photo") {
            if (hasR2) {
              const s = stopOfPhoto(e);
              (cmrRozPerStop[s] = cmrRozPerStop[s] || []).push(e.photoUrl);
            } else {
              urls.cmrRoz.push(e.photoUrl);
            }
          } else if (e.type === "towar_photo") {
            urls.towar.push(e.photoUrl);
          } else if (e.type === "towar_damage_photo") {
            urls.damage.push(e.photoUrl);
          }
        }
        if (show.cmrZal && urls.cmrZal.length) photos.cmrZal = urls.cmrZal;
        if (show.cmrRoz) {
          if (hasR2) {
            // cmrRozR1..cmrRozR5 — stary front czyta tylko R1/R2, nowy iteruje po maxR
            for (const i of stopIdx) {
              if (cmrRozPerStop[i]?.length) photos[`cmrRozR${i}`] = cmrRozPerStop[i];
            }
          } else if (urls.cmrRoz.length) {
            photos.cmrRoz = urls.cmrRoz;
          }
        }
        if (show.towar && urls.towar.length) photos.towar = urls.towar;
        if (show.damage && urls.damage.length) photos.damage = urls.damage;
      }

      // 2. Planowane czasy (Europe/Warsaw) — hasR2 już wyznaczone wcześniej
      const toMs = (date, time) => {
        if (!date) return null;
        const p = lokalnyCzas(date, time || "00:00");
        return isNaN(p) ? null : p;
      };
      // Stopy R1..maxR — jedno źródło dla steppera, kart dat i galerii CMR.
      const stops = [];
      for (const [pos0, i] of stopIdx.entries()) {
        const s = sfxR(i);
        stops.push({
          r: i,               // prawdziwy indeks slotu (eventy kierowcy niosą ten numer)
          pos: pos0 + 1,      // numer do pokazania klientowi (bez dziur)
          plannedMs: toMs(fracht[`dataRozladunku${s}`], fracht[`godzRozladunku${s}`]),
          miasto: (fracht[`dokodMiasto${s}`] || fracht[`dokod${s}`] || "").trim() || null,
          firma: (fracht[`rozladunekFirma${s}`] || "").trim() || null,
          arrivedTs: arrivalTs[i] || null,
        });
      }
      const plannedR1Ms = stops[0]?.plannedMs ?? null;
      const plannedR2Ms = hasR2 ? (stops[1]?.plannedMs ?? null) : null;
      // Końcowa dostawa = ostatni rozładunek z ustawionym terminem (fallback: R1)
      const plannedMs = [...stops].reverse().find(s => s.plannedMs)?.plannedMs ?? plannedR1Ms;
      const plannedLoadMs = toMs(fracht.dataZaladunku, fracht.godzZaladunku);

      // 3. Quick return — zakończone
      if (fracht.statusRozladunku === "rozladowano") {
        return res.json({
          nrZlecenia,
          vehiclePlate,
          vehicleMaxWeight,
          status: "zakonczony",
          activeStep: nStops + 2,
          hasR2,
          maxR,
          stops,
          plannedMs,
          plannedR1Ms,
          plannedR2Ms,
          plannedLoadMs,
          photos,
          updatedAt: Date.now(),
        });
      }

      const vehicleId = fracht.vehicleId;
      if (!vehicleId) return res.status(400).json({ error: "no_vehicle" });

      // 4. Latest breadcrumb (max 1 min stara dzięki scheduledGpsPoll)
      const bsnap = await db.collection("gpsBreadcrumbs").doc(vehicleId)
        .collection("points").orderBy("ts", "desc").limit(1).get();
      let pos = null;
      if (!bsnap.empty) {
        const d = bsnap.docs[0].data();
        if (typeof d.lat === "number" && typeof d.lng === "number") {
          pos = { lat: d.lat, lng: d.lng, ts: d.ts };
        }
      }

      // 5. Destinations — R1 (zawsze) + R2 (jeśli hasR2)
      let destR1 = parseGeoStringBackend(fracht.rozladunekGeo);
      if (!destR1) {
        const q = [fracht.rozladunekAdres, fracht.dokodPocztowy, fracht.dokodMiasto]
          .filter(Boolean).join(", ");
        destR1 = await geocodeAddress(q || fracht.dokod);
      }
      if (!destR1) return res.status(500).json({ error: "no_destination" });

      // Cele R2..maxR (R1 wyżej). dest[i] = null gdy nie udało się zgeokodować —
      // taki stop wypada z trasy, ale zostaje na stepperze.
      const dest = { 1: destR1 };
      for (const i of stopIdx.filter(x => x > 1)) {
        const s = sfxR(i);
        let d = parseGeoStringBackend(fracht[`rozladunekGeo${s}`]);
        if (!d) {
          const q = [fracht[`rozladunekAdres${s}`], fracht[`dokodPocztowy${s}`], fracht[`dokodMiasto${s}`]]
            .filter(Boolean).join(", ");
          d = await geocodeAddress(q || fracht[`dokod${s}`]);
        }
        dest[i] = d || null;
      }
      const destR2 = dest[2] || null;

      // 6. Brak pozycji — jeszcze nie wyjechał
      if (!pos) {
        return res.json({
          nrZlecenia,
          vehiclePlate,
          vehicleMaxWeight,
          status: "przed_trasa",
          activeStep,
          hasR2,
          maxR,
          stops,
          plannedMs,
          plannedR1Ms,
          plannedR2Ms,
          plannedLoadMs,
          percentDone: 0,
          photos,
          updatedAt: Date.now(),
        });
      }

      // 7. Start Z1 — geo → fallback geocode (dla % trasy)
      let start = parseGeoStringBackend(fracht.zaladunekGeo);
      if (!start) {
        const q = [fracht.zaladunekAdres, fracht.zaladunekKodPocztowy, fracht.zaladunekMiasto]
          .filter(Boolean).join(", ");
        start = await geocodeAddress(q || fracht.zaladunekKod);
      }

      // 8. Routing — trasa prowadzi przez wszystkie JESZCZE NIE zaliczone stopy.
      // Zaliczone pomijamy, inaczej OSRM liczy detour wstecz i daje fałszywy dystans
      // (np. 1400 km zamiast realnych 10 km gdy auto stoi tuz przed kolejnym punktem).
      // Stop zaliczony = ma potwierdzone dotarcie ALBO activeStep minął jego krok.
      // UWAGA: krok liczymy z POZYCJI stopu, nie z surowego `r` — numeracja bywa dziurawa.
      const stopDone = (i) => !!arrivalTs[i] || activeStep >= 2 + posOf(i);
      const pendingIdx = [];
      for (const i of stopIdx) if (dest[i] && !stopDone(i)) pendingIdx.push(i);
      // Gdy wszystkie zaliczone (a fracht jeszcze nie zamknięty) — celuj w ostatni stop
      const routeIdx = pendingIdx.length ? pendingIdx : [stopIdx[stopIdx.length - 1]].filter(i => dest[i]);
      const allIdx = [];
      for (const i of stopIdx) if (dest[i]) allIdx.push(i);

      const waypoints = [pos, ...routeIdx.map(i => dest[i])];
      const routeCurrent = await osrmMultiRoute(waypoints.length > 1 ? waypoints : [pos, destR1]);
      if (!routeCurrent) return res.status(500).json({ error: "osrm_failed" });

      let kmTotal = routeCurrent.distanceKm;
      if (start) {
        const totalWp = [start, ...allIdx.map(i => dest[i])];
        const routeTotal = await osrmMultiRoute(totalWp);
        if (routeTotal && routeTotal.distanceKm > 0) kmTotal = routeTotal.distanceKm;
      }
      const kmRemaining = routeCurrent.distanceKm;
      const kmDone = Math.max(0, kmTotal - kmRemaining);
      const percentDone = kmTotal > 0 ? Math.min(100, Math.round((kmDone / kmTotal) * 100)) : 0;

      // Dla 2 rozładunków: osobne km i % do R1 (żeby klient widział postęp
      // dotarcia do pierwszego punktu, niezależnie od finalnego celu w R2).
      // Postęp do NAJBLIŻSZEGO oczekującego stopu — działa dla dowolnej liczby
      // rozładunków. Stare pola kmToR1/percentToR1 zostają niżej dla starego frontu.
      let nextStopIdx = null, kmToNext = null, kmTotalNext = null, percentToNext = null;
      if (nStops > 1 && pendingIdx.length) {
        nextStopIdx = pendingIdx[0];
        const target = dest[nextStopIdx];
        const routeToNext = await osrmMultiRoute([pos, target]);
        if (routeToNext) {
          kmToNext = Math.round(routeToNext.distanceKm);
          // Baza odniesienia: poprzedni zaliczony stop, a dla pierwszego — załadunek
          const prevIdx = [...allIdx].filter(i => i < nextStopIdx).pop() || null;
          const origin = prevIdx ? dest[prevIdx] : start;
          if (origin) {
            const routeLeg = await osrmMultiRoute([origin, target]);
            if (routeLeg && routeLeg.distanceKm > 0) {
              kmTotalNext = Math.round(routeLeg.distanceKm);
              percentToNext = Math.min(100, Math.round((Math.max(0, kmTotalNext - kmToNext) / kmTotalNext) * 100));
            }
          }
        }
      }

      let kmToR1 = null, kmTotalR1 = null, percentToR1 = null;
      if (hasR2 && destR2) {
        // Jeśli activeStep ≥ 3 → R1 jest już zrealizowany (kierowca pojechał do R2).
        // OSRM nadal liczy odległość do R1 ale to wprowadza w błąd — auto już go
        // minęło i jedzie do R2. Wymuszamy 100% / 0 km zamiast surowej kalkulacji.
        if (activeStep >= 3) {
          kmToR1 = 0;
          percentToR1 = 100;
          // kmTotalR1 zostaje obliczone niżej dla porównania (jeśli start dostępny)
          if (start) {
            const routeTotalR1 = await osrmMultiRoute([start, destR1]);
            if (routeTotalR1 && routeTotalR1.distanceKm > 0) {
              kmTotalR1 = Math.round(routeTotalR1.distanceKm);
            }
          }
        } else {
          const routeToR1 = await osrmMultiRoute([pos, destR1]);
          if (routeToR1) {
            kmToR1 = Math.round(routeToR1.distanceKm);
            if (start) {
              const routeTotalR1 = await osrmMultiRoute([start, destR1]);
              if (routeTotalR1 && routeTotalR1.distanceKm > 0) {
                kmTotalR1 = Math.round(routeTotalR1.distanceKm);
                const doneR1 = Math.max(0, kmTotalR1 - kmToR1);
                percentToR1 = Math.min(100, Math.round((doneR1 / kmTotalR1) * 100));
              }
            }
          }
        }
      }

      // 9. Compliance kierowcy (ostatnie 7 dni segmentów driverActivities)
      const vehicle = vehicles.find(v => v.id === vehicleId);
      const activeDriver = (vehicle?.driverHistory || []).find(d => !d.to);

      let continuousDrive = 0, dailyDrive = 0;
      if (activeDriver?.email) {
        try {
          const cutoffIso = new Date(Date.now() - 7 * 24 * 3600000).toISOString();
          const asnap = await db.collection("driverActivities")
            .where("driverEmail", "==", activeDriver.email)
            .where("startTs", ">=", cutoffIso)
            .orderBy("startTs", "asc")
            .get();
          const segments = asnap.docs.map(d => ({ id: d.id, ...d.data() }));
          const c = computeTrackerCompliance(segments, new Date());
          continuousDrive = c.continuousDrive;
          dailyDrive = c.dailyDrive;
        } catch (e) {
          console.warn("trackerData: compliance query failed:", e.message);
        }
      }

      // 10. ETA z przerwami
      const { etaMs, breakMinutes } = calcEtaWithBreaks(
        Date.now(),
        routeCurrent.durationMin,
        continuousDrive,
        dailyDrive
      );

      const delayMin = plannedMs ? Math.round((etaMs - plannedMs) / 60000) : null;

      return res.json({
        nrZlecenia,
        vehiclePlate,
        vehicleMaxWeight,
        status: "w_trasie",
        activeStep,
        hasR2,
        maxR,
        stops,
        nextStopIdx,
        nextStopPos: nextStopIdx ? posOf(nextStopIdx) : null,
        kmToNext,
        kmTotalNext,
        percentToNext,
        lat: pos.lat,
        lng: pos.lng,
        kmTotal: Math.round(kmTotal),
        kmRemaining: Math.round(kmRemaining),
        kmDone: Math.round(kmDone),
        percentDone,
        kmToR1,
        kmTotalR1,
        percentToR1,
        etaMs,
        plannedMs,
        plannedR1Ms,
        plannedR2Ms,
        plannedLoadMs,
        delayMin,
        breakMinutes,
        positionTs: pos.ts,
        photos,
        updatedAt: Date.now(),
      });
    } catch (e) {
      console.error("trackerData error:", e);
      return res.status(500).json({ error: "internal", message: e.message });
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// WW REPORT INBOUND — webhook SendGrid Inbound Parse
// Odbiera email z widziszwszystko (raport "Karta drogowa szczegółowa")
// → parsuje CSV załącznik → wstawia segmenty do driverActivities z
// source: "ww_csv". CSV ma priorytet nad auto_gps (zastępuje istniejące
// segmenty auto_gps w tym samym przedziale czasu).
//
// Endpoint: https://europe-west1-vbs-stats.cloudfunctions.net/wwReportInbound
// SendGrid posyła POST multipart/form-data z polami: from, subject, text,
// attachments (count) i attachment1, attachment2, ... (pliki binarne).
// ═══════════════════════════════════════════════════════════════
const Busboy = require("busboy");
const { parse: csvParse } = require("csv-parse/sync");

function parseMultipartReq(req) {
  return new Promise((resolve, reject) => {
    const csvFiles = [];
    const fields = {};
    const busboy = Busboy({ headers: req.headers, limits: { fileSize: 5 * 1024 * 1024, files: 10, fields: 50 } });
    busboy.on("field", (name, val) => { fields[name] = val; });
    busboy.on("file", (fieldname, file, info) => {
      const chunks = [];
      file.on("data", chunk => chunks.push(chunk));
      file.on("end", () => {
        const filename = info.filename || "";
        if (filename.toLowerCase().endsWith(".csv")) {
          csvFiles.push({ filename, content: Buffer.concat(chunks).toString("utf8") });
        }
      });
      file.on("error", reject);
    });
    busboy.on("finish", () => resolve({ csvFiles, fields }));
    busboy.on("error", reject);
    if (req.rawBody) busboy.end(req.rawBody);
    else req.pipe(busboy);
  });
}

// Mapowanie typów segmentu z widziszwszystko na nasze
// "Postój" / "Postoj" obsługiwane przez heurystykę długości — patrz mapWwPostojToType
const WW_TYPE_MAP = {
  "Jazda": "drive",
  "Brak danych": null,    // ignoruj — to są szumy
  "Inna praca": "work",
  "Praca": "work",
  "Dyspozycyjność": "avail",
  "Dyspozycyjnosc": "avail",
};

// CSV widziszwszystko nie rozróżnia rest/work/avail dla "Postój" (per pojazd, brak tachografu).
// Heurystyka E (2026-05-08): konserwatywne — postoje >=45min strzelamy jako rest.
// CSV nie ma pewności co kierowca robił podczas postoju (sen, czekanie, "?"),
// więc bezpieczniej założyć rest niż avail. DDD (gdy kierowca wgra) nadpisze
// avail tam gdzie kierowca świadomie wcisnął "?" na tachografie (preferDddSegments).
// - ≥45min → rest
// - <45min → work (krótka pauza/manewr)
function mapWwPostojToType(durMs) {
  const durMin = durMs / 60000;
  if (durMin >= 45) return "rest";
  return "work";
}

async function importWWForVehicle(db, vehicles, plate, segments) {
  const cleanPlate = String(plate || "").replace(/\s+/g, "").toUpperCase();
  if (!cleanPlate) return { plate, error: "empty_plate", imported: 0, replaced: 0, skipped: segments.length };

  const vehicle = vehicles.find(v => {
    const vp = String(v.plate || "").replace(/\s+/g, "").toUpperCase();
    // Dopasowanie po fragmencie tylko dla pełnych rejestracji (≥5 znaków) — wcześniej jedna litera
    // w polu „obiekt" trafiała w pierwsze auto z listy.
    return vp && (vp === cleanPlate || (vp.length >= 5 && cleanPlate.length >= 5 && (vp.includes(cleanPlate) || cleanPlate.includes(vp))));
  });
  if (!vehicle) return { plate, error: "vehicle_not_found", imported: 0, replaced: 0, skipped: segments.length };

  // Zakres dat dla całego raportu (do dedupu z istniejącymi segmentami)
  const validStarts = segments.map(s => Date.parse(s.start)).filter(t => !isNaN(t));
  const validEnds = segments.map(s => Date.parse(s.end)).filter(t => !isNaN(t));
  if (validStarts.length === 0) return { plate: vehicle.plate, error: "no_valid_dates", imported: 0, replaced: 0, skipped: segments.length };

  const startMs = Math.min(...validStarts);
  const endMs = Math.max(...validEnds);
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  // Znajdź kierowcę dla tego okresu (driverHistory aktywny w dacie raportu)
  const reportDay = dataLokalna(startMs); // YYYY-MM-DD lokalnie — raport od 00:30 to jeszcze ten dzień
  const driver = (vehicle.driverHistory || []).find(d => {
    const from = (d.from || "0000-00-00").slice(0, 10);
    const to = (d.to || "9999-12-31").slice(0, 10);
    return from <= reportDay && (!d.to || to >= reportDay);
  }) || (vehicle.driverHistory || []).find(d => !d.to);

  if (!driver?.email) {
    return { plate: vehicle.plate, error: "no_driver_for_period", imported: 0, replaced: 0, skipped: segments.length, period: { from: startIso, to: endIso } };
  }

  // Dedup — usuń istniejące auto_gps i ww_csv segmenty w przedziale (CSV wygrywa)
  let replaced = 0;
  try {
    const existingSnap = await db.collection("driverActivities")
      .where("driverEmail", "==", driver.email)
      .where("startTs", ">=", startIso)
      .where("startTs", "<=", endIso)
      .get();
    const toDelete = existingSnap.docs.filter(d => {
      const data = d.data();
      return data.source === "auto_gps" || data.source === "ww_csv";
    });
    for (let i = 0; i < toDelete.length; i += 400) {
      const batch = db.batch();
      toDelete.slice(i, i + 400).forEach(d => batch.delete(d.ref));
      await batch.commit();
    }
    replaced = toDelete.length;
  } catch (e) {
    console.warn(`[wwInbound] delete existing failed for ${plate}:`, e.message);
  }

  // Wstaw nowe segmenty (CSV → driverActivities)
  let imported = 0, skipped = 0;
  const nowIso = new Date().toISOString();
  for (let i = 0; i < segments.length; i += 400) {
    const batch = db.batch();
    for (const seg of segments.slice(i, i + 400)) {
      const segType = String(seg.type || "").trim();
      const sMs = Date.parse(seg.start);
      const eMs = Date.parse(seg.end);
      if (isNaN(sMs) || isNaN(eMs) || eMs <= sMs) { skipped++; continue; }
      let type;
      if (segType === "Postój" || segType === "Postoj") {
        type = mapWwPostojToType(eMs - sMs);
      } else {
        type = WW_TYPE_MAP[segType];
      }
      if (!type) { skipped++; continue; }
      const ref = db.collection("driverActivities").doc();
      batch.set(ref, {
        driverEmail: driver.email,
        driverName: driver.name || driver.email,
        vehicleId: vehicle.id,
        type,
        startTs: new Date(sMs).toISOString(),
        endTs: new Date(eMs).toISOString(),
        source: "ww_csv",
        address: (seg.address || "").trim() || null,
        distanceKm: parseFloat(seg.distance) || 0,
        createdAt: nowIso,
      });
      imported++;
    }
    await batch.commit();
  }

  return {
    plate: vehicle.plate,
    driverEmail: driver.email,
    period: { from: startIso, to: endIso },
    imported,
    replaced,
    skipped,
  };
}

// Auto-detect separator z headera. Widziszwszystko ma 2 raporty:
// - "Karta drogowa" (auto-email codzienny) — separator "," , per kierowca, 4 typy
// - "Czas pracy" (manual download) — separator ";", per pojazd, 3 typy + address
function detectWwDelimiter(content) {
  const firstLine = content.split(/\r?\n/)[0] || "";
  const semi = (firstLine.match(/;/g) || []).length;
  const comma = (firstLine.match(/,/g) || []).length;
  return semi > comma ? ";" : ",";
}

async function processWWCsv(db, vehicles, file) {
  let rows;
  try {
    // Toleruj BOM, skip empty, columns z nagłówka, auto-detect separator (",", ";")
    const content = file.content.replace(/^\uFEFF/, "");
    const delimiter = detectWwDelimiter(content);
    rows = csvParse(content, {
      delimiter,
      columns: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    });
  } catch (e) {
    return { file: file.filename, error: "csv_parse_failed", message: e.message };
  }
  if (rows.length === 0) return { file: file.filename, imported: 0, skipped: 0 };

  // Wymagane kolumny
  const sample = rows[0];
  const needed = ["object", "type", "start", "end"];
  for (const c of needed) {
    if (!(c in sample)) return { file: file.filename, error: "missing_column", column: c, sample: Object.keys(sample) };
  }

  // Group po pojeździe
  const byObject = new Map();
  for (const r of rows) {
    const obj = String(r.object || "").trim();
    if (!obj) continue;
    if (!byObject.has(obj)) byObject.set(obj, []);
    byObject.get(obj).push(r);
  }

  let imp = 0, rep = 0, skp = 0;
  const perVehicle = [];
  for (const [plate, segments] of byObject.entries()) {
    const r = await importWWForVehicle(db, vehicles, plate, segments);
    imp += r.imported || 0;
    rep += r.replaced || 0;
    skp += r.skipped || 0;
    perVehicle.push(r);
  }
  return { file: file.filename, imported: imp, replaced: rep, skipped: skp, vehicles: perVehicle };
}

// Sekret adresu (audyt 2026-12-03, K3). Endpoint był otwarty: anonimowy POST z CSV kasował i wstawiał
// segmenty czasu pracy. Teraz SendGrid Inbound Parse woła adres z `?k=<sekret>`; bez zgodnego sekretu 403.
// Ustawienie: `firebase functions:secrets:set WW_INBOUND_SECRET`, potem ten sam ciąg w adresie w SendGrid.
// Sekret podpięty po NAZWIE (nie przez `defineSecret`): parametr zadeklarowany w kodzie blokuje
// `firebase deploy` KAŻDEJ funkcji, dopóki sekret nie istnieje — a ten ustawia user, osobnym krokiem.
const WW_INBOUND_SECRET = "WW_INBOUND_SECRET";
function sekretZgodny(podany, oczekiwany) {
  const a = Buffer.from(String(podany || ""), "utf8");
  const b = Buffer.from(String(oczekiwany || ""), "utf8");
  return b.length >= 16 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Raport Eurowag (tankowania) przychodzi na tę samą skrzynkę — patrz lib/importPaliwa.js.
const importPaliwa = require("./lib/importPaliwa");
async function geokodujStacje(zapytania, kraj) {
  for (const q of zapytania) {
    const g = await geocodeAddress(kraj ? `${q}, ${kraj}` : q);
    await new Promise(r => setTimeout(r, 1100));   // limit Nominatim: 1 zapytanie na sekundę
    if (g) return g;
  }
  return null;
}

exports.wwReportInbound = onRequest(
  { region: "europe-west1", timeoutSeconds: 120, memory: "512MiB", cors: false, secrets: [WW_INBOUND_SECRET] },
  async (req, res) => {
    if (req.method !== "POST") return res.status(405).send("Method not allowed");
    if (!sekretZgodny(req.query.k || req.get("x-ww-secret"), process.env[WW_INBOUND_SECRET])) {
      console.warn("[wwInbound] odrzucono: brak lub zły sekret");
      return res.status(403).json({ error: "forbidden" });
    }
    const ct = req.headers["content-type"] || "";
    if (!ct.includes("multipart/form-data")) {
      return res.status(400).json({ error: "expected_multipart" });
    }
    try {
      const { csvFiles, fields } = await parseMultipartReq(req);
      console.log(`[wwInbound] from=${fields.from || "?"} subject="${(fields.subject || "").slice(0, 60)}" csvFiles=${csvFiles.length}`);

      if (csvFiles.length === 0) {
        // Widoczne w logu: raport Eurowagu bez CSV (np. sam link albo ZIP) nie może zginąć po cichu.
        if (/eurowag/i.test(fields.from || "")) console.warn("[wwInbound] mail z Eurowagu bez załącznika CSV");
        return res.json({ ok: true, warning: "no_csv_attachment" });
      }

      const db = getFirestore();
      const fleetSnap = await db.doc("fleet/data").get();
      const vehicles = fleetSnap.data()?.fleetv2_vehicles || [];

      const results = [];
      for (const file of csvFiles) {
        const paliwo = await importPaliwa.rozpoznajEurowag(file.content);
        if (!paliwo) { results.push(await processWWCsv(db, vehicles, file)); continue; }
        if (!importPaliwa.nadawcaEurowag(fields)) {
          console.warn("[wwInbound] raport Eurowag od nieznanego nadawcy — odrzucony");
          results.push({ file: file.filename, error: "eurowag_nieznany_nadawca" });
          continue;
        }
        const r = await importPaliwa.importujEurowag({ db, vehicles, rows: paliwo, geokoduj: geokodujStacje });
        console.log(`[wwInbound] eurowag: nowych ${r.imported}, powtórzonych ${r.powtorzone}, pominięte: ${r.pominiete.join(", ") || "—"}`);
        results.push({ file: file.filename, ...r });
      }

      const totalImported = results.reduce((s, r) => s + (r.imported || 0), 0);
      const totalReplaced = results.reduce((s, r) => s + (r.replaced || 0), 0);

      // Audit log
      try {
        await db.collection("auditLog").add({
          action: results.some(r => r.typ === "eurowag" || r.error === "eurowag_nieznany_nadawca") ? "eurowag_import" : "ww_csv_import",
          ts: new Date().toISOString(),
          source: "email_inbound",
          from: fields.from || null,
          subject: fields.subject || null,
          imported: totalImported,
          replaced: totalReplaced,
          results,
        });
      } catch (e) { console.warn("[wwInbound] auditLog failed:", e.message); }

      console.log(`[wwInbound] OK imported=${totalImported} replaced=${totalReplaced}`);
      return res.json({ ok: true, imported: totalImported, replaced: totalReplaced, results });
    } catch (e) {
      console.error("[wwInbound] error:", e);
      return res.status(500).json({ error: "internal" });
    }
  }
);

// ── KM KURSU — stan licznika na starcie i końcu kursu (`kmStart` / `kmEnd`) ─────────────────
// Audyt 2026-12-03, K4: panel kierowcy pisał te pola wprost do `frachty`, a reguły dają tam zapis
// tylko biuru — odmowa lądowała w konsoli, kierowca widział „✅ Zapisano”, a w bazie od IV.2026
// nie było ANI JEDNEGO frachtu z kilometrami. Funkcja zamiast reguły na dwa pola, bo tylko tu da się
// sprawdzić, że kierowca jest przypisany do auta tego frachtu (reguły nie przeszukają tablicy pojazdów).
// `zCan: true` — licznik czyta serwer z Atlas (kierowca nie ma dostępu do `gpsProxy` i nie powinien).
exports.zapiszKmKursu = onCall(
  { region: "europe-west1", timeoutSeconds: 60 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Wymagane logowanie.");
    const rola = request.auth.token.role;
    const biuro = rola === "admin" || rola === "dyspozytor";
    if (!biuro && rola !== "kierowca") throw new HttpsError("permission-denied", "Brak uprawnień.");
    const { frachtId, pole, km, zCan } = request.data || {};
    if (!frachtId || typeof frachtId !== "string") throw new HttpsError("invalid-argument", "Brak frachtId");
    if (pole !== "kmStart" && pole !== "kmEnd") throw new HttpsError("invalid-argument", "Nieprawidłowe pole");

    const db = getFirestore();
    const fracht = await pobierzFracht(db, frachtId);
    if (!fracht) throw new HttpsError("not-found", "Fracht nie znaleziony");
    const pojazdy = (await db.doc("fleet/data").get()).data()?.fleetv2_vehicles || [];
    const auto = pojazdy.find(v => v && v.id === fracht.vehicleId);
    if (!biuro && !kierowcaMaAuto(auto, request.auth.token.email)) {
      throw new HttpsError("permission-denied", "To nie jest zlecenie Twojego pojazdu.");
    }

    let wartosc;
    if (zCan === true) {
      if (!auto) return { ok: false, powod: "brak_auta" };
      let odczyty;
      try { odczyty = await fetchAtlasOdometers(db); }
      catch (e) { console.warn("zapiszKmKursu: Atlas:", e.message); return { ok: false, powod: "atlas" }; }
      const o = odczyty.find(x => x.distanceKm && matchVehicleByPlate([auto], x.deviceName));
      if (!o) return { ok: false, powod: "brak_odczytu" };
      wartosc = o.distanceKm;
      // Nie nadpisuj wartości, którą kierowca już wpisał ręcznie, jeśli zgadza się z licznikiem (±5 km).
      if (Number(fracht[pole]) > 0 && Math.abs(Number(fracht[pole]) - wartosc) < 5) {
        return { ok: true, km: Number(fracht[pole]), bezZmian: true };
      }
    } else {
      wartosc = Number(km);
      if (!isFinite(wartosc) || wartosc <= 0 || wartosc > 5000000) {
        throw new HttpsError("invalid-argument", "Nieprawidłowy stan licznika");
      }
      wartosc = Math.round(wartosc);
    }
    const zapisano = await zapiszFracht(db, frachtId, { [pole]: wartosc });
    if (!zapisano) throw new HttpsError("not-found", "Fracht nie znaleziony");
    return { ok: true, km: wartosc, zCan: zCan === true };
  }
);

// ═══════════════════════════════════════════════════════════════
// TRIP FINALIZATION — auto-off Tracker + email do zleceniodawcy
//   Trigger: onCall przez DriverPanel po finalnym dotarcie_rozladunek
//   Idempotentny (sprawdza fracht.tripFinalizedAt przed akcją)
// ═══════════════════════════════════════════════════════════════

function getMaxRouteIndex(fracht) {
  const has = (i) => {
    const sfx = i === 1 ? "" : String(i);
    return !!(
      (fracht[`dokodPocztowy${sfx}`] && String(fracht[`dokodPocztowy${sfx}`]).trim()) ||
      (fracht[`dokodMiasto${sfx}`] && String(fracht[`dokodMiasto${sfx}`]).trim()) ||
      (fracht[`dokod${sfx}`] && String(fracht[`dokod${sfx}`]).trim()) ||
      (fracht[`rozladunekGeo${sfx}`] && String(fracht[`rozladunekGeo${sfx}`]).trim())
    );
  };
  let max = 1;
  for (let i = 2; i <= 5; i++) if (has(i)) max = i;
  return max;
}

function computeTripStats(fracht, events) {
  const kmStart = Number(fracht.kmStart);
  const kmEnd = Number(fracht.kmEnd);
  const kmTotal = isFinite(kmStart) && isFinite(kmEnd) && kmEnd > kmStart
    ? kmEnd - kmStart
    : null;

  const maxR = getMaxRouteIndex(fracht);

  // Ostatni dotarcie_rozladunek — backward compat: dla maxR=1 akceptujemy r==null lub r===1
  const lastDotarcieRoz = events
    .filter(e => e.type === "dotarcie_rozladunek" && (
      maxR === 1 ? (e.r == null || e.r === 1) : e.r === maxR
    ))
    .sort((a, b) => (a.ts || "").localeCompare(b.ts || ""))
    .pop();

  const firstDotarcieZal = events
    .filter(e => e.type === "dotarcie_zaladunek")
    .sort((a, b) => (a.ts || "").localeCompare(b.ts || ""))
    .shift();

  let tripDurationMin = null;
  if (firstDotarcieZal?.ts && lastDotarcieRoz?.ts) {
    const diffMs = new Date(lastDotarcieRoz.ts).getTime() - new Date(firstDotarcieZal.ts).getTime();
    if (diffMs > 0) tripDurationMin = Math.round(diffMs / 60000);
  }

  let punctualityMin = null;
  let punctualityText = null;
  if (lastDotarcieRoz?.ts) {
    const sfx = maxR === 1 ? "" : String(maxR);
    const plannedDate = fracht[`dataRozladunku${sfx}`];
    const plannedTime = fracht[`godzRozladunku${sfx}`];
    if (plannedDate) {
      const plannedMs = lokalnyCzas(plannedDate, plannedTime || "00:00");
      if (!isNaN(plannedMs)) {
        const actualMs = new Date(lastDotarcieRoz.ts).getTime();
        const diffMin = Math.round((actualMs - plannedMs) / 60000);
        punctualityMin = diffMin;
        if (Math.abs(diffMin) <= 15) punctualityText = "Na czas";
        else if (diffMin > 0) punctualityText = `${diffMin} min spóźnienia`;
        else punctualityText = `${Math.abs(diffMin)} min wcześniej`;
      }
    }
  }

  return {
    kmTotal,
    tripDurationMin,
    punctualityMin,
    punctualityText,
    rozladunekTs: lastDotarcieRoz?.ts || null,
    zaladunekTs: firstDotarcieZal?.ts || null,
    maxR,
  };
}

function fmtTripDurationServer(min) {
  if (min == null || min < 0) return "—";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h ${m}min` : `${m} min`;
}

// Helper — render sekcję adresów (Z1+ewent. Z2, R1+ewent. R2-R5)
function buildAddressSection(fracht, esc) {
  const renderPoint = (label, kod, miasto, adres, telefon, data /*, godz - usunięte na user request */) => {
    const parts = [kod, miasto].filter(Boolean).map(esc).join(" ");
    if (!parts && !adres && !data) return "";
    const dateStr = data ? esc(data) : "";
    return `
      <div style="margin-bottom:8px;">
        <div style="font-size:11px; color:#64748b; font-weight:700; text-transform:uppercase; margin-bottom:2px;">${label}</div>
        <div style="font-size:14px; color:#1e293b; font-weight:600;">${parts || "—"}</div>
        ${adres ? `<div style="font-size:12px; color:#475569;">${esc(adres)}</div>` : ""}
        ${telefon ? `<div style="font-size:12px; color:#475569;">tel: ${esc(telefon)}</div>` : ""}
        ${dateStr ? `<div style="font-size:11px; color:#94a3b8; margin-top:2px;">${dateStr}</div>` : ""}
      </div>`;
  };
  let html = "";
  // Załadunek Z1
  html += renderPoint("Załadunek 1", fracht.zaladunekKod, fracht.zaladunekMiasto, fracht.zaladunekAdres, fracht.zaladunekTelefon, fracht.dataZaladunku, fracht.godzZaladunku);
  // Z2 (opcjonalny)
  if (fracht.zaladunekKod2 || fracht.zaladunekMiasto2) {
    html += renderPoint("Załadunek 2", fracht.zaladunekKod2, fracht.zaladunekMiasto2, fracht.zaladunekAdres2, fracht.zaladunekTelefon2, fracht.dataZaladunku2, fracht.godzZaladunku2);
  }
  // Rozładunki R1-R5 — zawsze z cyferką (Rozładunek 1, 2, ...)
  for (let i = 1; i <= 5; i++) {
    const sfx = i === 1 ? "" : String(i);
    if (!fracht[`dokod${sfx}`] && !fracht[`dokodMiasto${sfx}`]) continue;
    html += renderPoint(`Rozładunek ${i}`, fracht[`dokod${sfx}`], fracht[`dokodMiasto${sfx}`], fracht[`rozladunekAdres${sfx}`], fracht[`rozladunekTelefon${sfx}`], fracht[`dataRozladunku${sfx}`], fracht[`godzRozladunku${sfx}`]);
  }
  return html;
}

// Helper — render sekcję dokumentów/zdjęć z events (max 6 per typ).
// Respektuje content flags: cmrZal, cmrRoz, towar, damage. Jeśli wszystko false/empty, zwraca "".
function buildCmrSection(events, esc, content = {}) {
  if (!Array.isArray(events) || events.length === 0) return "";
  const cmrZal = (content.cmrZal !== false) ? events.filter(e => e.type === "cmr_zaladunek_photo" && naszPlik(e.photoUrl)).slice(0, 6) : [];
  const cmrRoz = (content.cmrRoz !== false) ? events.filter(e => (e.type === "cmr_rozladunek_photo" || e.type === "cmr_photo") && naszPlik(e.photoUrl)).slice(0, 6) : [];
  const towar  = (content.towar) ? events.filter(e => e.type === "towar_photo" && naszPlik(e.photoUrl)).slice(0, 6) : [];
  const damage = (content.damage) ? events.filter(e => e.type === "towar_damage_photo" && naszPlik(e.photoUrl)).slice(0, 6) : [];
  if (cmrZal.length === 0 && cmrRoz.length === 0 && towar.length === 0 && damage.length === 0) return "";

  // URL safe-encoding: tylko `"` (żeby zamknąć attr) — NIE escape `&` na `&amp;`
  // bo niektóre klienty mailowe trzymają `&amp;` literalnie i token w URL ginie → 404.
  const safeUrl = (url) => String(url).replace(/"/g, "%22");
  const renderLinks = (label, items) => {
    if (items.length === 0) return "";
    const links = items.map((e, i) => `<a href="${safeUrl(e.photoUrl)}" style="color:#3b82f6; text-decoration:none; margin-right:8px;">📄 ${label} ${i + 1}</a>`).join("");
    return `<div style="margin-bottom:6px;">${links}</div>`;
  };

  return `
    <div style="background:#fffbeb; border:1px solid #fde68a; border-radius:8px; padding:12px; margin-top:12px;">
      <div style="font-size:11px; color:#92400e; font-weight:700; text-transform:uppercase; margin-bottom:8px;">📄 Dokumenty i zdjęcia</div>
      ${renderLinks("CMR załadunek", cmrZal)}
      ${renderLinks("CMR rozładunek", cmrRoz)}
      ${renderLinks("Towar (załadunek)", towar)}
      ${renderLinks("Uszkodzenia", damage)}
    </div>`;
}

function buildTripSummaryEmailHTML(fracht, vehicle, stats, opts = {}) {
  const esc = (s) => String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

  const { partner, partnerStats, partnerRole, events = [], partnerEvents = [] } = opts;
  // partnerRole: "etap1" | "etap2" — co partner reprezentuje względem fracht.
  // Etap 1 = oryginał (wyjazd), Etap 2 = powrotny.
  // events / partnerEvents — driver events do sekcji CMR (zdjęcia).
  // emailContent — flags z fracht: { adresy, cmrZal, cmrRoz, towar, damage }. Defaults gdy brak.
  const content = opts.emailContent || { adresy: true, cmrZal: true, cmrRoz: true, towar: false, damage: false };
  const showAdresy = content.adresy !== false;

  const nrZlecenia = esc(fracht.nrZlecenia || fracht.nrRef || "—");
  const klient = esc(fracht.klient || fracht.zleceniodawcaFirma || "—");
  const plate = esc(vehicle?.plate || "—");

  const fromCity = esc(fracht.zaladunekMiasto || fracht.zaladunekKod || "—");
  const sfx = stats.maxR === 1 ? "" : String(stats.maxR);
  const toCity = esc(fracht[`dokodMiasto${sfx}`] || fracht[`dokod${sfx}`] || "—");

  const kmTotal = stats.kmTotal != null ? `${stats.kmTotal} km` : "—";
  const tripDuration = stats.tripDurationMin != null ? fmtTripDurationServer(stats.tripDurationMin) : "—";
  const punctuality = esc(stats.punctualityText || "—");

  // Round-trip — render obu etapów + sumy
  if (partner && partnerStats) {
    const isCurrentReturn = partnerRole === "etap1"; // partner = etap1 → ja jestem powrotem (etap2)
    const etap1Fracht = isCurrentReturn ? partner : fracht;
    const etap1Stats = isCurrentReturn ? partnerStats : stats;
    const etap2Fracht = isCurrentReturn ? fracht : partner;
    const etap2Stats = isCurrentReturn ? stats : partnerStats;

    const sumKm = (etap1Stats.kmTotal || 0) + (etap2Stats.kmTotal || 0);
    const sumDurationMin = (etap1Stats.tripDurationMin || 0) + (etap2Stats.tripDurationMin || 0);

    const etap1Events = (partnerRole === "etap1") ? partnerEvents : events;
    const etap2Events = (partnerRole === "etap1") ? events : partnerEvents;

    const renderEtap = (label, f, s, evts, color) => {
      const fSfx = s.maxR === 1 ? "" : String(s.maxR);
      const fFrom = esc(f.zaladunekMiasto || f.zaladunekKod || "—");
      const fTo = esc(f[`dokodMiasto${fSfx}`] || f[`dokod${fSfx}`] || "—");
      const fNr = esc(f.nrZlecenia || f.nrRef || "—");
      const fKm = s.kmTotal != null ? `${s.kmTotal} km` : "—";
      const fDur = s.tripDurationMin != null ? fmtTripDurationServer(s.tripDurationMin) : "—";
      const fPunct = esc(s.punctualityText || "—");
      return `
    <div style="background:${color}; border-radius:8px; padding:16px; margin-bottom:12px;">
      <div style="font-size:11px; color:#64748b; font-weight:700; margin-bottom:4px;">${label} — zlecenie #${fNr}</div>
      <div style="font-size:16px; color:#1e293b; font-weight:600; margin-bottom:8px;">${fFrom} → ${fTo}</div>
      ${showAdresy ? buildAddressSection(f, esc) : ""}
      <div style="font-size:13px; color:#475569; margin-top:8px;">${fKm} · ${fDur} · ${fPunct}</div>
      ${buildCmrSection(evts, esc, content)}
    </div>`;
    };

    return `<!DOCTYPE html>
<html lang="pl">
<head><meta charset="UTF-8"><title>Kółko zakończone — ${nrZlecenia}</title></head>
<body style="font-family: Arial, sans-serif; background:#f8f9fb; margin:0; padding:20px;">
  <div style="max-width:600px; margin:0 auto; background:#fff; border-radius:12px; padding:24px; box-shadow:0 1px 3px rgba(0,0,0,0.08);">
    <div style="text-align:center; margin-bottom:16px;">
      <img src="https://fleetstat.pl/vbs-logo.png" alt="VBS Transport" style="max-width:180px; height:auto; display:inline-block;">
    </div>
    <h1 style="font-size:20px; color:#1e293b; margin:0 0 8px 0;">🔄 Kółko zakończone ✅</h1>
    <p style="color:#64748b; margin:0 0 20px 0;">Trasa okrężna dla <strong>${klient}</strong> została zrealizowana.<br>Pojazd: <strong>${plate}</strong></p>

    ${renderEtap("ETAP 1 (wyjazd)", etap1Fracht, etap1Stats, etap1Events, "#eff6ff")}
    ${renderEtap("ETAP 2 (powrót)", etap2Fracht, etap2Stats, etap2Events, "#faf5ff")}

    <div style="background:#f1f5f9; border-radius:8px; padding:16px; margin-top:16px;">
      <div style="font-size:11px; color:#64748b; font-weight:700; margin-bottom:8px;">SUMA CAŁEGO KÓŁKA</div>
      <table style="width:100%; border-collapse:collapse; font-size:14px;">
        <tr>
          <td style="padding:6px 0; color:#64748b;">Łączne kilometry</td>
          <td style="padding:6px 0; text-align:right; font-weight:600; color:#1e293b;">${sumKm > 0 ? `${sumKm} km` : "—"}</td>
        </tr>
        <tr>
          <td style="padding:6px 0; color:#64748b;">Łączny czas trasy</td>
          <td style="padding:6px 0; text-align:right; font-weight:600; color:#1e293b;">${sumDurationMin > 0 ? fmtTripDurationServer(sumDurationMin) : "—"}</td>
        </tr>
      </table>
    </div>

    <p style="font-size:12px; color:#94a3b8; margin-top:24px; text-align:center;">
      Wiadomość wygenerowana automatycznie przez FleetStat<br>
      <a href="https://fleetstat.pl" style="color:#3b82f6; text-decoration:none;">fleetstat.pl</a>
    </p>
  </div>
</body>
</html>`;
  }

  // Pojedyncza trasa (nie round-trip)
  return `<!DOCTYPE html>
<html lang="pl">
<head><meta charset="UTF-8"><title>Trasa zakończona — ${nrZlecenia}</title></head>
<body style="font-family: Arial, sans-serif; background:#f8f9fb; margin:0; padding:20px;">
  <div style="max-width:600px; margin:0 auto; background:#fff; border-radius:12px; padding:24px; box-shadow:0 1px 3px rgba(0,0,0,0.08);">
    <div style="text-align:center; margin-bottom:16px;">
      <img src="https://fleetstat.pl/vbs-logo.png" alt="VBS Transport" style="max-width:180px; height:auto; display:inline-block;">
    </div>
    <h1 style="font-size:20px; color:#1e293b; margin:0 0 8px 0;">Trasa zakończona ✅</h1>
    <p style="color:#64748b; margin:0 0 20px 0;">Zlecenie nr <strong>${nrZlecenia}</strong> dla <strong>${klient}</strong> zostało zrealizowane.</p>

    <div style="background:#f1f5f9; border-radius:8px; padding:16px; margin-bottom:16px;">
      <div style="font-size:13px; color:#64748b; margin-bottom:12px;">Pojazd: ${plate}</div>
      ${showAdresy ? buildAddressSection(fracht, esc) : ""}
    </div>

    ${buildCmrSection(events, esc, content)}

    <p style="font-size:12px; color:#94a3b8; margin-top:24px; text-align:center;">
      Wiadomość wygenerowana automatycznie przez FleetStat<br>
      <a href="https://fleetstat.pl" style="color:#3b82f6; text-decoration:none;">fleetstat.pl</a>
    </p>
  </div>
</body>
</html>`;
}

exports.finalizeTrip = onCall(
  { region: "europe-west1" },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Wymagane logowanie.");

    // args:
    //   frachtId — wymagany
    //   force    — bypass email idempotency (manual resend przez dyspo)
    //   source   — "auto" (DriverPanel post-dotarcie_rozladunek) | "manual" (admin button)
    const dane = request.data || {};
    const frachtId = dane.frachtId;
    if (!frachtId || typeof frachtId !== "string") {
      throw new HttpsError("invalid-argument", "Brak frachtId");
    }
    // Kto może (audyt 2026-12-03, W8): biuro — wszystko; kierowca — tylko automatyczne domknięcie
    // frachtu SWOJEGO auta, bez `force` (czyli bez ponownej wysyłki maila do klienta). Wcześniej
    // wystarczyło być zalogowanym: rola `podglad` albo kierowca innego auta mogli wyłączyć cudzy
    // tracker i wielokrotnie słać maile do zleceniodawcy.
    const rolaWolajacego = request.auth.token.role;
    const biuro = rolaWolajacego === "admin" || rolaWolajacego === "dyspozytor";
    if (!biuro && rolaWolajacego !== "kierowca") {
      throw new HttpsError("permission-denied", "Brak uprawnień do zamknięcia kursu.");
    }
    const force = biuro ? dane.force === true : false;
    const source = biuro && dane.source === "manual" ? "manual" : "auto";

    const db = getFirestore();
    const fleetRef = db.doc("fleet/data");
    const fleetSnap = await fleetRef.get();
    if (!fleetSnap.exists) throw new HttpsError("not-found", "Brak fleet/data");

    const fleetData = fleetSnap.data() || {};
    const frachtyList = await pobierzFrachty(db);
    const fracht = frachtyList.find(f => f && f.id === frachtId);
    if (!fracht) throw new HttpsError("not-found", "Fracht nie znaleziony");

    if (!biuro) {
      const mail = String(request.auth.token.email || "").toLowerCase();
      const auto = (fleetData.fleetv2_vehicles || []).find(v => v && v.id === fracht.vehicleId);
      const moje = !!auto && !!mail && (
        String(auto.assignedDriver || "").toLowerCase() === mail
        || (auto.driverHistory || []).some(d => d && !d.to && String(d.email || "").toLowerCase() === mail)
      );
      if (!moje) throw new HttpsError("permission-denied", "To nie jest zlecenie Twojego pojazdu.");
    }

    // Email idempotency: blokuj tylko gdy email już wysłany I caller nie wymaga force.
    // (Auto trigger po dotarcie_rozladunek przekazuje force=false → block jest OK żeby
    //  klient nie dostał drugiego maila przy cofnij+ponowny click.
    //  Manual button dyspo przekazuje force=true → bypass żeby resend działał po fail-auto
    //  lub gdy klient prosi o duplikat. tripFinalizedAt NIE blokuje — to idempotency
    //  trackerOff, niezależna od email.)
    if (fracht.tripEmailSentAt && !force) {
      console.log(`[finalizeTrip] Email already sent, skip (source=${source}): ${frachtId}`);
      return {
        ok: true,
        emailSent: false,
        alreadySent: true,
        previousSentAt: fracht.tripEmailSentAt,
      };
    }

    const eventsSnap = await db.collection("driverEvents").where("frachtId", "==", frachtId).get();
    const events = eventsSnap.docs.map(d => d.data());
    const vehicles = fleetData.fleetv2_vehicles || [];
    const vehicle = vehicles.find(v => v && v.id === fracht.vehicleId);
    const stats = computeTripStats(fracht, events);
    const nowIso = new Date().toISOString();

    // Rozliczenie „plan kontra wykonanie" — TERAZ, bo ślad GPS znika po 7 dniach.
    // Best-effort: błąd rozliczenia nie może wywalić zamykania kursu i maila do klienta.
    try {
      await zapiszRozliczenieTrasy(db, fracht, events, `finalizeTrip:${source}`);
    } catch (e) {
      console.error(`[finalizeTrip] rozliczenie trasy nie powiodło się (${frachtId}):`, e.message);
    }

    // ════════════════════════════════════════════════════════════════════════
    // ROUND-TRIP detection — czy fracht jest częścią kółka (linkedFrachtId)?
    // ════════════════════════════════════════════════════════════════════════
    // Auto trigger po dotarcie_rozladunek: jeśli partner istnieje I jeszcze nie
    // zakończony → CZEKAMY (nie wysyłamy email). Email wyjdzie dopiero gdy oba
    // etapy ukończone — wtedy 1 email z podsumowaniem CAŁEGO kółka.
    // Manual (force=true): omija waiting, wysyła z dostępnymi danymi.
    const linkedId = fracht.linkedFrachtId
      || frachtyList.find(o => o && o.linkedFrachtId === fracht.id)?.id;
    const linkedFracht = linkedId ? frachtyList.find(o => o && o.id === linkedId) : null;
    const partnerRole = fracht.linkedFrachtId ? "etap1" : "etap2";
    let partnerStats = null;
    let partnerRozladowano = false;
    let partnerEvents = [];

    if (linkedFracht) {
      try {
        const partnerEvSnap = await db.collection("driverEvents").where("frachtId", "==", linkedId).get();
        partnerEvents = partnerEvSnap.docs.map(d => d.data());
      } catch (e) { console.warn("[finalizeTrip] partner events query:", e.message); }

      partnerRozladowano = linkedFracht.statusRozladunkuManual === "rozladowano"
        || linkedFracht.statusRozladunku === "rozladowano";
      if (!partnerRozladowano) {
        const lastRoz = partnerEvents.filter(e => e.type === "rozladowano").sort((a,b) => (b.ts||"").localeCompare(a.ts||""))[0];
        const lastRozUndo = partnerEvents.filter(e => e.type === "cofnij_rozladowano").sort((a,b) => (b.ts||"").localeCompare(a.ts||""))[0];
        if (lastRoz && (!lastRozUndo || lastRoz.ts > lastRozUndo.ts)) partnerRozladowano = true;
      }
      partnerStats = computeTripStats(linkedFracht, partnerEvents);

      // Auto trigger waiting: nadal trackerOff aktualnego, NIE wysyłamy email
      if (!partnerRozladowano && source === "auto") {
        console.log(`[finalizeTrip] Round-trip — partner ${linkedId} not unloaded, waiting (source=auto): ${frachtId}`);
        await zapiszFracht(db, frachtId, { trackerEnabled: false, tripFinalizedAt: fracht.tripFinalizedAt || nowIso });
        await db.collection("emailLogs").add({
          sentAt: nowIso, type: "trip_summary_waiting", frachtId, source,
          status: "waiting_partner", linkedFrachtId: linkedId,
        });
        return { ok: true, emailSent: false, reason: "waiting_for_partner", linkedFrachtId: linkedId };
      }
    }

    const isRoundTripFinal = !!(linkedFracht && partnerRozladowano);

    // Helper — zapis frachtu (kolekcja `frachty`, przejściowo tablica w fleet/data).
    // Przy round-trip success synchronizuje tripEmailSentAt/tripEmailRecipient
    // także na PARTNERA (idempotency block dla obu etapów kółka).
    const updateFracht = async (extraPatch = {}, syncPartner = false) => {
      await zapiszFracht(db, frachtId, {
        trackerEnabled: false,
        tripFinalizedAt: fracht.tripFinalizedAt || nowIso,
        ...extraPatch,
      });
      if (syncPartner && linkedId) await zapiszFracht(db, linkedId, extraPatch);
    };

    const recipientEmail = (fracht.zleceniodawcaEmail || "").trim();
    if (!recipientEmail) {
      console.log(`[finalizeTrip] No zleceniodawcaEmail (source=${source}): ${frachtId}`);
      await updateFracht();
      await db.collection("emailLogs").add({
        sentAt: nowIso, type: "trip_summary", frachtId, source, status: "skipped_no_recipient",
      });
      return { ok: true, emailSent: false, reason: "no_recipient" };
    }

    const configSnap = await db.doc("config/email").get();
    const config = configSnap.exists ? configSnap.data() : {};
    const apiKey = config.resendApiKey || config.sendgridApiKey;
    if (!apiKey) {
      console.error("[finalizeTrip] No email API config");
      await updateFracht();
      await db.collection("emailLogs").add({
        sentAt: nowIso, type: "trip_summary", frachtId, source, recipients: [recipientEmail],
        status: "error", error: "no_email_config",
      });
      return { ok: true, emailSent: false, reason: "no_email_config" };
    }

    // emailContent flags z fracht (z defaults gdy legacy/brak)
    const emailContent = (fracht.emailContent && typeof fracht.emailContent === "object")
      ? fracht.emailContent
      : { adresy: true, cmrZal: true, cmrRoz: true, towar: false, damage: false };

    const html = buildTripSummaryEmailHTML(fracht, vehicle, stats,
      isRoundTripFinal
        ? { partner: linkedFracht, partnerStats, partnerRole, events, partnerEvents, emailContent }
        : { events, emailContent }
    );
    const nrZlecenia = fracht.nrZlecenia || fracht.nrRef || "—";
    const subject = isRoundTripFinal
      ? `🔄 Kółko zakończone — ${nrZlecenia}${linkedFracht.nrZlecenia ? ` + ${linkedFracht.nrZlecenia}` : ""}`
      : `🚛 Trasa zakończona — ${nrZlecenia}`;

    try {
      // Resend domyślnie NIE przepisuje linków (brak click-tracking) → token Firebase
      // Storage w URL zostaje nienaruszony (przy SendGrid trzeba było to wyłączać ręcznie,
      // inaczej redirect gubił token → 404 u klienta).
      await sendEmailsResend(apiKey, [{
        from: config.senderEmail || "flotaVBS@fleetstat.pl",
        to: [recipientEmail],
        subject,
        html,
      }]);
      console.log(`[finalizeTrip] Email sent to ${recipientEmail} (source=${source}, roundTrip=${isRoundTripFinal}): ${frachtId}`);
      // Round-trip: tripEmailSentAt na obu frachtach (idempotency block dla partnera też,
      // żeby gdy partner kliknie "Wyślij podsumowanie" manual nie wysłał drugiego maila).
      await updateFracht({ tripEmailSentAt: nowIso, tripEmailRecipient: recipientEmail }, isRoundTripFinal);
      await db.collection("emailLogs").add({
        sentAt: nowIso,
        type: isRoundTripFinal ? "round_trip_summary" : "trip_summary",
        frachtId, source, recipients: [recipientEmail], status: "sent",
        ...(isRoundTripFinal && { linkedFrachtId: linkedId }),
      });
      return { ok: true, emailSent: true, sentAt: nowIso, recipient: recipientEmail, roundTrip: isRoundTripFinal };
    } catch (e) {
      console.error(`[finalizeTrip] Email send failed (source=${source}): ${e.message}`);
      // Tracker auto-off mimo to (admin może retry mailem; trasa zakończona niezależnie)
      await updateFracht();
      await db.collection("emailLogs").add({
        sentAt: nowIso, type: "trip_summary", frachtId, source, recipients: [recipientEmail],
        status: "error", error: e.message,
      });
      return { ok: true, emailSent: false, reason: "send_failed", error: e.message };
    }
  }
);

// ═══════════════════════════════════════════════════════════════
// pobierzDokumentPojazdu — dokument pojazdu ze znakiem wodnym Z DATĄ POBRANIA + ślad w auditLog
// ═══════════════════════════════════════════════════════════════
// Decyzja usera 23.11.2026: w aplikacji „Pobierz" ma dawać plik z logo VBS i datą pobrania, a w dzienniku
// ma zostać, kto i kiedy go pobrał. Linki w ofertach dla klientów zostają przy stałej kopii (`fileUrl`).
//
// Dlaczego serwer: przeglądarka nie pobierze pliku ze Storage (brak CORS), a ślad zapisany przez serwer
// jest wiarygodny — front nie może go pominąć ani podmienić.
// Jak: czysty oryginał (`oryginalPath`) → znak → plik tymczasowy `pobrania/{uid}/…` z jednorazowym tokenem
// → front dostaje link. Pliki tymczasowe starsze niż godzina kasujemy przy kolejnych wywołaniach;
// reguły Storage nie wpuszczają do `pobrania/` nikogo po ścieżce (domyślne „nic").
const { dataPobrania, rodzajPliku, oznaczDoPobrania, nazwaPliku } = require("./lib/znakWodnyPobrania");

exports.pobierzDokumentPojazdu = onCall(
  { region: "europe-west1", memory: "1GiB", timeoutSeconds: 120 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "Musisz być zalogowany.");
    if (!["admin", "dyspozytor"].includes(request.auth.token.role)) {
      throw new HttpsError("permission-denied", "Brak dostępu do dokumentów pojazdów.");
    }
    const docId = String(request.data?.docId || "");
    if (!docId || docId.includes("/")) throw new HttpsError("invalid-argument", "Wymagany: docId");
    // `podglad: true` = okno podglądu w aplikacji: samo logo BEZ daty (user, 23.11.2026), plik do wyświetlenia
    // (inline) zamiast załącznika, w dzienniku osobny rodzaj wpisu (`preview`), żeby nie mylić z pobraniem.
    const podglad = request.data?.podglad === true;

    const db = getFirestore();
    const snap = await db.collection("vehicleDocs").doc(docId).get();
    if (!snap.exists) throw new HttpsError("not-found", "Nie ma takiego dokumentu.");
    const d = snap.data();
    const bucket = getStorage().bucket();
    const kto = request.auth.token.email || "";
    const slad = (details) => db.collection("auditLog").add({
      action: podglad ? "preview" : "download", module: "vehicleDocs",
      details: { id: docId, vehicleId: d.vehicleId || "", label: d.label || "", kind: d.kind || "", ...details },
      uid: request.auth.uid, email: kto, displayName: request.auth.token.name || kto, ts: new Date().toISOString(),
    });

    // `bajty: true` = odczyt danych technicznych ze świadectwa zgodności (29.12.2026). Przeglądarka musi stronę
    // obrócić i pociąć na powiększone fragmenty, zanim da ją AI, a sama pliku ze Storage nie pobierze (brak CORS).
    // Oddajemy CZYSTY oryginał (bez znaku wodnego — logo na drobnym druku psuje odczyt) jako base64; ślad w dzienniku.
    if (request.data?.bajty === true) {
      const sciezkaZrodla = d.oryginalPath || d.storagePath;
      if (!sciezkaZrodla) throw new HttpsError("failed-precondition", "Ten dokument nie ma pliku.");
      const plikZrodla = bucket.file(sciezkaZrodla);
      const [meta] = await plikZrodla.getMetadata();
      // Odpowiedź funkcji ma limit 10 MB, a base64 dokłada 1/3.
      if (Number(meta.size) > 7 * 1024 * 1024) throw new HttpsError("failed-precondition", "Plik jest za duży do odczytu (ponad 7 MB) — wgraj lżejszy skan.");
      const [bufor] = await plikZrodla.download();
      await db.collection("auditLog").add({
        action: "read", module: "vehicleDocs",
        details: { id: docId, vehicleId: d.vehicleId || "", label: d.label || "", kind: d.kind || "", cel: "odczyt danych technicznych" },
        uid: request.auth.uid, email: kto, displayName: request.auth.token.name || kto, ts: new Date().toISOString(),
      });
      return { base64: bufor.toString("base64"), typ: meta.contentType || "", nazwa: d.fileName || "" };
    }

    // Źródło = czysty oryginał. Gdy go nie ma, a plik główny nie ma znaku (nakładanie przy wgrywaniu
    // się nie udało) — plik główny. Plik główny JUŻ ze znakiem oddajemy bez zmian, żeby nie nakładać dwóch.
    const zrodlo = d.oryginalPath || (!d.znakWodny ? d.storagePath : "");
    const rodzaj = rodzajPliku(zrodlo);
    const data = podglad ? "" : dataPobrania();
    if (!zrodlo || !rodzaj) {
      if (!d.fileUrl) throw new HttpsError("failed-precondition", "Ten dokument nie ma pliku.");
      await slad({ znak: d.znakWodny || "bez znaku" });
      return { url: d.fileUrl, znak: false };
    }

    let wynik;
    try {
      const [bufor] = await bucket.file(zrodlo).download();
      wynik = await oznaczDoPobrania(bufor, rodzaj, data);
    } catch (e) {
      // Np. PDF zaszyfrowany — oddajemy stałą kopię, ale ślad pobrania i tak zostaje.
      console.error(`[pobierzDokumentPojazdu] ${docId}: znak się nie nałożył`, e);
      if (!d.fileUrl) throw new HttpsError("internal", "Nie udało się przygotować pliku.");
      await slad({ znak: d.znakWodny || "bez znaku", blad: String(e?.message || e).slice(0, 200) });
      return { url: d.fileUrl, znak: false };
    }

    const sciezka = `pobrania/${request.auth.uid}/${Date.now()}_${crypto.randomBytes(6).toString("hex")}.pdf`;
    const token = crypto.randomUUID();
    await bucket.file(sciezka).save(wynik, {
      contentType: "application/pdf",
      metadata: {
        contentDisposition: `${podglad ? "inline" : "attachment"}; filename="${nazwaPliku(d.label)}.pdf"`,
        cacheControl: "private, no-store",
        metadata: { firebaseStorageDownloadTokens: token },
      },
    });
    await slad({ znak: podglad ? "logo VBS (podgląd, bez daty)" : `logo VBS · ${data}` });

    // Sprzątanie po poprzednich pobraniach — błąd tutaj nie może zepsuć bieżącego pobrania.
    try {
      const [stare] = await bucket.getFiles({ prefix: "pobrania/" });
      const granica = Date.now() - 60 * 60 * 1000;
      await Promise.all(stare.filter(f => new Date(f.metadata.timeCreated).getTime() < granica).map(f => f.delete().catch(() => {})));
    } catch (e) { console.warn("[pobierzDokumentPojazdu] sprzątanie", e); }

    return {
      url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(sciezka)}?alt=media&token=${token}`,
      znak: true, data,
    };
  }
);
