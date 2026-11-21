// The site's texts in a file for a proofreader, and back (see docs/review/README.md):
//
//   npm run export-texts                  docs/review/proofreading.csv: for a proofreader, in Excel
//   npm run import-texts -- <file.csv>    applies its "Rettelse" (correction) column (Danish)
//
// The texts: everything in web/js/i18n.js (including the emails, the mail.* keys), the services'
// names and prices in web/js/booking-rules.js, and the privacy policy and terms, paragraph by
// paragraph (scripts/texts-lib.js has the details and the checks).
//
// The file's "Status" column flags Danish text that is new or changed since the last
// proofreading: the site texts listed in NEW_KEYS below, and legal paragraphs marked
// data-proofread="new" in the HTML. Once the proofreader has been through them, empty NEW_KEYS and
// remove the attributes.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from './texts-lib.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PROOF_OUT = join(root, 'docs', 'review', 'proofreading.csv');
const PROOF_HEAD = ['Hvor', 'Nøgle', 'Status', 'Dansk', 'English', 'Rettelse', 'Kommentar'];
const NEW = 'Ny/ændret 2026-11-06';
// New or changed for sending requests from the site (2026-11-06), and for the address suggestions
// and the floor/door field (2026-11-07), not yet proofread.
const NEW_KEYS = new Set([
  'bk.streetPh', 'bk.apartment', 'bk.apartmentPh', 'bk.suggestions', 'co.readTerms',
  'pt.mailSub', 'bk.sub', 'f.email', 'bk.emailSub', 'bk.hp', 'err.email', 'co.confirmNote', 'co.send', 'co.sendSub', 'co.sending',
  'sent.title', 'sent.msg', 'sent.spam', 'sent.noCopy', 'done.title', 'done.msg', 'done.openMail',
  'mail.email', 'mail.copySubject', 'mail.copyIntro', 'mail.copyNext', 'mail.copyTerms', 'mail.copyHead', 'faq.confirmA', 'faq.dataA',
]);

const readFiles = () => Object.fromEntries(Object.entries(T.FILES).map(([k, f]) => [k, readFileSync(join(root, f), 'utf8')]));
const writeFiles = (before, after) => {
  for (const [k, f] of Object.entries(T.FILES)) if (after[k] !== before[k]) writeFileSync(join(root, f), after[k]);
};
const readCsv = (file) => T.parseCsv(T.decodeCsv(readFileSync(file)));
const isNewLegal = (files, e) => {
  // A legal paragraph is flagged when its Danish block carries data-proofread="new".
  const m = e.key.match(/^(privacy|terms)\.html#(?:(\d+)|d(\d+))/);
  if (!m) return false;
  return /data-proofread="new"/.test(T.legalBlocks(files[m[1]], 'da')[Number(m[2] ?? m[3]) - 1]?.attrs || '');
};
function main(argv) {
  const [cmd, ...args] = argv;
  const file = args.find((a) => !a.startsWith('--'));
  if (cmd === 'export') {
    const files = readFiles();
    const rows = T.collect(files).map((e) => [e.where, e.key, (e.kind === 'site' && NEW_KEYS.has(e.key)) || (e.kind === 'legal' && isNewLegal(files, e)) ? NEW : '', e.da ?? '', e.en ?? '', '', '']);
    mkdirSync(dirname(PROOF_OUT), { recursive: true });
    writeFileSync(PROOF_OUT, T.toCsv([PROOF_HEAD, ...rows]));
    console.log(`${rows.length} texts -> ${PROOF_OUT.slice(root.length + 1)}`);
    return 0;
  }
  if (cmd === 'import' && file) {
    // The proofreader's corrections, Danish only, applied straight to the files (a correction is
    // written against the text in the file, which is the text at export).
    const rows = readCsv(file);
    const col = Object.fromEntries(rows[0].map((h, i) => [h.trim(), i]));
    if (col.Rettelse === undefined || col['Nøgle'] === undefined) throw new Error(`No "Nøgle" and "Rettelse" columns in ${file}`);
    const before = readFiles();
    let files = before;
    const applied = [];
    const refused = [];
    for (const r of rows.slice(1)) {
      const fix = (r[col.Rettelse] || '').trim();
      if (!fix) continue;
      const key = r[col['Nøgle']];
      const entry = T.collect(files).find((e) => e.key === key);
      try {
        if (!entry) throw new T.TextError(`${key}: no such text any more`);
        files = T.setText(files, entry, 'da', fix);
        applied.push(key);
      } catch (e) {
        if (!(e instanceof T.TextError)) throw e;
        refused.push(`${e.message}${r[col.Kommentar] ? ` (comment: ${r[col.Kommentar]})` : ''}\n    correction: ${fix}`);
      }
    }
    writeFiles(before, files);
    console.log(`Applied ${applied.length} correction(s)${applied.length ? `: ${applied.join(', ')}` : ''}`);
    if (refused.length) console.log(`\nNot applied, to do by hand:\n${refused.map((x) => `- ${x}`).join('\n')}`);
    return 0;
  }
  console.log('Usage: node scripts/texts.js export | import <file.csv>');
  return 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
