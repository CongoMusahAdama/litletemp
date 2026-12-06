const webpush = require('web-push');
const mongoose = require('./pg/mongoose');
const { background } = require('./background');

const keySchema = new mongoose.Schema({
  publicKey: { type: String, required: true },
  privateKey: { type: String, required: true },
});

const PushKey = mongoose.models.PushKey || mongoose.model('PushKey', keySchema);

async function vapidPublicKey() {
  let key = await PushKey.findOne();
  if (!key) {
    const generated = webpush.generateVAPIDKeys();
    key = await PushKey.create(generated);
  }
  webpush.setVapidDetails('mailto:hello@littletemptation.app', key.publicKey, key.privateKey);
  return key.publicKey;
}

// The sender's profile picture for the notification. Uploads only load with a
// signed link, so sign it; a plain /uploads path would be refused.
function iconFor(person) {
  if (!person?.avatarUrl) return '';
  const path = String(person.avatarUrl);
  if (path.startsWith('http')) return path;
  const base = publicBase();
  if (!base) return '';
  const { publicMedia } = require('./present');
  return `${base}${publicMedia(path)}`;
}

// The app's own address: PUBLIC_URL if set, else the Vercel production domain.
function publicBase() {
  const explicit = process.env.PUBLIC_URL || process.env.PUBLIC_API_URL;
  if (explicit) return explicit.replace(/\/$/, '');
  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return vercel ? `https://${vercel}` : '';
}

// Notifications keep sending after the response is out (see lib/background.js).
function deliver(user, payload) {
  return background(sendTo(user, payload));
}

async function sendTo(user, payload) {
  if (!user || user.notifications === false || !user.pushSubscriptions?.length) return;
  await vapidPublicKey();
  const body = JSON.stringify(payload);
  const remaining = [];
  for (const sub of user.pushSubscriptions) {
    try {
      await webpush.sendNotification({
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      }, body);
      remaining.push(sub);
    } catch (error) {
      if (error.statusCode !== 404 && error.statusCode !== 410) remaining.push(sub);
    }
  }
  if (remaining.length !== user.pushSubscriptions.length) {
    user.pushSubscriptions = remaining;
    await user.save();
  }
}
async function notifyPartner(sender, couple, message) {
  const User = require('../models/User');
  const Message = require('../models/Message');
  const partnerId = [couple.partner1, couple.partner2]
    .map((id) => (id ? String(id) : ''))
    .find((id) => id && id !== String(sender._id));
  if (!partnerId) return;
  const partner = await User.findById(partnerId);
  if (!partner || partner.notifications === false || !partner.pushSubscriptions?.length) return;
  await vapidPublicKey();
  const unread = await Message.countDocuments({
    coupleId: couple._id,
    senderId: sender._id,
    readByPartner: false,
    isDeleted: false,
  });
  const preview = message.type === 'text'
    ? (message.text || 'New message')
    : message.type === 'image'
      ? 'Sent a photo'
      : message.type === 'video'
        ? 'Sent a video'
        : message.type === 'sticker'
          ? `Sent a sticker${message.text ? ` ${message.text}` : ''}`
          : 'Sent a voice note';
  const payload = {
    unread,
    title: sender.username || sender.name || 'Little Temptation',
    body: String(preview).slice(0, 140),
    icon: iconFor(sender),
  };
  await deliver(partner, payload);
}

module.exports = { vapidPublicKey, notifyPartner, deliver, iconFor };
