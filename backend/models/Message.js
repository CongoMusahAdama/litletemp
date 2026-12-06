const mongoose = require('../lib/pg/mongoose');

const messageSchema = new mongoose.Schema({
  coupleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Couple', required: true, index: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, maxlength: 4000 },
  type: { type: String, enum: ['text', 'voice', 'image', 'video', 'sticker', 'system', 'call'], default: 'text' },
  // Call history shown in the chat (type 'call'), like WhatsApp.
  call: {
    kind: { type: String, enum: ['voice', 'video'] },
    outcome: { type: String, enum: ['missed', 'declined', 'ended'] },
    seconds: { type: Number, default: 0 },
  },
  mediaUrl: { type: String },
  replyToId: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
  isDeleted: { type: Boolean, default: false },
  isEdited: { type: Boolean, default: false },
  readByPartner: { type: Boolean, default: false },
  viewOnce: { type: Boolean, default: false },
  viewedByPartner: { type: Boolean, default: false },
  // One emoji per person, like WhatsApp.
  reactions: [{
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    emoji: { type: String, maxlength: 16 },
  }],
}, { timestamps: true });

messageSchema.index({ coupleId: 1, createdAt: 1 });

module.exports = mongoose.model('Message', messageSchema);
