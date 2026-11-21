// Tests for scripts/texts-lib.js (reading and writing every text, and the checks), the proofreading
// export and import (scripts/texts.js), and how the page shows deleted texts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';
import * as T from '../scripts/texts-lib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = Object.fromEntries(Object.entries(T.FILES).map(([k, f]) => [k, readFileSync(join(root, f), 'utf8')]));

// The legal-page tests need particular paragraphs (a link, bold text), which may be edited or deleted
// in the live pages; they run on a pinned copy in test/fixtures instead.
const LEGAL_FILES = { ...FILES, privacy: readFileSync(join(root, 'test/fixtures/privacy.html'), 'utf8'), terms: readFileSync(join(root, 'test/fixtures/terms.html'), 'utf8') };
const get = (files, key) => T.collect(files).find((e) => e.key === key);
const set = (files, key, lang, value) => T.setText(files, get(files, key), lang, value);
// i18n.js with a text deleted (null) in one language, as it is written by hand.
const nulled = (i18n, lang, key) => {
  const from = i18n.indexOf(`    ${lang}: {`);
  const at = i18n.indexOf(`'${key}':`, from);
  assert.ok(from >= 0 && at >= 0, key);
  return i18n.slice(0, at) + i18n.slice(at).replace(/('[\w.-]+':\s*)(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")/, '$1null');
};

test('the texts cover the site, the services and both legal pages, in both languages', () => {
  const all = T.collect(FILES);
  const keys = new Set(all.map((e) => e.key));
  assert.equal(keys.size, all.length, 'every key is unique');
  for (const k of ['hero.title', 'mail.subject', 'service.puncture.name', 'service.puncture.price', 'service.other.price', 'privacy.html#1', 'terms.html#1']) assert.ok(keys.has(k), k);
  assert.ok(![...keys].some((k) => k.startsWith('demo.')), 'not the demo bar');
  assert.deepEqual([get(FILES, 'service.puncture.name').da, get(FILES, 'service.puncture.name').en].map(Boolean), [true, true]);
  assert.equal(get(FILES, 'service.puncture.price').en, null, 'a price has one value, in the Danish column');
  assert.equal(get(FILES, 'service.other.price').da, T.BY_AGREEMENT);
  // The English terms have one paragraph more (it is a translation); the rest still pair up.
  const terms = all.filter((e) => e.kind === 'legal' && e.key.startsWith('terms'));
  assert.equal(terms.filter((e) => e.da == null).length, 1, 'one English-only paragraph');
  assert.ok(terms.filter((e) => e.da && e.en).length >= 40);
  const privacy = all.filter((e) => e.kind === 'legal' && e.key.startsWith('privacy'));
  assert.ok(privacy.every((e) => e.da && e.en), 'the privacy policy pairs up entirely');
});

test('site texts: written per language; the braces must stay', () => {
  let files = set(FILES, 'hero.title', 'da', 'Punktering? Vi kommer hjem til dig.');
  files = set(files, 'hero.title', 'en', "Flat tyre? We'll come to you.");
  const dict = T.readI18n(files.i18n);
  assert.equal(dict.da['hero.title'], 'Punktering? Vi kommer hjem til dig.');
  assert.equal(dict.en['hero.title'], "Flat tyre? We'll come to you.", 'quotes are escaped in the JS');
  assert.equal(dict.en['about.quote'], T.readI18n(FILES.i18n).en['about.quote'], 'a double-quoted text is left alone');
  // A double-quoted text can be edited too.
  assert.equal(T.readI18n(set(FILES, 'about.quote', 'en', 'You need a neighbour who knows bikes.').i18n).en['about.quote'], 'You need a neighbour who knows bikes.');
  assert.throws(() => set(FILES, 'mail.subject', 'da', 'Booking: {services} den {date}'), /curly braces/);
  assert.throws(() => set(FILES, 'hero.title', 'en', '  '), /needs words/);
  // Code cannot be smuggled in: the text is a JS string, nothing more.
  const evil = "x'; alert(1); '";
  assert.equal(T.readI18n(set(FILES, 'hero.title', 'da', evil).i18n).da['hero.title'], evil);
});

test('services: names in both languages, prices as whole kroner', () => {
  let files = set(FILES, 'service.chain.price', 'da', '159');
  files = set(files, 'service.chain.name', 'da', 'Kædepleje');
  files = set(files, 'service.chain.name', 'en', 'Chain Care');
  const s = T.readServices(files.rules).find((x) => x.id === 'chain');
  assert.deepEqual([s.da, s.name, s.price], ['Kædepleje', 'Chain Care', 159]);
  for (const bad of ['1.000', '149 kr.', '-5', '12,5', 'gratis', '5001', T.BY_AGREEMENT, '']) {
    assert.throws(() => set(FILES, 'service.chain.price', 'da', bad), /service\.chain\.price/, bad);
  }
  assert.equal(T.readServices(set(FILES, 'service.chain.price', 'da', '0').rules).find((x) => x.id === 'chain').price, 0);
  assert.throws(() => set(FILES, 'service.other.price', 'da', '300'), /always priced by agreement/);
  assert.deepEqual(set(FILES, 'service.other.price', 'da', ''), FILES, 'empty is "aftale" too');
  assert.throws(() => set(FILES, 'service.chain.price', 'en', '159'), /Dansk column/);
  assert.throws(() => set(FILES, 'service.chain.name', 'en', ''), /needs a name/);
});

test('legal paragraphs: plain text replaced and escaped; links and bold stay as they are', () => {
  const FILES = LEGAL_FILES;
  const plain = T.collect(FILES).find((e) => e.kind === 'legal' && e.key.startsWith('privacy') && e.da.startsWith('Siden gemmer kun'));
  const r = set(FILES, plain.key, 'da', 'Siden gemmer kun dit sprogvalg <script>alert(1)</script> & intet andet.');
  assert.ok(r.privacy.includes('<p>Siden gemmer kun dit sprogvalg &lt;script&gt;alert(1)&lt;/script&gt; &amp; intet andet.</p>'), 'HTML in a correction is escaped');
  assert.equal(get(r, plain.key).da, 'Siden gemmer kun dit sprogvalg <script>alert(1)</script> & intet andet.');

  const linked = T.collect(FILES).find((e) => e.kind === 'legal' && e.da?.startsWith('Du kan klage til Datatilsynet'));
  const ok = set(FILES, linked.key, 'da', linked.da.replace('Du kan klage', 'Du kan altid klage').replace('utilfreds', 'ikke tilfreds'));
  assert.ok(ok.privacy.includes('<p>Du kan altid klage til Datatilsynet, <a href="https://www.datatilsynet.dk">datatilsynet.dk</a>, hvis du er ikke tilfreds med'));
  // Changing the link's own words is allowed (they are text inside the tag); crossing it is not.
  assert.throws(() => set(FILES, linked.key, 'da', 'Du kan klage til tilsynet.'), /link, bold text or line break/);

  const bold = T.collect(FILES).find((e) => e.kind === 'legal' && e.da?.startsWith('Google (Gmail) opbevarer'));
  assert.ok(set(FILES, bold.key, 'da', 'Google (Gmail) opbevarer alle vores mails.').privacy.includes('<li><strong>Google (Gmail)</strong> opbevarer alle vores mails.</li>'));
  // The English article is edited separately.
  const en = set(FILES, bold.key, 'en', bold.en.replace('stores', 'keeps'));
  assert.equal(get(en, bold.key).da, bold.da);
  assert.equal(get(en, bold.key).en, bold.en.replace('stores', 'keeps'));
  assert.throws(() => set(FILES, bold.key, 'da', ''), /empty/);
});

test('a block edit inside the HTML, piece by piece', () => {
  const inner = 'Dataansvarlig er:<br>\n    The Neighbor v/ Volodymyr Taran<br>\n    E-mail: <a href="mailto:a@b.dk">a@b.dk</a> · Telefon: 12';
  assert.equal(T.editBlock(inner, 'Dataansvarlig er: The Neighbor v/ Volodymyr Taran E-mail: a@b.dk · Telefon: 12'), inner, 'unchanged');
  const out = T.editBlock(inner, 'Den dataansvarlige er: The Neighbor v/ Volodymyr Taran E-mail: a@b.dk · Telefon: 34');
  assert.equal(out, 'Den dataansvarlige er:<br>\n    The Neighbor v/ Volodymyr Taran<br>\n    E-mail: <a href="mailto:a@b.dk">a@b.dk</a> · Telefon: 34');
  assert.throws(() => T.editBlock(inner, 'Dataansvarlig er: The Neighbor'), /link, bold text or line break/);
});

test('CSV: comma or semicolon, UTF-8 with or without a BOM, or Windows-1252', () => {
  const g = T.parseCsv(T.decodeCsv(Buffer.from('Hvor,Nøgle,Dansk\r\nHjemmeside,a.b,"Æble, ""pære""\nog ål"\r\n', 'utf8')));
  assert.deepEqual(g, [['Hvor', 'Nøgle', 'Dansk'], ['Hjemmeside', 'a.b', 'Æble, "pære"\nog ål']]);
  const x = T.parseCsv(T.decodeCsv(Buffer.from(T.toCsv([['Hvor', 'Nøgle'], ['a;b', 'ø']]), 'utf8')));
  assert.deepEqual(x, [['Hvor', 'Nøgle'], ['a;b', 'ø']]);
  const w = T.parseCsv(T.decodeCsv(Buffer.from([0x48, 0x76, 0x6f, 0x72, 0x3b, 0xf8, 0x0d, 0x0a])));
  assert.deepEqual(w, [['Hvor', 'ø']]);
});

test('export-texts and import-texts: the file for the proofreader, and its corrections applied (in a copy)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'texts-'));
  try {
    for (const f of ['scripts/texts.js', 'scripts/texts-lib.js', ...Object.values(T.FILES)]) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(join(root, f), join(dir, f)); }
    const run = (...a) => execFileSync(process.execPath, ['scripts/texts.js', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    assert.match(run('export'), /\d+ texts -> docs\/review\/proofreading\.csv/);
    const file = join(dir, 'docs/review/proofreading.csv');
    const rows = T.parseCsv(T.decodeCsv(readFileSync(file)));
    assert.deepEqual(rows[0], ['Hvor', 'Nøgle', 'Status', 'Dansk', 'English', 'Rettelse', 'Kommentar']);
    assert.deepEqual(rows.slice(1).map((r) => r[1]), T.collect(FILES).map((e) => e.key));
    const fix = (key, text) => { rows.find((r) => r[1] === key)[5] = text; };
    fix('hero.lead', 'En rettet tekst.');
    fix('service.brakes.price', '139');
    fix('mail.subject', 'Ingen klammer');
    writeFileSync(file, T.toCsv(rows));
    const out = run('import', file);
    assert.match(out, /Applied 2 correction\(s\): hero\.lead, service\.brakes\.price/);
    assert.match(out, /Not applied, to do by hand:\n- mail\.subject \(da\): keep the words in curly braces/);
    assert.equal(T.readI18n(readFileSync(join(dir, 'web/js/i18n.js'), 'utf8')).da['hero.lead'], 'En rettet tekst.');
    assert.match(readFileSync(join(dir, 'web/js/booking-rules.js'), 'utf8'), /id: 'brakes'.*price: 139/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---- Deleted texts: null in i18n.js, <p hidden data-deleted></p> on the legal pages ----
test('deleted texts are read as SLET, keep their place, and cannot be changed from here', () => {
  const files = { ...LEGAL_FILES, i18n: nulled(FILES.i18n, 'da', 'hero.lead') };
  assert.equal(T.readI18n(files.i18n).da['hero.lead'], null);
  assert.equal(get(files, 'hero.lead').da, T.DELETED);
  assert.equal(get(files, 'hero.lead').en, get(FILES, 'hero.lead').en, 'English untouched');
  assert.throws(() => set(files, 'hero.lead', 'da', 'Igen.'), /is deleted on the site; bring it back by hand/);
  for (const word of ['SLET', 'slet', '  Slet ']) assert.throws(() => set(FILES, 'hero.lead', 'da', word), /cannot be deleted from here/, word);

  // A deleted legal paragraph stays in the HTML, empty and hidden, so every key is where it was.
  const p = T.collect(LEGAL_FILES).find((e) => e.kind === 'legal' && e.key.startsWith('privacy') && (e.da ?? '').startsWith('Kan siden ikke sende forespørgslen'));
  const html = LEGAL_FILES.privacy.replace(/<p( data-proofread="new")?>Kan siden ikke sende forespørgslen[\s\S]*?<\/p>/, '<p$1 hidden data-deleted></p>');
  assert.notEqual(html, LEGAL_FILES.privacy);
  const gone = { ...LEGAL_FILES, privacy: html };
  assert.deepEqual(T.collect(gone).map((e) => e.key), T.collect(LEGAL_FILES).map((e) => e.key));
  assert.equal(get(gone, p.key).da, T.DELETED);
  assert.equal(get(gone, p.key).en, p.en);
  assert.throws(() => set(gone, p.key, 'da', 'Igen.'), /is deleted on the site/);
  assert.throws(() => set(LEGAL_FILES, p.key, 'da', 'slet'), /cannot be deleted from here/);
  // The live pages: whatever is deleted there reads the same way.
  for (const e of T.collect(FILES)) for (const lang of T.LANGS) if (e[lang] === T.DELETED) assert.throws(() => T.setText(FILES, e, lang, 'x'), /is deleted on the site/, e.key);
  assert.match(readFileSync(join(root, 'web/js/privacy.js'), 'utf8'), /!el\.hasAttribute\('data-deleted'\)/, 'privacy.js never shows a deleted data-if paragraph');
});

test('the page hides deleted texts and leaves no gaps: i18n.js apply() and the CSS', () => {
  // The page's I18N.t in one language, from i18n.js as written.
  const pageT = (i18n, lang) => {
    const sb = { window: {}, localStorage: { getItem: () => lang, setItem() {} } };
    vm.runInNewContext(i18n, sb);
    return sb.window.I18N.t;
  };
  // A small stand-in for the DOM: enough for apply() (querySelectorAll, dataset, hidden, parentElement).
  const el = (attrs = {}, children = []) => {
    const e = { attrs, children, hidden: false, textContent: '', parentElement: null, dataset: {} };
    for (const [k, v] of Object.entries(attrs)) e.dataset[k.replace(/^data-/, '').replace(/-(\w)/g, (m, c) => c.toUpperCase())] = v;
    for (const c of children) c.parentElement = e;
    const all = () => children.flatMap((c) => [c, ...c.querySelectorAll('*')]);
    e.querySelectorAll = (sel) => (sel === '*' ? all() : all().filter((x) => `[${Object.keys(x.attrs).join('][')}]`.includes(sel)));
    return e;
  };
  const i18n = ['hero.title', 'hero.lead', 'faq.parts', 'how.2', 'pt.come'].reduce((s, k) => nulled(s, 'da', k), FILES.i18n);
  assert.equal(pageT(i18n, 'da')('hero.lead'), '', 'the Danish page shows nothing (no English fallback)');
  assert.equal(pageT(i18n, 'en')('hero.lead'), T.readI18n(FILES.i18n).en['hero.lead']);
  const h1 = el({ 'data-i18n': 'hero.title' });
  const lead = el({ 'data-i18n': 'hero.lead' });
  const heroText = el({ 'data-i18n-group': 'all' }, [h1, lead]);
  const card = el({ 'data-i18n-group': 'any' }, [el({ 'data-i18n': 'faq.parts' }), el({ 'data-i18n': 'faq.partsA' })]);
  const card2 = el({ 'data-i18n-group': 'any' }, [el({ 'data-i18n': 'faq.pay' }), el({ 'data-i18n': 'faq.payA' })]);
  const point = el({ 'data-i18n-group': 'all' }, [el({ 'data-i18n': 'pt.come' }), el({ 'data-i18n': 'pt.comeSub' })]);
  const how2 = el({ 'data-i18n': 'how.2' });
  const startsHidden = el({ 'data-i18n': 'bk.selectServices' });
  startsHidden.hidden = true;
  const doc = el({}, [heroText, card, card2, point, how2, startsHidden]);
  doc.documentElement = {};
  const sb = { window: {}, localStorage: { getItem: () => 'da', setItem() {} }, document: doc };
  vm.runInNewContext(i18n, sb);
  assert.deepEqual([h1.hidden, lead.hidden, heroText.hidden], [true, true, true], 'the hero text block goes when both its texts do');
  assert.deepEqual([card.hidden, card2.hidden], [true, false], 'a question without its answer goes');
  assert.deepEqual([point.hidden, point.children[1].hidden], [false, false], 'a point keeps its other text');
  assert.equal(how2.hidden, true);
  assert.equal(startsHidden.hidden, true, 'never unhides what starts hidden');
  const css = readFileSync(join(root, 'web/css/style.css'), 'utf8');
  for (const rule of ['[hidden] { display: none !important; }', '[data-deleted] { display: none !important; }', '.flow:not(:has(> li:not([hidden])))', '.legal ul:not(:has(> li:not([hidden])))', '.hero:has(> [hidden])']) assert.ok(css.includes(rule), rule);
});
