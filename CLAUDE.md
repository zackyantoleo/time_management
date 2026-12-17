# Catet — panduan pengembangan

Aplikasi web statis berbahasa Indonesia: catatan cepat berprioritas +
rutinitas harian + log kerja + integrasi Jira. Tanpa build step, tanpa
dependensi, tanpa framework. Data pengguna di `localStorage`.

## Alur kerja git (WAJIB)

- **JANGAN pernah push langsung ke `main`.**
- Setiap perubahan dibuat di **branch baru sendiri** yang dibuat dari `main`
  terbaru (mis. `fitur/nama-fitur`, `fix/nama-bug`), lalu di-push ke branch itu.
- Pemilik repo yang memutuskan merge ke `main`. Merge ke `main` otomatis
  men-deploy ke GitHub Pages (https://zackyantoleo.github.io/time_management/)
  lewat `.github/workflows/pages.yml`.

## Struktur

- `index.html` — markup saja; memuat CSS + JS lewat tag `<link>`/`<script src>`
- `assets/css/styles.css` — seluruh style (token tema di `:root`, terang & gelap)
- `assets/js/` — satu file per fitur, **skrip klasik** (bukan ES module, supaya
  tetap jalan dari `file://`), berbagi state lewat global scope. Urutan muat
  di `index.html` penting:
  1. `util.js` — helper DOM (`$`, `el`), `uid`, format tanggal/waktu, salin teks
  2. `tasks.js` — state `tasks` + `worklog`; skor dinamis (`skorTugas`, `masukHariIni`); selesai/batal/fokus; tumpukan interupsi (`fokuskan`, `lanjutkanTumpukan` — field `ditumpuk` di tugas)
  3. `sprints.js` — sprint (nama + tanggal selesai); `sprintPts` menekan skor anggotanya (sadar-beban); `sprintKuotaHariIni` = jatah harian burn-down untuk "Do today"; `completeSprint` tutup + log. Sprint OTOMATIS dari Jira (`rekonsiliasiSprintJira` di syncJira; id `jira:<id>`, field `auto`) — dibuat/ditaut dari sprint aktif tiket (field Sprint `customfield_*`); yang hilang dari Jira & tanpa tugas aktif TIDAK dihapus tapi ditutup ke riwayat (muncul lagi di Jira → dihidupkan lagi); manual tetap didukung; penetapan manual (tombol 🏃/chip) boleh menyasar sprint auto juga — flag `sprintManual` di tugas membuat rekonsiliasi tidak melawannya. **Riwayat sprint**: sprint ditutup (`status: "selesai"`, `selesaiPada`) menyimpan snapshot `hasil` `{ total, beres, items: [{ text, done, priority }] }` (`ringkasSprint`, satu baris per tiket; dibuat di `completeSprint` / saat rekonsiliasi menutup sprint auto, SEBELUM tugas carry-over dilepas) karena tugas selesai diarsipkan 30 hari; `hasilSprint` fallback hitung dari tugas untuk data lama. Retensi `RIWAYAT_SPRINT_BULAN` = 2 bulan kalender sejak ditutup (`hapusRiwayatPada`; data lama tanpa `selesaiPada` → akhir sprint): `riwayatSprintList` menyembunyikan yang kedaluwarsa, `pangkasRiwayatSprint` membuangnya + melepas `sprintId` tugasnya (tanpa klaim dirty — deterministik; dipanggil di `initApp` & tiap rekonsiliasi). UI: `renderSprintRiwayat`/`sprintRiwayatRow` di `jira.js` (lipatan Completed sprints, detail read-only, ikut disaring kotak cari tab Jira)
  4. `capture.js` — kolom catat cepat (prioritas, kapan, `addTask`)
  5. `routines.js` — rutinitas harian + render section-nya
  6. `jira.js` — autolink kode tiket, inbox tiket, impor, sinkron via proxy; topik BAU (`jira.bau`, `cocokBau`, `syncBau` — worklog non-sprint ke tiket topik, mis. project TDBU)
  6b. `calendar.js` — jadwal Google Calendar (secret iCal URL) → section "Today's meetings" di Board + tab **Calendar** (`renderCalendar`: agenda 7 hari lalu s/d 31 hari depan, dikelompokkan per hari); tarik via proxy (`/calendar`, rentang `CAL_BACK`/`CAL_AHEAD`), parse iCal + RRULE di Worker
  6c. `testcases.js` — panel **Test cases** pada task bertiket Jira (tombol 🧪 di baris tugas & kartu fokus): tempel test case hasil AI (markdown Title/Precondition/Test Step(s)/Expected Result atau JSON `catet.testcases.v1`) → `parseTestCases` → `validateTestCases` (error memblokir, warning tidak; maks 20 case) → pratinjau → **Dry run** (`POST /testcases/preview` di Worker, read-only: project aktif di QAlity (+ `TC_PROJECT_TERVERIFIKASI`, mis. PROD), duplikat, baris step/data/result persis; mapping: precondition → data step 1, expected berawalan `Step N:` → result step N (`TC_AWALAN_STEP`, sama dengan `stepExpected` di Worker; warning bila N di luar jumlah step atau case banyak step tanpa awalan), sisanya → step terakhir, nomor per step) → **Push** (konfirmasi, `POST /testcases/push` dengan `previewHash`; Worker membuat test case QAlity + link `QAlity Test` + baca balik; hanya bila flag Worker `TESTCASE_PUSH_ENABLED=on`, selain itu 404). **History** (`GET /testcases`, dimuat saat panel dibuka) + **Retry link** (`POST /testcases/relink`) untuk case Unlinked/Unverified. `qalitySettingsForm` = isian token QAlity di Settings → Account (dipanggil `renderSignedIn` di `jira.js`, simpan lewat `POST /me/qality`). Draft per task di `catet.testcaseDrafts.v1` (tidak ikut `/state`/backup). **Mode banyak tiket** = chip **Test cases** di tab Jira (`jiraFilterMode` di `jira.js`: `"inbox" | "missing" | "testcases"`) → `renderTestCaseBulk`: tempel JSON `[{ task_id, task_name, endpoint, test_cases: [{ title, precondition, test_steps, expected_result }] }]` (atau satu objek; alias `preconditions`/`steps`/`expected`; `id`/`scenario_type` diabaikan tanpa warning) → `parseTestCaseBundle` (satu kelompok per tiket; `task_id` kosong/salah/ganda = error tiket itu) → `cekBundleTestCase` (maks 20 case per tiket, maks 10 tiket dicentang) → **Dry run all** (`/testcases/preview` per tiket, berurutan; hasil per tiket memakai `sig`; judul Jira `issueSummary` dibandingkan longgar dengan `task_name`, beda = warning) → **Push all** (`rencanaPushBundle`: hanya tiket dengan Dry run berlaku + case baru; satu `confirm()`, lalu `/testcases/push` per tiket dengan `previewHash`-nya sendiri; berhenti bila respons bukan 200/jaringan putus atau ada `failed`/`pending`, sisanya **Not tried**) + Retry link di hasil push. **Change ticket** (tombol di kepala tiap tiket; mis. AI memberi key tiket dev padahal test case untuk tiket QA): isian key + datalist task bertiket yang belum selesai → `gantiTiketBulkTestCase` → `gantiTiketBundle` menulis ulang `task_id` di teks (JSON di-stringify ulang, pagar ``` hilang) + draft, Parse ulang; centang, Dry run (per key + `sig`), dan hasil push tetap; Actual result GAP ikut pindah (`pindahActualGap`). Ditolak bila key tidak valid, sudah ada di tempelan, teks basi, atau sedang berjalan. **Edit title** (tombol di kepala tiap kartu case, mode banyak tiket & panel 🧪 bila tempelannya JSON; markdown tidak): `kartuTestCase(..., simpanJudul)` + `formJudulTestCase`, state `testcaseUbahJudul` `{ scope, i, nilai, error }` (ditutup saat Parse/Clear) → `gantiJudulBulkTestCase` / `gantiJudulPanelTestCase` → `gantiJudulJson` menulis ulang `title` case ke-k (indeks melewati GAP, sama seperti parse) + draft, Parse ulang; centang tetap, Dry run lama jadi basi lewat `sig`. Title kosong / diawali `GAP:` ditolak (`cekJudulBaru`). Title disimpan TANPA judul tiket — prefix tetap dari Dry run. Draft `catet.testcaseBulkDraft.v1` `{ text, updatedAt }`, dibersihkan hanya bila semua tiket di tempelan beres; dihapus saat sign out. Panel 🧪 per task memakai `parseTestCasesUntukTiket`: tempelan banyak tiket → hanya kelompok tiket task itu. Bila tiket task tidak ada di tempelan, `pindah` → tombol **Use <key> for <tiket task>** (`pindahTiketPanelTestCase`, task_id ditulis ulang lalu Parse ulang). **Prefix judul tiket** (dua mode): `previewTestCase` membaca judul tiket lewat `GET /testcases?issue=` (read-only) lalu `beriPrefixTestCase` → title `"<judul tiket Jira> - <title>"` (tidak dobel bila sudah diawali itu); `sig` tetap dari case sebelum prefix, isi yang dikirim disimpan sebagai `kirim` di state Dry run dan dipakai persis oleh Push (previewHash). `judulLamaTestCase` = warning bila test case ter-link berjudul sama TANPA prefix (dibuat sebelum ada prefix; Worker tidak menganggapnya duplikat). **AI prompt template** (`TESTCASE_PROMPT`, `<details id="tcb-prompt">` + Copy prompt di mode banyak tiket) = format JSON + standar penulisan untuk AI lain; contoh JSON di dalamnya wajib tetap terbaca `parseTestCaseBundle`. **GAP findings**: case berjudul `GAP: …` (temuan AI) dipisah saat Parse (`pisahGapTestCase` → `gaps`; tidak memblokir Dry run/Push test case; tiket yang isinya hanya GAP = `hanyaGap`, tidak tertahan dan tidak ikut Push all) → `bagianGapTestCase` di panel 🧪 dan tiap tiket mode banyak tiket: **Actual result** wajib (draft `catet.bugDrafts.v1`) → **Dry run bug** (`POST /bugs/preview`, read-only) → **Create bug** (konfirmasi, `POST /bugs/push` dengan `previewHash`; Worker membuat Bug `[Feedback] <temuan>` di project tiket, parent = epic tiket, assignee = assignee tiket, link `Relates`, baca balik; Unlinked → Retry link; hanya bila flag Worker `BUG_PUSH_ENABLED=on`). State per GAP di `bugGap` (id `<KEY>|<judul>`), dibuang saat ganti akun. Draft test case tidak dibersihkan otomatis selama tempelan masih berisi GAP
  7. `board.js` — render papan (kartu fokus, "Kerjakan hari ini" terurut skor, "Nanti" terlipat)
  8. `worklog.js` — render tab Log kerja, salin per hari, kirim worklog → Jira
  9. `reminders.js` — toggle pengingat, toast + bip, notifikasi, `checkDue`
  10. `sync.js` — sinkron antar perangkat via Worker+KV (`syncDirty` dipanggil
      semua `save*()`); `backup.js` — ekspor/impor data ke file .json
      semua `save*()`; push debounce, pull saat buka/visible; last-write-wins)
  11. `settings.js` — render panel Settings (`renderSettings`), dibuka lewat
      tombol kecil ⚙️ di pojok kanan atas header (`#settings-btn`), bukan tab
      di `.tabs`. Hanya me-mount `renderAksesSection` (kode akses + kredensial
      Jira + Google Calendar, didefinisikan di `jira.js`/`calendar.js`) ke
      `#settings-access`. Baris Reminders & Backup di panel ini markup-nya
      statis di `index.html` (tombol `#notif-btn`/`#export-btn`/`#import-btn`
      sama persis, cuma pindah lokasi dari header lama) supaya binding sekali
      di `initReminders()`/`initBackup()` tidak perlu diulang saat panel
      dirender ulang.
  12. `app.js` — `view`/`render()`/`setView()` + `initApp()` (semua binding & timer)
- `sw.js` — service worker network-first + auto-update (reload saat SW baru aktif); **tambahkan file baru ke `ASSETS`
  dan naikkan versi `CACHE`** setiap daftar aset berubah
- `manifest.webmanifest` + `icon-*.png` — PWA (Add to Home Screen)
- `worker/` — proxy Cloudflare Worker untuk Jira (deploy manual oleh pemilik,
  bukan bagian dari Pages); panduan di `worker/README.md`
- Kunci localStorage: `catet.tasks.v1`, `catet.worklog.v1`, `catet.routines.v1`,
  `catet.routineday.v1`, `catet.reminders.v1`, `catet.jira.v1`,
  `catet.sprints.v1` (+ `catet.testcaseDrafts.v1`, `catet.testcaseBulkDraft.v1`, dan `catet.bugDrafts.v1`, lokal per perangkat) — jaga
  kompatibilitas mundur; kalau skema berubah, tulis migrasi, jangan menghapus
  data pengguna.

## Konvensi kode

- Fungsi render membangun DOM dengan `el()`/`append` — **jangan pernah**
  merender teks pengguna lewat `innerHTML`.
- Setelah mengubah state: panggil fungsi `save*()` yang sesuai lalu `render()`.
- Binding event global dan `setInterval` hanya di `initApp()` (`app.js`),
  bukan di top-level file fitur.

## Verifikasi sebelum commit

1. `node --check assets/js/*.js` (loop semua file).
2. Uji end-to-end dengan Playwright + Chromium headless
   (`/opt/pw-browsers/.../chrome`): jalankan alur yang diubah lewat dua cara —
   `file://` langsung dan `python3 -m http.server` — pastikan tanpa error
   console, lalu screenshot tema terang & gelap.
3. Bahasa UI: label pendek (tombol, tab, judul section, chip, badge) berbahasa
   Inggris; teks penjelasan (hint, empty state, dialog/alert, tooltip) tetap
   berbahasa Indonesia. Nama hari/bulan tetap format Indonesia.
