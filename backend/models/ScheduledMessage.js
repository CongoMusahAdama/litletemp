const mongoose = require('../lib/pg/mongoose');

// A text message written now and sent later (birthdays, midnight surprises).
const scheduledSchema = new mongoose.Schema({
  coupleId: { type: mongoose.Schema.Types.ObjectId, ref: 'Couple', required: true, index: true },
  senderId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  text: { type: String, required: true, maxlength: 4000 },
  sendAt: { type: Date, required: true },
  sentAt: { type: Date, default: null },
}, { timestamps: true });

scheduledSchema.index({ sentAt: 1, sendAt: 1 });

module.exports = mongoose.models.ScheduledMessage || mongoose.model('ScheduledMessage', scheduledSchema);
