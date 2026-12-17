// Synthetic fixtures only. Tempelan test case banyak tiket (JSON dari AI):
// parse per tiket, validasi per tiket + batas tempelan, pemilihan kelompok untuk
// panel per task, rencana Push all, dan pembanding judul Jira (tanpa DOM/jaringan).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'assets/js/testcases.js'), 'utf8');

function load(store = new Map()) {
  const context = vm.createContext({
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    tasks: [],
  });
  vm.runInContext(source, context); // tidak boleh menyentuh DOM saat dimuat
  return { run: code => vm.runInContext(code, context), context, store };
}
const { run } = load();
const plain = x => JSON.parse(JSON.stringify(x));
const bundle = text => plain(run('parseTestCaseBundle')(text));
const parse = text => plain(run('parseTestCases')(text));
const forTicket = (text, key) => plain(run('parseTestCasesUntukTiket')(text, key));
const cek = (parsed, pilihTiket, pilih) => plain(run('cekBundleTestCase')(parsed, pilihTiket, pilih));
const all = parsed => [parsed.groups.map(() => true), parsed.groups.map(g => g.cases.map(() => true))];

const kasus = (n, extra = {}) => ({
  id: 'TC-' + String(n).padStart(3, '0'), scenario_type: n % 2 ? 'positive' : 'negative',
  title: 'Verify Example Case ' + n, precondition: 'Example precondition ' + n + '.',
  test_steps: ['Send an example request ' + n + '.'], expected_result: ['Example response ' + n + ' is returned.'], ...extra,
});
const tiket = (key, n, extra = {}) => ({ task_id: key, task_name: 'Example Ticket ' + key, endpoint: 'GET /example/' + key.toLowerCase(),
  test_cases: Array.from({ length: n }, (_, i) => kasus(i + 1)), ...extra });
const sample = [tiket('ABC-101', 3), tiket('ABC-102', 5)];

// Daftar tiket → satu kelompok per tiket; field AI dipetakan ke bentuk internal;
// id & scenario_type diabaikan tanpa warning (K3).
{
  const r = bundle(JSON.stringify(sample, null, 2));
  assert.equal(r.bundle, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.groups.map(g => [g.key, g.taskName, g.endpoint, g.cases.length, g.errors.length]),
    [['ABC-101', 'Example Ticket ABC-101', 'GET /example/abc-101', 3, 0], ['ABC-102', 'Example Ticket ABC-102', 'GET /example/abc-102', 5, 0]]);
  assert.deepEqual(r.groups[0].cases[0], {
    title: 'Verify Example Case 1', preconditions: ['Example precondition 1.'],
    steps: ['Send an example request 1.'], expected: ['Example response 1 is returned.'], ignored: [],
  });
  const v = cek(r, ...all(r));
  assert.equal(v.ok, true);
  assert.deepEqual(v.groups.map(g => [g.siap, g.errors.length, g.dipilih.length]), [[true, 0, 3], [true, 0, 5]]);
  assert(v.groups.every(g => g.v.cases.every(c => !c.warnings.some(w => /id|scenario_type/.test(w)))), 'id/scenario_type tanpa warning');
}

// Satu objek tiket (bukan daftar), dibungkus ```json; CRLF.
{
  const r = bundle(('```json\n' + JSON.stringify(tiket('ABC-103', 1)) + '\n```').replace(/\n/g, '\r\n'));
  assert.equal(r.bundle, true);
  assert.deepEqual(r.groups.map(g => [g.key, g.cases.length]), [['ABC-103', 1]]);
}

// Alias field + teks tunggal vs daftar; field lain → warning "tidak dikenal";
// alias dan nama utama sekaligus → error (tidak ada data yang dibuang diam-diam).
{
  const r = bundle(JSON.stringify([{ task_id: 'ABC-104', test_cases: [
    { title: '  Verify   Alias  Fields ', preconditions: ['Pre A.', '  ', 'Pre B.'], steps: 'Open the example page.', expected: 'Page opens.' },
    { title: 'Verify Extra Field', test_steps: ['Do it.'], expected_result: ['Done.'], priority: 'High', id: 7, scenario_type: 'edge' },
    { title: 'Verify Both Names', precondition: 'A.', preconditions: ['B.'], test_steps: ['Do.'], expected_result: ['Ok.'] },
    { title: 42, test_steps: [1], expected_result: ['Ok.'] },
    'not-a-case',
  ] }]));
  const g = r.groups[0];
  assert.deepEqual(g.cases[0], { title: 'Verify Alias Fields', preconditions: ['Pre A.', 'Pre B.'], steps: ['Open the example page.'], expected: ['Page opens.'], ignored: [] });
  assert.deepEqual(g.cases[1].ignored, ['priority']);
  assert.equal(g.cases.length, 5, 'nomor case sejajar dengan input');
  assert(g.errors.some(e => /Case #3/.test(e) && /precondition” dan “preconditions/.test(e)));
  assert(g.errors.some(e => /Case #4/.test(e) && /title/.test(e)));
  assert(g.errors.some(e => /Case #4/.test(e) && /test_steps/.test(e)));
  assert(g.errors.some(e => /Case #5 bukan objek/.test(e)));
  const v = cek(r, [true], [[true, true, false, false, false]]);
  assert.equal(v.groups[0].siap, false, 'error parse memblokir tiket walau case-nya tidak dicentang');
  const w = v.groups[0].v.cases[1].warnings.join('\n');
  assert.match(w, /“priority” tidak dikenal/);
  assert.doesNotMatch(w, /“id”|“scenario_type”/);
}

// task_id: hilang, kosong, bukan teks, format salah, huruf kecil (di-uppercase),
// ganda (semua kemunculan error, tidak digabung). test_cases kosong/bukan daftar.
{
  const r = bundle(JSON.stringify([
    { task_name: 'No id', test_cases: [kasus(1)] },
    { task_id: '  ', test_cases: [kasus(1)] },
    { task_id: 101, test_cases: [kasus(1)] },
    { task_id: 'ABC 101', test_cases: [kasus(1)] },
    { task_id: ' abc-105 ', test_cases: [kasus(1)] },
    tiket('ABC-106', 1), tiket('abc-106', 2),
    { task_id: 'ABC-107', test_cases: [] },
    { task_id: 'ABC-108', test_cases: 'none' },
    { task_id: 'ABC-109' },
    ['nested'],
  ]));
  assert.equal(r.bundle, true);
  const e = i => r.groups[i].errors.join(' | ');
  assert.match(e(0), /task_id kosong/);
  assert.match(e(1), /task_id kosong/);
  assert.match(e(2), /task_id harus berupa teks/);
  assert.match(e(3), /“ABC 101” bukan key tiket Jira/);
  assert.equal(r.groups[4].key, 'ABC-105');
  assert.deepEqual(r.groups[4].errors, []);
  assert.match(e(5), /ABC-106 muncul 2 kali/);
  assert.match(e(6), /ABC-106 muncul 2 kali/);
  assert.equal(r.groups[5].cases.length + r.groups[6].cases.length, 3, 'tiket ganda tidak digabung');
  assert.match(e(7), /test_cases kosong/);
  assert.match(e(8), /test_cases harus berupa daftar/);
  assert.match(e(9), /test_cases harus berupa daftar/);
  assert.match(e(10), /Item #11 bukan objek tiket/);
  // Error satu tiket hanya memblokir tiket itu.
  const v = cek(r, ...all(r));
  assert.deepEqual(v.groups.map(g => g.siap), [false, false, false, false, true, false, false, false, false, false, false]);
  assert.equal(v.ok, false, '11 tiket dicentang → error tempelan');
  const pilihTiket = r.groups.map((_, i) => i !== 10);
  const v10 = cek(r, pilihTiket, all(r)[1]);
  assert.equal(v10.ok, true, '10 tiket dicentang → boleh');
  assert.deepEqual(v10.groups.filter(g => g.siap).length, 1);
  assert.equal(v10.groups[7].errors.filter(x => /Belum ada case/.test(x)).length, 0, 'test_cases kosong tidak dobel pesan');
}

// Batas tempelan: 11 tiket dicentang → semua tertahan; 21 case dalam satu tiket
// → hanya tiket itu tertahan; hapus satu centang → siap.
{
  const r = bundle(JSON.stringify([tiket('ABC-110', 21), ...Array.from({ length: 10 }, (_, i) => tiket('ABC-' + (111 + i), 1))]));
  const [pt, pc] = all(r);
  const v = cek(r, pt, pc);
  assert.equal(v.ok, false);
  assert.match(v.errors.join(' '), /11 tiket dicentang; maksimal 10/);
  pt[5] = false;
  const v2 = cek(r, pt, pc);
  assert.equal(v2.ok, true);
  assert.equal(v2.groups[0].siap, false);
  assert.match(v2.groups[0].errors.join(' '), /21 case; maksimal 20/);
  assert.equal(v2.groups[1].siap, true, 'tiket lain tetap siap');
  pc[0][20] = false;
  assert.equal(cek(r, pt, pc).groups[0].siap, true);
  assert.equal(cek(r, pt, pc).groups[5].siap, false, 'tiket tidak dicentang tidak siap');
}

// Bukan format banyak tiket: markdown, catet.testcases.v1, JSON rusak, kosong.
{
  const md = '**Title:** Verify Example\n**Test Step(s):**\n1. Open.\n**Expected Result:**\n1. Opens.';
  const v1 = JSON.stringify({ format: 'catet.testcases.v1', cases: [{ title: 'Verify Example', steps: ['Open.'], expected: ['Opens.'] }] });
  for (const text of [md, v1, '[{"title": "Verify X"}]', '[]', '[Positive] Verify login']) {
    const r = bundle(text);
    assert.equal(r.bundle, false, text);
    assert.match(r.errors[0], /tidak berisi task_id/);
  }
  assert.match(bundle('[{"task_id": "ABC-101", "test_cases": [').errors[0], /JSON tidak valid/);
  assert.match(bundle('  ').errors[0], /Belum ada teks/);
  // Panel per task: format lama persis seperti parseTestCases.
  for (const text of [md, v1, '[{"title": "Verify X"}]', '{"format": "catet.testcases.v1", "cases": [', '']) {
    assert.deepEqual(forTicket(text, 'ABC-101'), parse(text), 'format lama tidak berubah: ' + text.slice(0, 30));
  }
}

// Panel 🧪 per task: hanya kelompok tiket task itu; info tiket lain; tidak cocok → error.
{
  const text = JSON.stringify([tiket('ABC-101', 3), tiket('ABC-102', 5), tiket('ABC-103', 1)]);
  const r = forTicket(text, 'ABC-102');
  assert.equal(r.source, 'bundle');
  assert.deepEqual(r.errors, []);
  assert.equal(r.cases.length, 5);
  assert.deepEqual(r.cases.map(c => c.title), bundle(text).groups[1].cases.map(c => c.title));
  assert.equal(r.info, 'Tempelan berisi 3 tiket; panel ini memakai ABC-102 (5 case). Tiket lain: ABC-101, ABC-103 — pakai Jira → Test cases.');
  const one = forTicket(JSON.stringify(tiket('ABC-101', 2)), 'ABC-101');
  assert.equal(one.info, 'Tempelan berisi 1 tiket; panel ini memakai ABC-101 (2 case).');
  const miss = forTicket(text, 'ABC-999');
  assert.deepEqual(miss.cases, []);
  assert.deepEqual(miss.errors, ['Tempelan tidak berisi ABC-999. Tiket di tempelan: ABC-101, ABC-102, ABC-103.']);
  const dup = forTicket(JSON.stringify([tiket('ABC-101', 1), tiket('ABC-101', 2)]), 'ABC-101');
  assert.match(dup.errors.join(' '), /ABC-101 muncul 2 kali/, 'tiket ganda tetap diblokir di panel per task');
  const bad = forTicket(JSON.stringify([{ task_id: 'ABC-101', test_cases: [] }]), 'ABC-101');
  assert.match(bad.errors.join(' '), /test_cases kosong/);
}

// Rencana Push all: hanya tiket dengan Dry run yang masih berlaku (sig = key +
// isi case dicentang sekarang), sukses, dan ada case baru; previewHash milik
// tiket itu sendiri; yang dipush = `kirim` Dry run (sudah ber-prefix); sisanya
// dikecualikan beserta alasannya.
{
  const r = run(`parseTestCaseBundle(${JSON.stringify(JSON.stringify([tiket('ABC-101', 2), tiket('ABC-102', 2), tiket('ABC-103', 1), tiket('ABC-104', 1), tiket('ABC-105', 1)]))})`);
  const pt = r.groups.map(() => true), pc = r.groups.map(g => g.cases.map(() => true));
  const sig = (i) => run('sigTestCase')(r.groups[i].key, r.groups[i].cases.filter((_, j) => pc[i][j]));
  const ok = (key, create, hash) => ({ issueKey: key, project: { key: 'ABC' }, counts: { create, skip: 0 }, plan: [], previewHash: hash });
  const kirim = (i) => run('beriPrefixTestCase')(r.groups[i].cases.filter((_, j) => pc[i][j]), 'Example Ticket ' + r.groups[i].key);
  const dry = {
    'ABC-101': { sig: sig(0), loading: false, error: '', rinci: [], data: ok('ABC-101', 2, 'a'.repeat(64)), kirim: kirim(0) },
    'ABC-102': { sig: sig(1), loading: false, error: 'Dry run gagal: Project ABC belum aktif', rinci: [], data: null, kirim: null },
    'ABC-103': { sig: sig(2), loading: false, error: '', rinci: [], data: ok('ABC-103', 0, 'c'.repeat(64)), kirim: kirim(2) },
    'ABC-104': { sig: sig(3), loading: false, error: '', rinci: [], data: ok('ABC-104', 1, 'd'.repeat(64)), kirim: kirim(3) },
  };
  const plan = () => plain(run('rencanaPushBundle')(r, pt, pc, dry));
  let p = plan();
  assert.deepEqual(p.siap.map(x => [x.key, x.n, x.d.previewHash, x.cases.length]), [['ABC-101', 2, 'a'.repeat(64), 2], ['ABC-104', 1, 'd'.repeat(64), 1]]);
  assert.deepEqual(p.siap[0].cases.map(c => c.title), ['Example Ticket ABC-101 - Verify Example Case 1', 'Example Ticket ABC-101 - Verify Example Case 2'], 'push memakai judul ber-prefix dari Dry run');
  assert.deepEqual(p.kecuali, [
    { key: 'ABC-102', alasan: 'Dry run gagal' },
    { key: 'ABC-103', alasan: 'tidak ada case baru (semua Skip)' },
    { key: 'ABC-105', alasan: 'belum Dry run, atau isinya berubah sejak Dry run' },
  ]);
  // Centang case ABC-101 berubah → Dry run-nya tidak berlaku lagi; tiket lain tidak terpengaruh.
  pc[0][1] = false;
  p = plan();
  assert.deepEqual(p.siap.map(x => x.key), ['ABC-104']);
  assert.deepEqual(p.kecuali[0], { key: 'ABC-101', alasan: 'belum Dry run, atau isinya berubah sejak Dry run' });
  pc[0][1] = true;
  pt[3] = false;
  p = plan();
  assert.deepEqual(p.siap.map(x => x.key), ['ABC-101']);
  assert(p.kecuali.some(x => x.key === 'ABC-104' && x.alasan === 'tidak dicentang'));
  dry['ABC-101'].loading = true;
  assert.deepEqual(plan().siap, [], 'Dry run yang masih berjalan tidak bisa dipush');
  dry['ABC-101'] = { ...dry['ABC-101'], loading: false, kirim: null };
  assert.deepEqual(plan().kecuali.find(x => x.key === 'ABC-101'), { key: 'ABC-101', alasan: 'Dry run gagal' }, 'tanpa isi kirim = tidak bisa dipush');
}

// Prefix judul tiket: "<judul tiket> - <title>", tidak dobel, input tidak diubah.
{
  const prefix = (cases, judul) => plain(run('beriPrefixTestCase')(cases, judul));
  const c = [{ title: 'Verify success', preconditions: ['P.'], steps: ['S.'], expected: ['E.'] },
    { title: '[partner service]  create endpoint redeem -  Verify failed', preconditions: [], steps: ['S.'], expected: ['E.'] },
    { title: 'Create endpoint redeem works', preconditions: [], steps: ['S.'], expected: ['E.'] }];
  const p = prefix(c, '  [Partner Service] Create   endpoint redeem ');
  assert.deepEqual(p.map(x => x.title), ['[Partner Service] Create endpoint redeem - Verify success',
    '[partner service]  create endpoint redeem -  Verify failed',
    '[Partner Service] Create endpoint redeem - Create endpoint redeem works']);
  assert.deepEqual(p[0].steps, ['S.'], 'field lain tetap');
  assert.equal(c[0].title, 'Verify success', 'case asli tidak diubah (sig tetap)');
  assert.deepEqual(prefix(c, ''), plain(c), 'judul tiket kosong = tanpa prefix');
  // Prefix tanpa pemisah " - " (judul tiket kebetulan sama dengan awal title) tetap ditambahkan.
  assert.equal(prefix([{ title: 'Verify OTP success' }], 'Verify OTP')[0].title, 'Verify OTP - Verify OTP success');

  // Test case lama ter-link berjudul TANPA prefix → peringatan kembar.
  const lama = (existing, asli, baru) => run('judulLamaTestCase')({ existing }, asli, baru);
  const ex = [{ key: 'CD-900', summary: 'Verify  success' }];
  assert.equal(lama(ex, { title: 'verify success' }, 'Ticket - verify success'), 'CD-900');
  assert.equal(lama(ex, { title: 'Verify failed' }, 'Ticket - Verify failed'), null);
  assert.equal(lama(ex, { title: 'Verify success' }, 'Verify success'), null, 'tanpa prefix → Worker sudah menandai Skip');
  assert.equal(lama(undefined, { title: 'Verify success' }, 'Ticket - Verify success'), null);
}

// Template prompt AI: contoh JSON di dalamnya terbaca parseTestCaseBundle tanpa
// error, menyebut semua field yang dibaca, dan memberi tahu prefix otomatis.
{
  const prompt = run('TESTCASE_PROMPT');
  const blok = prompt.match(/```json\n([\s\S]*?)\n```/);
  assert(blok, 'prompt memuat blok ```json');
  const r = bundle(blok[0]);
  assert.equal(r.bundle, true);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.groups.map(g => [g.key, g.taskName, g.endpoint, g.cases.length, g.errors]), [['ABC-123', 'Exact Jira ticket title', 'POST /example/path', 1, []]]);
  assert.deepEqual(r.groups[0].cases[0], { title: 'Verify ...', preconditions: ['...'], steps: ['...'], expected: ['...', '...'], ignored: [] });
  for (const f of ['task_id', 'task_name', 'endpoint', 'test_cases', 'title', 'precondition', 'test_steps', 'expected_result']) assert.match(prompt, new RegExp('"' + f + '"'));
  assert.match(prompt, /20 test cases per ticket and 10 tickets/);
  assert.match(prompt, /Do NOT include the ticket title/);
  assert.match(prompt, /"GAP: <what is missing or wrong>"/);
  assert.match(prompt, /test_steps \(how to reproduce\)/);
  assert.match(prompt, /CATET lists them as Bug drafts/);
  assert.match(prompt, /start every expected result with \\"Step N: \\"|start every expected result with "Step N: "/, 'aturan expected per step');
  assert.match(prompt, /## Tickets\n</);
}

// K2: task_name dari AI vs judul Jira — longgar terhadap huruf besar/tanda baca/prefiks.
{
  const mirip = (a, b) => run('judulMiripTestCase')(a, b);
  assert.equal(mirip('Get Example Profile', '[BE] Get example profile'), true);
  assert.equal(mirip('Example: Create Order!', 'example create order'), true);
  assert.equal(mirip('Get Example Profile', 'Delete Example Invoice'), false);
  assert.equal(mirip('Get Example Profile', ''), false);
}

// Draft banyak tiket: { text, updatedAt } di catet.testcaseBulkDraft.v1, terpisah dari draft per task.
{
  const store = new Map();
  const d = load(store);
  d.run('simpanDraftBulkTestCase')('[{"task_id": "ABC-101"}]');
  const raw = JSON.parse(store.get('catet.testcaseBulkDraft.v1'));
  assert.equal(raw.text, '[{"task_id": "ABC-101"}]');
  assert.ok(Number.isFinite(Date.parse(raw.updatedAt)));
  assert.equal(store.has('catet.testcaseDrafts.v1'), false);
  assert.equal(d.run('bacaDraftBulkTestCase')(), '[{"task_id": "ABC-101"}]');
  d.run('simpanDraftBulkTestCase')('  ');
  assert.equal(store.has('catet.testcaseBulkDraft.v1'), false, 'draft kosong dihapus');
  store.set('catet.testcaseBulkDraft.v1', '{rusak');
  assert.equal(d.run('bacaDraftBulkTestCase')(), '', 'storage rusak tidak melempar');
}

// Chip "Test cases" di tab Jira, mode tunggal pengganti boolean, reset saat ganti akun;
// draft banyak tiket + Actual result GAP ikut dihapus saat sign out; SW v83.
{
  const jira = fs.readFileSync(path.join(root, 'assets/js/jira.js'), 'utf8');
  assert.match(jira, /\["testcases", "Test cases", "jira-filter-testcases"\]/);
  assert.match(jira, /"jira-filter-inbox"/);
  assert.match(jira, /"jira-filter-missing-worklog"/);
  assert.doesNotMatch(jira, /jiraWorklogFilter/);
  assert.equal((jira.match(/jiraFilterMode = "inbox";\n  if \(typeof resetTestCaseBulk === "function"\) resetTestCaseBulk\(\);/g) || []).length, 2);
  assert.match(jira, /"catet\.testcaseBulkDraft\.v1", "catet\.bugDrafts\.v1",\n  \]\) localStorage\.removeItem/);
  assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /const CACHE = "catet-v86";/);
}

// GAP: dipisah dari test case saat Parse (tidak memblokir tiket), tiket yang
// hanya berisi GAP tidak tertahan dan tidak ikut Push all.
{
  const gapCase = (title, extra = {}) => kasus(9, { title, ...extra });
  const text = JSON.stringify([
    { ...tiket('ABC-101', 2), test_cases: [kasus(1), gapCase('GAP: Email domain lock is not enforced'), kasus(2)] },
    { task_id: 'ABC-102', task_name: 'Only gaps', endpoint: 'GET /gap', test_cases: [gapCase('gap : Date range filter is ignored')] },
  ]);
  const r = bundle(text);
  assert.deepEqual(r.groups.map(g => [g.key, g.cases.map(c => c.title), g.gaps.map(c => c.title), g.errors]), [
    ['ABC-101', ['Verify Example Case 1', 'Verify Example Case 2'], ['GAP: Email domain lock is not enforced'], []],
    ['ABC-102', [], ['gap : Date range filter is ignored'], []],
  ]);
  assert.deepEqual(r.groups[0].gaps[0], { title: 'GAP: Email domain lock is not enforced', preconditions: ['Example precondition 9.'],
    steps: ['Send an example request 9.'], expected: ['Example response 9 is returned.'], ignored: [] });
  const v = cek(r, ...all(r));
  assert.equal(v.ok, true);
  assert.deepEqual(v.groups.map(g => [g.siap, g.hanyaGap, g.errors]), [[true, false, []], [false, true, []]]);
  const rencana = plain(run('rencanaPushBundle')(r, ...all(r), {}));
  assert.deepEqual(rencana.kecuali.map(x => [x.key, x.alasan]), [['ABC-101', 'belum Dry run, atau isinya berubah sejak Dry run'],
    ['ABC-102', 'hanya berisi GAP (dibuat lewat Create bug)']]);
  // Tiket hanya-GAP tidak dihitung ke batas 10 tiket dicentang.
  const banyak = bundle(JSON.stringify([...Array.from({ length: 10 }, (_, i) => tiket('ABC-' + (401 + i), 1)),
    { task_id: 'ABC-499', test_cases: [gapCase('GAP: Something unclear')] }]));
  assert.equal(cek(banyak, ...all(banyak)).ok, true);
  // Panel per task: GAP + endpoint tiket ikut; info menyebut jumlah GAP.
  const t = forTicket(text, 'ABC-101');
  assert.deepEqual([t.cases.length, t.gaps.length, t.endpoint], [2, 1, 'GET /example/abc-101']);
  assert.match(t.info, /panel ini memakai ABC-101 \(2 case \+ 1 GAP\)/);
  assert.deepEqual(forTicket(text, 'ABC-102').errors, [], 'tiket hanya-GAP bukan error');
}

// GAP → Bug: summary, validasi lokal, isi kiriman, sig, draft Actual result.
{
  const store = new Map();
  const d = load(store);
  const g = { title: 'GAP:  Email domain   lock', preconditions: ['P.'], steps: ['Send POST.'], expected: ['Returns 400.'], ignored: ['x'] };
  assert.equal(d.run('ringkasanBugGap')(g), '[Feedback] Email domain lock');
  assert.deepEqual(plain(d.run('validasiGapTestCase')(g, '')), { errors: [], siap: false }, 'Actual kosong → belum siap');
  assert.deepEqual(plain(d.run('validasiGapTestCase')(g, ' API returns 201. ')), { errors: [], siap: true });
  assert.deepEqual(plain(d.run('validasiGapTestCase')({ ...g, title: 'GAP:', steps: [], expected: [] }, 'x')).errors,
    ['Temuan setelah “GAP:” kosong.', 'Tidak ada Test Step (langkah reproduksi).', 'Tidak ada Expected Result.']);
  assert.match(d.run('validasiGapTestCase')({ ...g, title: 'GAP: ' + 'x'.repeat(245) }, 'x').errors[0], /lebih dari 255/);
  assert.deepEqual(plain(d.run('kirimanGap')(g, ' API returns 201. ', 'POST /x')), { title: 'GAP:  Email domain   lock', preconditions: ['P.'],
    steps: ['Send POST.'], expected: ['Returns 400.'], actual: 'API returns 201.', endpoint: 'POST /x' }, 'ignored tidak dikirim');
  assert.notEqual(d.run('sigGap')('ABC-1', g, 'a', ''), d.run('sigGap')('ABC-1', g, 'b', ''));
  const id = d.run('idGap')('ABC-1', g);
  assert.equal(id, 'ABC-1|gap: email domain lock');
  d.run('simpanActualGap')(id, 'API returns 201.');
  assert.equal(JSON.parse(store.get('catet.bugDrafts.v1'))[id].text, 'API returns 201.');
  assert.equal(d.run('actualGap')(id), 'API returns 201.');
  d.run('simpanActualGap')(id, '  ');
  assert.equal(store.has('catet.bugDrafts.v1'), false, 'draft kosong dihapus');
  store.set('catet.bugDrafts.v1', '{rusak');
  assert.equal(d.run('bacaActualGap')(id), '', 'storage rusak tidak melempar');
  d.run('bugGap').set(id, { push: { actual: 'From push' } });
  assert.equal(d.run('actualGap')(id), 'From push', 'teks tetap tampil setelah draft dibersihkan');
  d.run('resetTestCaseBulk')();
  assert.equal(d.run('bugGap').size, 0, 'ganti akun → state GAP dibuang');
}

// Ganti tiket: AI memberi key tiket dev → task_id ditulis ulang di teks (pagar ikut
// hilang), Parse ulang memakai tiket baru; centang/Dry run/Push tetap, Actual result GAP ikut pindah.
{
  const ganti = (text, i, key) => run('gantiTiketBundle')(text, i, key);
  const teks = '```json\n' + JSON.stringify(sample, null, 2) + '\n```';
  const baru = ganti(teks, 1, 'ABC-900');
  assert.doesNotMatch(baru, /```/, 'pagar dibuang');
  const r = bundle(baru);
  assert.deepEqual(r.groups.map(g => g.key), ['ABC-101', 'ABC-900']);
  assert.deepEqual(r.groups[1].cases, bundle(teks).groups[1].cases, 'isi case tidak berubah');
  assert.equal(r.groups[1].taskName, 'Example Ticket ABC-102', 'task_name tetap');
  assert.equal(JSON.parse(baru)[1].task_id, 'ABC-900');
  assert.deepEqual(Object.keys(JSON.parse(baru)[1]), Object.keys(sample[1]), 'urutan field tetap');
  assert.equal(bundle(ganti(JSON.stringify(tiket('ABC-103', 1)), 0, 'ABC-901')).groups[0].key, 'ABC-901', 'satu objek');
  assert.equal(bundle(ganti(JSON.stringify([{ test_cases: [kasus(1)] }]), 0, 'ABC-902')).groups[0].errors.length, 0, 'task_id kosong bisa diisi');
  assert.equal(ganti('{rusak', 0, 'ABC-1'), null);
  assert.equal(ganti('**Title:** Verify X', 0, 'ABC-1'), null);
  assert.equal(ganti(JSON.stringify([tiket('ABC-1', 1), 5]), 1, 'ABC-2'), null, 'item bukan objek tiket');
  assert.equal(ganti(JSON.stringify(sample), 5, 'ABC-2'), null, 'di luar jangkauan');

  // Panel per task: tiket task tidak ada di tempelan → daftar kelompok yang bisa dipindah.
  const p = forTicket(JSON.stringify([tiket('ABC-101', 2), { task_id: 'ABC-102', test_cases: [kasus(1, { title: 'GAP: Example gap' })] }, 7]), 'ABC-555');
  assert.match(p.errors[0], /tidak berisi ABC-555/);
  assert.deepEqual(p.pindah, [{ i: 0, key: 'ABC-101' }, { i: 1, key: 'ABC-102' }], 'item bukan objek tidak ditawarkan');
  assert.equal(forTicket(JSON.stringify(sample), 'ABC-101').pindah, undefined, 'tiket ada → tidak ada tawaran');
}
{
  const d = load();
  const store = d.store;
  const gap = kasus(9, { title: 'GAP: Example lock' });
  const teks = JSON.stringify([tiket('ABC-101', 2), tiket('ABC-102', 1, { test_cases: [kasus(1), gap] })], null, 2);
  store.set('catet.testcaseBulkDraft.v1', JSON.stringify({ text: teks }));
  const parsed = d.run('parseTestCaseBundle')(teks);
  const b = { text: teks, parsed, pilihTiket: [true, false], pilih: [[true, false], [true]], dry: { 'ABC-101': { sig: 'x' } }, push: { 'ABC-101': { data: 1 } }, urutan: ['ABC-101'], jalan: null, ubahTiket: { i: 1 } };
  const ganti = (i, v) => d.run('gantiTiketBulkTestCase')(b, i, v);
  const idLama = d.run('idGap')('ABC-102', parsed.groups[1].gaps[0]);
  d.run('simpanActualGap')(idLama, 'API returns 201.');
  assert.match(ganti(1, 'bukan key'), /bukan key tiket Jira/);
  assert.match(ganti(1, 'abc-101'), /ABC-101 sudah ada di tempelan/);
  store.set('catet.testcaseBulkDraft.v1', JSON.stringify({ text: teks + ' ' }));
  assert.match(ganti(1, 'ABC-777'), /klik Parse dulu/, 'teks basi tidak ditimpa');
  assert.equal(b.text, teks);
  store.set('catet.testcaseBulkDraft.v1', JSON.stringify({ text: teks }));
  b.jalan = 'dry';
  assert.match(ganti(1, 'ABC-777'), /klik Parse lagi/, 'tidak saat Dry run/Push berjalan');
  b.jalan = null;
  assert.equal(ganti(1, ' abc-777 '), '');
  assert.deepEqual(plain(b.parsed.groups.map(g => g.key)), ['ABC-101', 'ABC-777']);
  assert.equal(JSON.parse(JSON.parse(store.get('catet.testcaseBulkDraft.v1')).text)[1].task_id, 'ABC-777', 'draft ikut diganti');
  assert.equal(b.ubahTiket, null);
  assert.deepEqual(plain([b.pilihTiket, b.pilih, b.urutan]), [[true, false], [[true, false], [true]], ['ABC-101']], 'centang & hasil push tetap');
  assert.equal(b.dry['ABC-101'].sig, 'x');
  const idBaru = d.run('idGap')('ABC-777', b.parsed.groups[1].gaps[0]);
  assert.equal(d.run('bacaActualGap')(idBaru), 'API returns 201.', 'Actual result GAP ikut pindah');
  assert.equal(d.run('bacaActualGap')(idLama), '');
  b.ubahTiket = { i: 1 };
  assert.equal(ganti(1, 'ABC-777'), '', 'key sama → tutup saja');
  assert.equal(b.ubahTiket, null);

  // Panel per task: kelompok lain dipindah ke tiket task ini.
  d.run('var JIRA_RE = /\\b([A-Z][A-Z0-9]{1,9}-\\d+)\\b/g; tasks.push({ id: "t1", text: "ABC-555 Testing example" });');
  const t = d.run('tasks[0]');
  const satu = JSON.stringify([tiket('ABC-102', 2)]);
  d.run('simpanDraftTestCase')('t1', satu);
  const hasil = { taskId: 't1', text: satu, parsed: d.run('parseTestCasesUntukTiket')(satu, 'ABC-555'), pilih: [] };
  assert.equal(d.run('pindahTiketPanelTestCase')(t, hasil, 0), '');
  const h = plain(d.run('testcaseHasil'));
  assert.equal(h.parsed.cases.length, 2);
  assert.deepEqual(h.parsed.errors, []);
  assert.equal(JSON.parse(d.run('bacaDraftTestCase')('t1'))[0].task_id, 'ABC-555', 'draft panel ikut diganti');
  d.run('simpanDraftTestCase')('t1', satu + ' ');
  assert.match(d.run('pindahTiketPanelTestCase')(t, hasil, 0), /klik Parse dulu/);
}

// Edit title: title case ke-k ditulis ulang di teks JSON (GAP tidak dihitung dalam k),
// field lain & urutan tetap; markdown tidak didukung; title GAP/kosong ditolak.
{
  const judul = (text, gi, k, t) => run('gantiJudulJson')(text, gi, k, t);
  const gap = kasus(9, { title: 'GAP: Example lock' });
  const isi = [tiket('ABC-101', 1), { ...tiket('ABC-102', 0), test_cases: [kasus(1), gap, kasus(2)] }];
  const teks = '```json\n' + JSON.stringify(isi, null, 2) + '\n```';
  const baru = judul(teks, 1, 1, 'Verify Example Renamed');
  const r = bundle(baru);
  assert.deepEqual(r.groups[1].cases.map(c => c.title), ['Verify Example Case 1', 'Verify Example Renamed'], 'k melewati GAP');
  assert.deepEqual(r.groups[1].gaps.map(c => c.title), ['GAP: Example lock']);
  assert.deepEqual(r.groups[0].cases, bundle(teks).groups[0].cases, 'tiket lain tetap');
  assert.deepEqual(Object.keys(JSON.parse(baru)[1].test_cases[2]), Object.keys(kasus(2)), 'urutan field tetap');
  assert.equal(JSON.parse(baru)[1].test_cases[2].id, 'TC-002', 'field lain tetap');
  const v1 = JSON.stringify({ format: 'catet.testcases.v1', cases: [{ title: 'Verify A', steps: ['S.'], expected: ['E.'] }, { title: 'Verify B', steps: ['S.'], expected: ['E.'] }] });
  assert.deepEqual(parse(judul(v1, null, 1, 'Verify B2')).cases.map(c => c.title), ['Verify A', 'Verify B2'], 'format v1');
  assert.equal(judul(teks, 1, 5, 'X'), null, 'di luar jangkauan');
  assert.equal(judul(teks, 3, 0, 'X'), null, 'tiket tidak ada');
  assert.equal(judul('**Title:** Verify X', null, 0, 'Y'), null, 'markdown');
  assert.equal(judul(v1, 0, 0, 'Y'), null, 'v1 bukan daftar tiket');
  assert.equal(judul(JSON.stringify([{ task_id: 'ABC-1', test_cases: [5] }]), 0, 0, 'Y'), null, 'case bukan objek');
  assert.match(run('cekJudulBaru')(''), /tidak boleh kosong/);
  assert.match(run('cekJudulBaru')('gap: x'), /temuan GAP/);
  assert.equal(run('cekJudulBaru')('Verify X'), '');
}
{
  const d = load();
  const store = d.store;
  const teks = JSON.stringify([tiket('ABC-101', 2), tiket('ABC-102', 1)], null, 2);
  store.set('catet.testcaseBulkDraft.v1', JSON.stringify({ text: teks }));
  const b = { text: teks, parsed: d.run('parseTestCaseBundle')(teks), pilihTiket: [true, true], pilih: [[true, false], [true]], dry: {}, push: {}, urutan: [], jalan: null };
  const ubah = (i, k, v) => d.run('gantiJudulBulkTestCase')(b, i, k, v);
  assert.match(ubah(0, 1, '   '), /tidak boleh kosong/);
  assert.match(ubah(0, 1, 'GAP: x'), /temuan GAP/);
  store.set('catet.testcaseBulkDraft.v1', JSON.stringify({ text: teks + ' ' }));
  assert.match(ubah(0, 1, 'Verify New'), /klik Parse dulu/, 'teks basi tidak ditimpa');
  store.set('catet.testcaseBulkDraft.v1', JSON.stringify({ text: teks }));
  b.jalan = 'push';
  assert.match(ubah(0, 1, 'Verify New'), /klik Parse lagi/);
  b.jalan = null;
  assert.equal(ubah(0, 1, '  Verify   New title  '), '');
  assert.deepEqual(plain(b.parsed.groups[0].cases.map(c => c.title)), ['Verify Example Case 1', 'Verify New title'], 'dirapikan seperti parse');
  assert.equal(JSON.parse(JSON.parse(store.get('catet.testcaseBulkDraft.v1')).text)[0].test_cases[1].title, 'Verify New title', 'draft ikut diganti');
  assert.deepEqual(plain(b.pilih), [[true, false], [true]], 'centang tetap');

  // Panel per task: JSON banyak tiket (kelompok tiket task) & v1; markdown ditolak.
  d.run('var JIRA_RE = /\\b([A-Z][A-Z0-9]{1,9}-\\d+)\\b/g; tasks.push({ id: "t1", text: "ABC-102 Example" });');
  const t = d.run('tasks[0]');
  const panel = (text) => {
    d.run('simpanDraftTestCase')('t1', text);
    return { taskId: 't1', text, parsed: d.run('parseTestCasesUntukTiket')(text, 'ABC-102'), pilih: [true, false] };
  };
  const ubahPanel = (h, k, v) => d.run('gantiJudulPanelTestCase')(t, h, k, v);
  let h = panel(JSON.stringify([tiket('ABC-101', 1), tiket('ABC-102', 2)]));
  assert.equal(ubahPanel(h, 1, 'Verify Panel Renamed'), '');
  let hasil = plain(d.run('testcaseHasil'));
  assert.deepEqual(hasil.parsed.cases.map(c => c.title), ['Verify Example Case 1', 'Verify Panel Renamed']);
  assert.deepEqual(hasil.pilih, [true, false], 'centang tetap');
  assert.equal(JSON.parse(d.run('bacaDraftTestCase')('t1'))[0].test_cases[0].title, 'Verify Example Case 1', 'tiket lain tidak tersentuh');
  h = panel(JSON.stringify({ format: 'catet.testcases.v1', cases: [{ title: 'Verify A', steps: ['S.'], expected: ['E.'] }] }));
  assert.equal(ubahPanel(h, 0, 'Verify A2'), '');
  assert.equal(plain(d.run('testcaseHasil')).parsed.cases[0].title, 'Verify A2');
  h = panel('**Title:** Verify X\n\n**Test Step(s):**\n1. S.\n\n**Expected Result:**\n1. E.');
  assert.match(ubahPanel(h, 0, 'Verify Y'), /tidak bisa diubah/, 'markdown tidak ditulis ulang');
  h = panel(JSON.stringify([tiket('ABC-102', 1)]));
  d.run('simpanDraftTestCase')('t1', h.text + ' ');
  assert.match(ubahPanel(h, 0, 'Verify Z'), /klik Parse dulu/);
}

console.log('PASS testcase bundle: GAP findings, daftar/objek, alias, K3, task_id, ganda, batas 10 tiket/20 case, format lama, panel per task, rencana Push all (isi ber-prefix), prefix judul tiket, peringatan judul lama, prompt AI, judul Jira, draft, chip, ganti tiket, edit title');
