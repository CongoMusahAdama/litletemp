const mongoose = require('../lib/pg/mongoose');

const uploadSchema = new mongoose.Schema({
  filename: { type: String, required: true, unique: true, index: true },
  contentType: { type: String, required: true },
  // Small files kept in the database; older photos were moved to Vercel Blob
  // and keep only their address here.
  data: { type: Buffer },
  url: { type: String },
}, { timestamps: true });

module.exports = mongoose.model('Upload', uploadSchema);
