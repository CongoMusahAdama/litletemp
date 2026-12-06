// One-off copy of all data from MongoDB (read-only, kept as a backup) into Neon.
//
//   node scripts/migrate-mongo-to-neon.js           copy everything not yet copied
//   node scripts/migrate-mongo-to-neon.js --check   only compare counts
//
// Needs MONGO_URI and DATABASE_URL in backend/.env, and BLOB_READ_WRITE_TOKEN
// (env) to move the old photo files into Vercel Blob instead of the database.
// Safe to run again: records already in Neon are skipped (same ids as MongoDB).
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const realMongoose = require('mongoose');
const shim = require('../lib/pg/mongoose');
const { query, close } = require('../lib/pg/client');

// Register every model so its table and indexes exist.
const MODEL_FILES = ['Bet', 'BucketItem', 'Couple', 'DailyAnswer', 'DayRecap', 'GameCard', 'GameState', 'JournalEntry',
  'Message', 'Mood', 'ScheduledMessage', 'Snap', 'Sticker', 'Story', 'Upload', 'User', 'WishlistItem'];
MODEL_FILES.forEach((name) => require(`../models/${name}`));
require('../lib/push'); // PushKey
require('../lib/lock'); // JobLock
require('../lib/matchReminders'); // MatchReminder

const CHECK_ONLY = process.argv.includes('--check');

function convert(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) return value.toISOString();
  if (value._bsontype === 'ObjectId' || value._bsontype === 'ObjectID') return value.toHexString();
  if (value._bsontype === 'Binary') return { $b64: Buffer.from(value.buffer).toString('base64') };
  if (value._bsontype === 'Decimal128' || value._bsontype === 'Long' || value._bsontype === 'Int32' || value._bsontype === 'Double') return Number(value.toString());
  if (Buffer.isBuffer(value)) return { $b64: value.toString('base64') };
  if (Array.isArray(value)) return value.map(convert);
  if (typeof value === 'object') {
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === '__v') continue;
      out[key] = convert(entry);
    }
    return out;
  }
  return value;
}

async function existingIds(table) {
  const { rows } = await query(`SELECT id FROM "${table}"`);
  return new Set(rows.map((row) => row.id));
}

async function moveUpload(raw) {
  const { put } = require('@vercel/blob');
  const data = Buffer.from(raw.data.buffer || raw.data);
  const blob = await put(`legacy/${raw.filename}`, data, {
    access: 'public',
    contentType: raw.contentType || 'application/octet-stream',
    token: process.env.BLOB_READ_WRITE_TOKEN,
    addRandomSuffix: false,
    allowOverwrite: true,
    cacheControlMaxAge: 60 * 60 * 24 * 365,
  });
  return blob.url;
}

async function main() {
  await realMongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
  const db = realMongoose.connection.db;
  const byTable = new Map(Object.values(shim.models).map((model) => [model.collection.name, model]));
  const collections = (await db.listCollections().toArray()).map((c) => c.name).sort();
  let problems = 0;

  for (const name of collections) {
    const model = byTable.get(name);
    const mongoCount = await db.collection(name).countDocuments();
    if (!model) {
      console.log(`${name.padEnd(18)} skipped (no model; ${mongoCount} docs)`);
      if (mongoCount) problems += 1;
      continue;
    }
    await model.ensure();
    if (!CHECK_ONLY) {
      const have = await existingIds(name);
      let copied = 0;
      const cursor = db.collection(name).find({});
      for await (const raw of cursor) {
        const id = raw._id.toHexString ? raw._id.toHexString() : String(raw._id);
        if (have.has(id)) continue;
        let doc;
        if (name === 'uploads' && raw.data) {
          const url = await moveUpload(raw);
          doc = convert({ ...raw, data: undefined, url });
          delete doc.data;
        } else {
          doc = convert(raw);
        }
        delete doc._id;
        await query(`INSERT INTO "${name}" (id, doc) VALUES ($1, $2::jsonb) ON CONFLICT (id) DO NOTHING`, [id, JSON.stringify(doc)]);
        copied += 1;
      }
      if (copied) console.log(`${name.padEnd(18)} copied ${copied}`);
    }
    const { rows } = await query(`SELECT count(*)::int AS n FROM "${name}"`);
    const ok = rows[0].n >= mongoCount;
    if (!ok) problems += 1;
    console.log(`${name.padEnd(18)} mongo ${String(mongoCount).padStart(5)}  neon ${String(rows[0].n).padStart(5)}  ${ok ? 'OK' : 'MISSING'}`);
  }
  console.log(problems ? `\n${problems} collection(s) need attention` : '\nAll data is in Neon.');
  process.exitCode = problems ? 1 : 0;
}

main()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { await realMongoose.disconnect().catch(() => undefined); await close().catch(() => undefined); });
