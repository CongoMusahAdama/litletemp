// Sends scheduled messages that are due. Runs whenever either partner's app
// checks in (every ~25s while open) and from the 5-minute cron pinger, so a
// message goes out on time even if nobody has the app open.
const ScheduledMessage = require('../models/ScheduledMessage');
const User = require('../models/User');
const Couple = require('../models/Couple');
const { saveMessage } = require('./messages');
const { log } = require('./log');

async function deliverDue(coupleId) {
  const query = { sentAt: null, sendAt: { $lte: new Date() } };
  if (coupleId) query.coupleId = coupleId;
  const due = await ScheduledMessage.find(query).sort({ sendAt: 1 }).limit(50);
  let sent = 0;
  for (const item of due) {
    // Claim it first so two check-ins at once can't send it twice.
    const claimed = await ScheduledMessage.findOneAndUpdate(
      { _id: item._id, sentAt: null },
      { $set: { sentAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (!claimed) continue;
    try {
      const [user, couple] = await Promise.all([User.findById(item.senderId), Couple.findById(item.coupleId)]);
      if (!user || !couple) continue;
      await saveMessage(user, couple, { type: 'text', text: item.text });
      sent += 1;
    } catch (error) {
      log('error', 'scheduled message failed', { message: error.message });
    }
  }
  return sent;
}

module.exports = { deliverDue };
