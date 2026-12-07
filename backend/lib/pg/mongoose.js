// A small Mongoose-compatible layer on Neon (Postgres + JSONB).
//
// The app's models and routes were written for Mongoose. Instead of rewriting
// every query, models require this module in place of 'mongoose'. It supports
// exactly what the app uses: Schema (defaults, timestamps, methods, unique
// indexes), find / findOne / findById (+ sort, limit, skip, select, lean),
// create, countDocuments, exists, updateOne / updateMany, findOneAndUpdate
// (upsert, returnDocument), findOneAndDelete, deleteOne / deleteMany, and
// doc.save() / doc.deleteOne(). Filters: equality, $ne $in $nin $lt $lte $gt
// $gte $exists $regex $or $and; updates: $set $unset $inc $push.
//
// Storage: one table per collection, (id text primary key, doc jsonb). Ids are
// 24-character hex strings (the same as the old MongoDB ObjectIds), Dates are
// stored as ISO strings and turned back into Date objects when read.
const { randomBytes } = require('crypto');
const { query, connect, isReady } = require('./client');

// ── Types ────────────────────────────────────────────────────────────────
class ObjectId {
  constructor(value) {
    this.value = value ? String(value) : newId();
  }
  toString() { return this.value; }
  toJSON() { return this.value; }
  equals(other) { return String(other) === this.value; }
}
class Mixed {}

let counter = randomBytes(3).readUIntBE(0, 3);
function newId() {
  const time = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
  counter = (counter + 1) % 0xffffff;
  return time + randomBytes(5).toString('hex') + counter.toString(16).padStart(6, '0');
}

const TYPE_NAMES = new Map([
  [String, 'string'], [Number, 'number'], [Date, 'date'], [Boolean, 'boolean'],
  [Buffer, 'buffer'], [ObjectId, 'objectid'], [Mixed, 'mixed'], [Object, 'mixed'],
]);

// ── Schema ───────────────────────────────────────────────────────────────
class Schema {
  constructor(definition = {}, options = {}) {
    this.definition = definition;
    this.options = options;
    this.methods = {};
    this.statics = {};
    this.indexes = [];
    this.tree = analyze(definition);
  }
  index(fields, options = {}) { this.indexes.push({ fields, options }); return this; }
  pre() { return this; }
  post() { return this; }
  virtual() { return { get: () => this, set: () => this }; }
  set() { return this; }
}
Schema.Types = { ObjectId, Mixed, String, Number, Date, Boolean, Buffer };

function isFieldDef(value) {
  return value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Schema)
    && 'type' in value && (typeof value.type === 'function' || Array.isArray(value.type) || value.type instanceof Schema);
}

// Turn a schema definition into { field: { kind, type, default, unique, children, item } }.
function analyze(definition) {
  const tree = {};
  for (const [key, raw] of Object.entries(definition || {})) {
    tree[key] = analyzeField(raw);
  }
  return tree;
}

function analyzeField(raw) {
  if (raw instanceof Schema) return { kind: 'object', children: raw.tree };
  if (Array.isArray(raw)) {
    const inner = raw[0];
    if (inner === undefined) return { kind: 'array', item: { kind: 'scalar', type: 'mixed' }, default: () => [] };
    const item = (inner && typeof inner === 'object' && !isFieldDef(inner) && !(inner instanceof Schema))
      ? { kind: 'object', children: analyze(inner), subdoc: true }
      : (inner instanceof Schema ? { kind: 'object', children: inner.tree, subdoc: true } : analyzeField(inner));
    return { kind: 'array', item, default: () => [] };
  }
  if (typeof raw === 'function') return { kind: 'scalar', type: TYPE_NAMES.get(raw) || 'mixed' };
  if (isFieldDef(raw)) {
    if (Array.isArray(raw.type)) {
      const field = analyzeField(raw.type);
      if ('default' in raw) field.default = raw.default;
      return field;
    }
    if (raw.type instanceof Schema) return { kind: 'object', children: raw.type.tree };
    return {
      kind: 'scalar',
      type: TYPE_NAMES.get(raw.type) || 'mixed',
      default: raw.default,
      unique: Boolean(raw.unique),
      index: Boolean(raw.index),
    };
  }
  if (raw && typeof raw === 'object') return { kind: 'object', children: analyze(raw) };
  return { kind: 'scalar', type: 'mixed' };
}

// Field info for a dotted path ("favoriteTeam.id"), or null.
function fieldAt(tree, path) {
  let node = { kind: 'object', children: tree };
  for (const part of path.split('.')) {
    if (node.kind === 'array') node = node.item;
    if (!node || node.kind !== 'object' || !node.children || !node.children[part]) return null;
    node = node.children[part];
  }
  return node;
}

// ── Values ───────────────────────────────────────────────────────────────
// JS value → JSON-safe value for storage.
function toStored(value, field) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Buffer.isBuffer(value)) return { $b64: value.toString('base64') };
  if (value instanceof ObjectId) return value.value;
  if (field?.kind === 'scalar' && field.type === 'objectid') {
    if (typeof value === 'object' && value._id !== undefined) return String(value._id);
    return String(value);
  }
  if (field?.kind === 'scalar' && field.type === 'date' && (typeof value === 'string' || typeof value === 'number')) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (Array.isArray(value)) {
    const item = field?.kind === 'array' ? field.item : null;
    return value.map((entry) => {
      // New list items get their defaults (e.g. a comment's createdAt), as in Mongoose.
      if (item?.subdoc && entry && typeof entry === 'object' && !Array.isArray(entry) && item.children) applyDefaults(entry, item.children);
      const stored = toStored(entry, item);
      // Array sub-documents get an _id, as in Mongoose (e.g. story comments).
      if (item?.subdoc && stored && typeof stored === 'object' && !stored._id && item.children && !('_id' in item.children && item.children._id === false)) {
        stored._id = newId();
        if (entry && typeof entry === 'object') entry._id = stored._id;
      }
      return stored;
    });
  }
  if (typeof value === 'object') {
    if (typeof value.toObject === 'function' && value.constructor?.isModelDoc) return value.toObject({ stored: true });
    const out = {};
    for (const [key, entry] of Object.entries(value)) {
      const child = field?.kind === 'object' ? field.children?.[key] : null;
      const stored = toStored(entry, child);
      if (stored !== undefined) out[key] = stored;
    }
    return out;
  }
  return value;
}

// Stored JSON → JS value (Dates and Buffers revived from the schema).
function fromStored(value, field) {
  if (value === null || value === undefined) return value;
  if (value && typeof value === 'object' && typeof value.$b64 === 'string') return Buffer.from(value.$b64, 'base64');
  if (!field) return value;
  if (field.kind === 'scalar') {
    if (field.type === 'date' && typeof value === 'string') return new Date(value);
    return value;
  }
  if (field.kind === 'array' && Array.isArray(value)) return value.map((entry) => fromStored(entry, field.item));
  if (field.kind === 'object' && typeof value === 'object' && !Array.isArray(value)) {
    const out = {};
    for (const [key, entry] of Object.entries(value)) out[key] = fromStored(entry, field.children?.[key]);
    return out;
  }
  return value;
}

function applyDefaults(target, tree) {
  for (const [key, field] of Object.entries(tree)) {
    if (target[key] !== undefined) {
      if (field.kind === 'object' && target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {
        applyDefaults(target[key], field.children || {});
      }
      continue;
    }
    if (field.default !== undefined) {
      target[key] = typeof field.default === 'function' ? field.default() : field.default;
    } else if (field.kind === 'array') {
      target[key] = [];
    }
  }
  return target;
}

function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ── SQL building ─────────────────────────────────────────────────────────
function qi(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function pathArray(path) {
  return `{${path.split('.').map((part) => `"${part.replace(/"/g, '\\"')}"`).join(',')}}`;
}

class Sql {
  constructor() { this.params = []; }
  add(value) { this.params.push(value); return `$${this.params.length}`; }
}

function nestFor(path, value) {
  return path.split('.').reverse().reduce((inner, part) => ({ [part]: inner }), value);
}

// Mongo-style filter → SQL WHERE clause.
function buildWhere(filter, model, sql) {
  const parts = [];
  for (const [key, condition] of Object.entries(filter || {})) {
    if (condition === undefined) continue;
    if (key === '$or' || key === '$and') {
      const list = (condition || []).map((item) => `(${buildWhere(item, model, sql)})`);
      if (!list.length) parts.push(key === '$or' ? 'FALSE' : 'TRUE');
      else parts.push(`(${list.join(key === '$or' ? ' OR ' : ' AND ')})`);
      continue;
    }
    if (key.startsWith('$')) throw new Error(`Unsupported query operator ${key}`);
    parts.push(fieldCondition(key, condition, model, sql));
  }
  return parts.length ? parts.join(' AND ') : 'TRUE';
}

function isOperatorObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)
    && !(value instanceof RegExp) && !(value instanceof ObjectId) && Object.keys(value).length > 0
    && Object.keys(value).every((key) => key.startsWith('$'));
}

function textOf(path) {
  return path === '_id' ? 'id' : `(doc #>> '${pathArray(path)}')`;
}

function equals(path, value, model, sql) {
  const field = path === '_id' ? { kind: 'scalar', type: 'objectid' } : fieldAt(model.schema.tree, path);
  if (value === null || value === undefined) {
    if (path === '_id') return 'FALSE';
    return `(doc #> '${pathArray(path)}' IS NULL OR doc #> '${pathArray(path)}' = 'null'::jsonb)`;
  }
  if (path === '_id') return `id = ${sql.add(String(value instanceof ObjectId ? value.value : (value._id ?? value)))}`;
  if (value instanceof RegExp) return regexCondition(path, value.source, value.flags, sql);
  const stored = toStored(value, field && field.kind === 'array' ? field.item : field);
  // Arrays match if they contain the value (Mongo semantics); jsonb containment does that.
  const probe = field?.kind === 'array' && !Array.isArray(value) ? [stored] : stored;
  return `doc @> ${sql.add(JSON.stringify(nestFor(path, probe)))}::jsonb`;
}

function regexCondition(path, source, flags, sql) {
  return `(${textOf(path)} ${String(flags || '').includes('i') ? '~*' : '~'} ${sql.add(source)})`;
}

function compare(path, op, value, model, sql) {
  const symbol = { $lt: '<', $lte: '<=', $gt: '>', $gte: '>=' }[op];
  const field = fieldAt(model.schema.tree, path);
  if (value instanceof Date || field?.type === 'date') {
    const iso = value instanceof Date ? value.toISOString() : new Date(value).toISOString();
    return `(${textOf(path)} ${symbol} ${sql.add(iso)})`;
  }
  if (typeof value === 'number') return `((${textOf(path)})::numeric ${symbol} ${sql.add(value)})`;
  return `(${textOf(path)} ${symbol} ${sql.add(String(value))})`;
}

function fieldCondition(path, condition, model, sql) {
  if (!isOperatorObject(condition)) return equals(path, condition, model, sql);
  const parts = [];
  for (const [op, value] of Object.entries(condition)) {
    if (op === '$options') continue;
    if (op === '$ne') parts.push(`NOT (${equals(path, value, model, sql)})`);
    else if (op === '$eq') parts.push(equals(path, value, model, sql));
    else if (op === '$in' || op === '$nin') {
      const list = (value || []).map((item) => equals(path, item, model, sql));
      const any = list.length ? `(${list.join(' OR ')})` : 'FALSE';
      parts.push(op === '$in' ? any : `NOT ${any}`);
    } else if (['$lt', '$lte', '$gt', '$gte'].includes(op)) parts.push(compare(path, op, value, model, sql));
    else if (op === '$exists') {
      if (path === '_id') parts.push(value ? 'TRUE' : 'FALSE');
      else parts.push(`(doc #> '${pathArray(path)}' IS ${value ? 'NOT ' : ''}NULL)`);
    } else if (op === '$regex') {
      const source = value instanceof RegExp ? value.source : String(value);
      const flags = value instanceof RegExp ? value.flags : (condition.$options || '');
      parts.push(regexCondition(path, source, flags, sql));
    } else {
      throw new Error(`Unsupported query operator ${op}`);
    }
  }
  return parts.length ? parts.join(' AND ') : 'TRUE';
}

function buildOrder(sort, model) {
  if (!sort) return '';
  const entries = typeof sort === 'string'
    ? sort.split(/\s+/).filter(Boolean).map((part) => (part.startsWith('-') ? [part.slice(1), -1] : [part, 1]))
    : Object.entries(sort);
  if (!entries.length) return '';
  const terms = entries.map(([path, direction]) => {
    const dir = Number(direction) < 0 || direction === 'desc' ? 'DESC' : 'ASC';
    const field = fieldAt(model.schema.tree, path);
    const expr = path === '_id' ? 'id' : field?.type === 'number' ? `(${textOf(path)})::numeric` : textOf(path);
    return `${expr} ${dir} NULLS ${dir === 'ASC' ? 'FIRST' : 'LAST'}`;
  });
  return ` ORDER BY ${terms.join(', ')}`;
}

// Mongo-style update → SQL expression over the current doc.
function buildUpdate(update, model, sql, { touch = true } = {}) {
  const ops = Object.keys(update || {}).some((key) => key.startsWith('$')) ? update : { $set: update };
  let expr = 'doc';
  for (const [op, fields] of Object.entries(ops)) {
    for (const [path, value] of Object.entries(fields || {})) {
      if (path === '_id') continue;
      const field = fieldAt(model.schema.tree, path);
      if (op === '$set' || op === '$setOnInsert') {
        if (op === '$setOnInsert') continue;
        const stored = toStored(value, field);
        if (stored === undefined) continue;
        expr = `lt_set_deep(${expr}, '${pathArray(path)}', ${sql.add(JSON.stringify(stored))}::jsonb)`;
      } else if (op === '$unset') {
        expr = `(${expr} #- '${pathArray(path)}')`;
      } else if (op === '$inc') {
        expr = `lt_set_deep(${expr}, '${pathArray(path)}', to_jsonb(COALESCE((${expr} #>> '${pathArray(path)}')::numeric, 0) + ${sql.add(Number(value) || 0)}))`;
      } else if (op === '$push') {
        const stored = toStored(value, field?.kind === 'array' ? field.item : null);
        expr = `lt_set_deep(${expr}, '${pathArray(path)}', COALESCE(${expr} #> '${pathArray(path)}', '[]'::jsonb) || jsonb_build_array(${sql.add(JSON.stringify(stored))}::jsonb))`;
      } else {
        throw new Error(`Unsupported update operator ${op}`);
      }
    }
  }
  if (touch && model.schema.options.timestamps) {
    expr = `lt_set_deep(${expr}, '{updatedAt}', ${sql.add(JSON.stringify(new Date().toISOString()))}::jsonb)`;
  }
  return expr;
}

// Fields a filter pins to one value (used to build the doc when upserting).
function equalityFields(filter) {
  const out = {};
  for (const [key, value] of Object.entries(filter || {})) {
    if (key.startsWith('$') || isOperatorObject(value) || value instanceof RegExp) continue;
    out[key] = value;
  }
  return out;
}

function setPath(target, path, value) {
  const parts = path.split('.');
  let node = target;
  for (const part of parts.slice(0, -1)) {
    if (!node[part] || typeof node[part] !== 'object') node[part] = {};
    node = node[part];
  }
  node[parts[parts.length - 1]] = value;
}

function uniqueError(error) {
  if (error && error.code === '23505') {
    const wrapped = new Error(`Duplicate key: ${error.detail || error.message}`);
    wrapped.code = 11000;
    return wrapped;
  }
  return error;
}

// ── Models ───────────────────────────────────────────────────────────────
const models = {};

function collectionName(name) {
  const lower = name.toLowerCase();
  if (/[^aeiou]y$/.test(lower)) return `${lower.slice(0, -1)}ies`;
  if (/(s|x|ch|sh)$/.test(lower)) return `${lower}es`;
  return `${lower}s`;
}

function model(name, schema, collection) {
  if (models[name]) return models[name];
  const table = collection || collectionName(name);
  let ensured = null;

  async function ensure() {
    if (!ensured) {
      ensured = (async () => {
        await connect();
        await query(`CREATE TABLE IF NOT EXISTS ${qi(table)} (id text PRIMARY KEY, doc jsonb NOT NULL DEFAULT '{}'::jsonb)`);
        await query(`CREATE INDEX IF NOT EXISTS ${qi(`${table}_doc_gin`)} ON ${qi(table)} USING gin (doc jsonb_path_ops)`);
        for (const [key, field] of Object.entries(schema.tree)) {
          if (field.kind !== 'scalar') continue;
          if (field.unique) {
            await query(`CREATE UNIQUE INDEX IF NOT EXISTS ${qi(`${table}_${key}_uniq`)} ON ${qi(table)} ((doc->>'${key}')) WHERE doc ? '${key}' AND doc->'${key}' <> 'null'::jsonb`);
          } else if (field.index || key === 'coupleId' || key === 'createdAt') {
            await query(`CREATE INDEX IF NOT EXISTS ${qi(`${table}_${key}_idx`)} ON ${qi(table)} ((doc->>'${key}'))`);
          }
        }
        for (const { fields, options } of schema.indexes) {
          const keys = Object.keys(fields);
          const name = `${table}_${keys.join('_')}_${options.unique ? 'uniq' : 'idx'}`.slice(0, 60);
          const cols = keys.map((key) => `(doc #>> '${pathArray(key)}')`).join(', ');
          await query(`CREATE ${options.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${qi(name)} ON ${qi(table)} (${cols})`);
        }
      })().catch((error) => {
        ensured = null;
        throw error;
      });
    }
    return ensured;
  }

  // A document: its fields are own properties; methods live on the prototype.
  function Doc(data = {}, isNew = true) {
    Object.defineProperty(this, '$isNew', { value: isNew, writable: true, enumerable: false });
    Object.defineProperty(this, '$snapshot', { value: {}, writable: true, enumerable: false });
    Object.assign(this, data);
    if (!this._id) this._id = newId();
    this._id = String(this._id);
    // A new record gets its defaults straight away (e.g. empty lists), as in Mongoose.
    if (isNew) applyDefaults(this, schema.tree);
  }
  Doc.isModelDoc = true;
  Object.assign(Doc.prototype, schema.methods);

  Object.defineProperty(Doc.prototype, 'id', {
    get() { return this._id; },
    // A model with its own "id" field stores it as a normal property.
    set(value) { Object.defineProperty(this, 'id', { value, writable: true, enumerable: true, configurable: true }); },
  });

  Doc.prototype.toObject = function toObject({ stored = false } = {}) {
    const out = {};
    for (const [key, value] of Object.entries(this)) out[key] = value;
    return stored ? toStored(out, { kind: 'object', children: schema.tree }) : out;
  };
  Doc.prototype.toJSON = function toJSON() { return toStored(this.toObject(), { kind: 'object', children: schema.tree }); };
  Doc.prototype.markModified = function markModified() {};
  Doc.prototype.isModified = function isModified(path) {
    if (!path) return true;
    return !sameJson(this.$snapshot[path], toStored(this[path], schema.tree[path]));
  };
  Doc.prototype.$remember = function remember() {
    const body = this.toObject({ stored: true });
    delete body._id;
    this.$snapshot = body;
  };

  function storedBody(doc) {
    const body = doc.toObject({ stored: true });
    delete body._id;
    return body;
  }

  Doc.prototype.save = async function save() {
    await ensure();
    const now = new Date();
    if (this.$isNew) {
      applyDefaults(this, schema.tree);
      if (schema.options.timestamps) {
        if (!this.createdAt) this.createdAt = now;
        this.updatedAt = now;
      }
      const body = storedBody(this);
      try {
        await query(`INSERT INTO ${qi(table)} (id, doc) VALUES ($1, $2::jsonb)`, [this._id, JSON.stringify(body)]);
      } catch (error) {
        throw uniqueError(error);
      }
      this.$isNew = false;
      this.$remember();
      return this;
    }
    // Only write the fields that changed, so two requests editing different
    // fields of the same record don't overwrite each other.
    const body = storedBody(this);
    const set = {};
    const unset = [];
    for (const [key, value] of Object.entries(body)) {
      if (!sameJson(value, this.$snapshot[key])) set[key] = value;
    }
    for (const key of Object.keys(this.$snapshot)) {
      if (!(key in body)) unset.push(key);
    }
    if (!Object.keys(set).length && !unset.length) return this;
    if (schema.options.timestamps) {
      this.updatedAt = now;
      set.updatedAt = now.toISOString();
    }
    const sql = new Sql();
    let expr = 'doc';
    for (const [key, value] of Object.entries(set)) expr = `lt_set_deep(${expr}, '${pathArray(key)}', ${sql.add(JSON.stringify(value))}::jsonb)`;
    for (const key of unset) expr = `(${expr} #- '${pathArray(key)}')`;
    try {
      await query(`UPDATE ${qi(table)} SET doc = ${expr} WHERE id = ${sql.add(this._id)}`, sql.params);
    } catch (error) {
      throw uniqueError(error);
    }
    this.$remember();
    return this;
  };

  Doc.prototype.deleteOne = async function deleteOne() {
    await ensure();
    await query(`DELETE FROM ${qi(table)} WHERE id = $1`, [this._id]);
    return { deletedCount: 1 };
  };

  function hydrate(row) {
    if (!row) return null;
    const data = fromStored(row.doc, { kind: 'object', children: schema.tree }) || {};
    applyDefaults(data, schema.tree); // as Mongoose does when loading
    const doc = new Doc({ ...data, _id: row.id }, false);
    doc.$remember();
    return doc;
  }

  function project(doc, fields) {
    if (!fields || !doc) return doc;
    const list = typeof fields === 'string'
      ? fields.split(/\s+/).filter(Boolean)
      : Object.entries(fields).map(([key, on]) => (on ? key : `-${key}`));
    const include = list.filter((key) => !key.startsWith('-'));
    const exclude = list.filter((key) => key.startsWith('-')).map((key) => key.slice(1));
    for (const key of Object.keys(doc)) {
      if (key === '_id') continue;
      if ((include.length && !include.includes(key)) || exclude.includes(key)) delete doc[key];
    }
    return doc;
  }

  class Query {
    constructor(filter, { one = false, byId = false } = {}) {
      this.filter = filter || {};
      this.one = one;
      this.byId = byId;
      this.sortSpec = null;
      this.limitN = null;
      this.skipN = null;
      this.fields = null;
      this.isLean = false;
    }
    sort(spec) { this.sortSpec = spec; return this; }
    limit(n) { this.limitN = Number(n); return this; }
    skip(n) { this.skipN = Number(n); return this; }
    select(fields) { this.fields = fields; return this; }
    lean() { this.isLean = true; return this; }
    populate() { return this; }
    exec() { return this.run(); }
    then(resolve, reject) { return this.run().then(resolve, reject); }
    catch(reject) { return this.run().catch(reject); }
    finally(fn) { return this.run().finally(fn); }
    async run() {
      if (this.byId && (this.filter._id === null || this.filter._id === undefined || this.filter._id === '')) return null;
      await ensure();
      const sql = new Sql();
      const where = buildWhere(this.filter, Model, sql);
      let text = `SELECT id, doc FROM ${qi(table)} WHERE ${where}${buildOrder(this.sortSpec, Model)}`;
      const limit = this.one ? 1 : this.limitN;
      if (limit) text += ` LIMIT ${Math.max(0, Math.floor(limit))}`;
      if (this.skipN) text += ` OFFSET ${Math.max(0, Math.floor(this.skipN))}`;
      const { rows } = await query(text, sql.params);
      const docs = rows.map((row) => {
        const doc = project(hydrate(row), this.fields);
        return this.isLean ? doc.toObject() : doc;
      });
      return this.one ? (docs[0] || null) : docs;
    }
  }

  async function insertNew(data) {
    const doc = new Doc(data, true);
    await doc.save();
    return doc;
  }

  async function updateMatching(filter, update, options = {}, many = false) {
    await ensure();
    const sql = new Sql();
    const expr = buildUpdate(update, Model, sql);
    const where = buildWhere(filter, Model, sql);
    const target = many
      ? `SELECT id FROM ${qi(table)} WHERE ${where}`
      : `SELECT id FROM ${qi(table)} WHERE ${where} LIMIT 1 FOR UPDATE`;
    let result;
    try {
      result = await query(`UPDATE ${qi(table)} SET doc = ${expr} WHERE id IN (${target})`, sql.params);
    } catch (error) {
      throw uniqueError(error);
    }
    if (!result.rowCount && options.upsert) {
      await insertNew(upsertBody(filter, update));
      return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1, acknowledged: true };
    }
    return { matchedCount: result.rowCount, modifiedCount: result.rowCount, acknowledged: true };
  }

  function upsertBody(filter, update) {
    const body = {};
    for (const [key, value] of Object.entries(equalityFields(filter))) setPath(body, key, value);
    const ops = Object.keys(update || {}).some((key) => key.startsWith('$')) ? update : { $set: update };
    for (const [path, value] of Object.entries(ops.$set || {})) setPath(body, path, value);
    for (const [path, value] of Object.entries(ops.$setOnInsert || {})) setPath(body, path, value);
    for (const [path, value] of Object.entries(ops.$inc || {})) setPath(body, path, Number(value) || 0);
    for (const [path, value] of Object.entries(ops.$push || {})) setPath(body, path, [value]);
    return body;
  }

  // "new Model(data)" builds an unsaved record, as in Mongoose; the queries
  // below are static methods on the same constructor.
  const Model = Object.assign(Doc, {
    modelName: name,
    collection: { name: table },
    schema,
    Doc,
    ensure,
    find: (filter) => new Query(filter),
    findOne: (filter) => new Query(filter, { one: true }),
    findById: (id) => new Query({ _id: id }, { one: true, byId: true }),
    async create(data) {
      if (Array.isArray(data)) return Promise.all(data.map((item) => insertNew(item)));
      return insertNew(data);
    },
    async insertMany(list) { return Promise.all((list || []).map((item) => insertNew(item))); },
    async countDocuments(filter = {}) {
      await ensure();
      const sql = new Sql();
      const { rows } = await query(`SELECT count(*)::int AS n FROM ${qi(table)} WHERE ${buildWhere(filter, Model, sql)}`, sql.params);
      return rows[0].n;
    },
    async estimatedDocumentCount() { return Model.countDocuments({}); },
    async exists(filter = {}) {
      await ensure();
      const sql = new Sql();
      const { rows } = await query(`SELECT id FROM ${qi(table)} WHERE ${buildWhere(filter, Model, sql)} LIMIT 1`, sql.params);
      return rows[0] ? { _id: rows[0].id } : null;
    },
    updateOne: (filter, update, options) => updateMatching(filter, update, options, false),
    updateMany: (filter, update, options) => updateMatching(filter, update, options, true),
    async findOneAndUpdate(filter, update, options = {}) {
      await ensure();
      const wantAfter = options.returnDocument === 'after' || options.new === true;
      const sql = new Sql();
      const expr = buildUpdate(update, Model, sql);
      const where = buildWhere(filter, Model, sql);
      const order = buildOrder(options.sort, Model);
      let rows;
      try {
        ({ rows } = await query(
          `UPDATE ${qi(table)} AS t SET doc = ${expr.replace(/\bdoc\b/g, 't.doc')}
           FROM (SELECT id, doc AS old FROM ${qi(table)} WHERE ${where}${order} LIMIT 1 FOR UPDATE) AS target
           WHERE t.id = target.id
           RETURNING t.id, t.doc, target.old`,
          sql.params,
        ));
      } catch (error) {
        throw uniqueError(error);
      }
      if (rows[0]) return hydrate({ id: rows[0].id, doc: wantAfter ? rows[0].doc : rows[0].old });
      if (!options.upsert) return null;
      const created = await insertNew(upsertBody(filter, update));
      return wantAfter ? created : null;
    },
    async findByIdAndUpdate(id, update, options) { return Model.findOneAndUpdate({ _id: id }, update, options); },
    async findOneAndDelete(filter) {
      await ensure();
      const sql = new Sql();
      const { rows } = await query(
        `DELETE FROM ${qi(table)} WHERE id IN (SELECT id FROM ${qi(table)} WHERE ${buildWhere(filter, Model, sql)} LIMIT 1) RETURNING id, doc`,
        sql.params,
      );
      return hydrate(rows[0]);
    },
    async findByIdAndDelete(id) { return Model.findOneAndDelete({ _id: id }); },
    async deleteOne(filter = {}) {
      await ensure();
      const sql = new Sql();
      const result = await query(`DELETE FROM ${qi(table)} WHERE id IN (SELECT id FROM ${qi(table)} WHERE ${buildWhere(filter, Model, sql)} LIMIT 1)`, sql.params);
      return { deletedCount: result.rowCount, acknowledged: true };
    },
    async deleteMany(filter = {}) {
      await ensure();
      const sql = new Sql();
      const result = await query(`DELETE FROM ${qi(table)} WHERE ${buildWhere(filter, Model, sql)}`, sql.params);
      return { deletedCount: result.rowCount, acknowledged: true };
    },
  });
  Object.assign(Model, schema.statics);
  models[name] = Model;
  return Model;
}

const connection = {
  get readyState() { return isReady() ? 1 : 0; },
};

module.exports = {
  Schema,
  Types: { ObjectId, Mixed },
  model,
  models,
  connection,
  connect,
  newId,
  isValidObjectId: (value) => /^[0-9a-f]{24}$/i.test(String(value)),
};
