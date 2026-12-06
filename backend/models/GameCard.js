const mongoose = require('../lib/pg/mongoose');
const { KINDS } = require('../lib/gameDecks');

// A card a couple wrote for one of the games.
const gameCardSchema = new mongoose.Schema({
  coupleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Couple', required: true, index: true },
  authorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: KINDS, required: true },
  prompt: { type: String, required: true, maxlength: 80 },
  a: { type: String, required: true, maxlength: 200 },
  b: { type: String, default: '', maxlength: 80 },
}, { timestamps: true });

module.exports = mongoose.model('GameCard', gameCardSchema);
