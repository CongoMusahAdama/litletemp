// Manual check of the Neon adapter (lib/pg/mongoose.js) against the real
// database, using a throwaway table that is removed afterwards.
//   node scripts/check-neon-adapter.js
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });
const assert = require('assert');
const m = require('../lib/pg/mongoose');
const { query, close } = require('../lib/pg/client');

const S = new m.Schema({
  coupleId: { type: m.Schema.Types.ObjectId }, name: { type: String, unique: true }, n: { type: Number, default: 0 },
  on: { type: Boolean, default: false }, at: { type: Date }, tags: [String], team: { id: String, name: String },
  items: [{ text: String, createdAt: { type: Date, default: Date.now } }], sentAt: { type: Date, default: null },
}, { timestamps: true });
S.methods.hello = function hello() { return `hi ${this.name}`; };
const T = m.model('ZzAdapterCheck', S, 'zz_adapter_check');

(async () => {
  await query('DROP TABLE IF EXISTS zz_adapter_check');
  const c = m.newId();
  const a = await T.create({ coupleId: c, name: 'Ama', n: 5, at: new Date('2026-01-01'), tags: ['x', 'y'], team: { id: '86', name: 'Barca' } });
  const b = await T.create({ coupleId: c, name: 'Kofi', n: 9, on: true, at: new Date('2026-06-01') });
  assert(a._id.length === 24 && a.hello() === 'hi Ama' && a.createdAt instanceof Date && a.on === false && Array.isArray(b.items), 'create');
  assert((await T.findById(a._id)).name === 'Ama', 'findById');
  assert((await T.findById('nope')) === null && (await T.findById(null)) === null, 'findById missing');
  assert((await T.find({ coupleId: c }).sort({ n: -1 }))[0].name === 'Kofi', 'sort number');
  assert((await T.find({ coupleId: c }).sort({ createdAt: 1 }).limit(1))[0].name === 'Ama', 'sort date');
  assert((await T.countDocuments({ on: { $ne: true } })) === 1, '$ne');
  assert((await T.find({ n: { $gt: 6 } })).length === 1 && (await T.find({ at: { $lt: new Date('2026-03-01') } })).length === 1, 'compare');
  assert((await T.find({ name: { $in: ['Ama', 'Zed'] } })).length === 1 && (await T.find({ name: { $nin: ['Ama'] } })).length === 1, '$in');
  assert((await T.find({ tags: 'y' })).length === 1, 'array contains');
  assert((await T.findOne({ 'team.id': '86' })).name === 'Ama', 'nested');
  assert((await T.find({ name: /^ama$/i })).length === 1, 'regex');
  assert((await T.find({ $or: [{ name: 'Ama' }, { n: 9 }] })).length === 2, '$or');
  assert((await T.find({ sentAt: null })).length === 2 && (await T.find({ at: { $exists: true } })).length === 2, 'null/exists');
  assert((await T.exists({ name: 'Kofi' }))._id === b._id, 'exists');
  const doc = await T.findById(a._id); doc.n = 6; doc.items.push({ text: 'hey' }); await doc.save();
  const again = await T.findById(a._id);
  assert(again.n === 6 && again.items[0]._id && again.items[0].createdAt instanceof Date, 'save + subdoc');
  const before = await T.findOneAndUpdate({ _id: a._id, sentAt: null }, { $set: { sentAt: new Date() } });
  assert(before && before.sentAt === null, 'findOneAndUpdate returns before');
  assert((await T.findOneAndUpdate({ _id: a._id, sentAt: null }, { $set: { sentAt: new Date() } }, { returnDocument: 'after' })) === null, 'claim once');
  const up = await T.findOneAndUpdate({ coupleId: c, name: 'New' }, { n: 3 }, { upsert: true, new: true, setDefaultsOnInsert: true });
  assert(up && up.name === 'New' && up.n === 3 && up.on === false, 'upsert');
  await T.updateOne({ _id: up._id }, { $inc: { n: 2 }, $unset: { team: 1 } });
  assert((await T.findById(up._id)).n === 5, '$inc');
  await T.updateMany({ coupleId: c }, { $set: { on: true } });
  assert((await T.countDocuments({ on: true })) === 3, 'updateMany');
  let code = 0; try { await T.create({ name: 'Ama' }); } catch (error) { code = error.code; }
  assert(code === 11000, 'unique -> 11000');
  const lean = await T.findOne({ name: 'Kofi' }).select('name').lean();
  assert(lean.name === 'Kofi' && lean.n === undefined && !lean.save, 'select + lean');
  assert((await T.findOneAndDelete({ name: 'New' })).name === 'New', 'findOneAndDelete');
  assert((await T.deleteOne({ name: 'Kofi' })).deletedCount === 1, 'deleteOne');
  assert((await T.deleteMany({ coupleId: c })).deletedCount === 1, 'deleteMany');
  // new Model(data): defaults right away, then save (used by bets).
  const fresh = new T({ coupleId: c, name: 'Fresh' });
  assert(Array.isArray(fresh.items) && fresh.n === 0 && fresh._id.length === 24, 'new Model defaults');
  fresh.items.push({ text: 'pick' });
  await fresh.save();
  assert((await T.findById(fresh._id)).items[0].text === 'pick', 'new Model save');
  await T.deleteOne({ _id: fresh._id });
  await query('DROP TABLE zz_adapter_check');
  console.log('ALL ADAPTER CHECKS PASSED (test table removed)');
})().catch(async (error) => {
  console.error('CHECK FAILED:', error.message);
  await query('DROP TABLE IF EXISTS zz_adapter_check').catch(() => undefined);
  process.exitCode = 1;
}).finally(() => close());
