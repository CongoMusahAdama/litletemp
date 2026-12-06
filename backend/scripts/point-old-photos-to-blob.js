// Old photos (/uploads/<file>) now live in Vercel Blob. Point every record in
// Neon straight at the Blob address, so phones skip the slow redirect through
// the server. MongoDB (the backup) is not touched.
//   node scripts/point-old-photos-to-blob.js           dry run (counts only)
//   node scripts/point-old-photos-to-blob.js --apply   update Neon
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const { query, close } = require('../lib/pg/client');

const APPLY = process.argv.includes('--apply');

function filenameOf(value) {
  const at = value.indexOf('/uploads/');
  if (at < 0) return '';
  const name = decodeURIComponent(value.slice(at + 9).split('?')[0].split('#')[0]);
  return /^[a-zA-Z0-9._-]+$/.test(name) ? name : '';
}

async function main() {
  const { rows: uploads } = await query("SELECT doc->>'filename' AS f, doc->>'url' AS u FROM uploads WHERE doc ? 'url'");
  const blobFor = new Map(uploads.map((row) => [row.f, row.u]));
  console.log(`old photos with a Blob address: ${blobFor.size}`);

  const { rows: tables } = await query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name <> 'uploads' ORDER BY 1");
  let total = 0;
  for (const { table_name: table } of tables) {
    const { rows } = await query(`SELECT id, doc FROM "${table}" WHERE doc::text LIKE '%/uploads/%'`);
    let changedRows = 0;
    let changedValues = 0;
    for (const row of rows) {
      let changed = false;
      const walk = (value) => {
        if (typeof value === 'string') {
          const name = filenameOf(value);
          if (name && blobFor.has(name)) { changed = true; changedValues += 1; return blobFor.get(name); }
          return value;
        }
        if (Array.isArray(value)) return value.map(walk);
        if (value && typeof value === 'object') {
          const out = {};
          for (const [key, entry] of Object.entries(value)) out[key] = walk(entry);
          return out;
        }
        return value;
      };
      const next = walk(row.doc);
      if (!changed) continue;
      changedRows += 1;
      if (APPLY) await query(`UPDATE "${table}" SET doc = $1::jsonb WHERE id = $2`, [JSON.stringify(next), row.id]);
    }
    if (changedRows) console.log(`${table.padEnd(18)} ${changedRows} records, ${changedValues} photo links${APPLY ? ' updated' : ''}`);
    total += changedValues;
  }
  console.log(APPLY ? `Done: ${total} links now point straight at Blob.` : `Dry run: ${total} links would change. Run with --apply.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => close());
