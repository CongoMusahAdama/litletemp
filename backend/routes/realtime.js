const express = require('express');
const User = require('../models/User');
const Message = require('../models/Message');
const { requireAuth, requireCouple } = require('../middleware/auth');
const { tokenRequest } = require('../lib/realtime');
const { deliver, iconFor } = require('../lib/push');
const { deliverDue } = require('../lib/scheduled');

const router = express.Router();
router.use(requireAuth, requireCouple);

// The phone asks for a short-lived token to join its live channels.
router.get('/token', async (req, res, next) => {
  try {
    const request = await tokenRequest(req.user._id, req.couple._id);
    if (!request) return res.status(503).json({ error: 'Live updates are not set up yet' });
    // "Last seen" used to update when the socket connected; it now updates here.
    User.updateOne({ _id: req.user._id }, { $set: { lastSeenAt: new Date() } }).catch(() => undefined);
    res.json({ tokenRequest: request, userId: String(req.user._id), coupleId: String(req.couple._id) });
  } catch (error) {
    next(error);
  }
});

// Backup "live" channel for when Ably isn't set up: each phone checks in every
// few seconds. It marks you as seen (and typing, if you are) and learns whether
// your partner is online, typing, and what their latest message is.
const ONLINE_WINDOW_MS = 45 * 1000;
router.post('/pulse', async (req, res, next) => {
  try {
    const now = new Date();
    const set = { lastSeenAt: now };
    if (typeof req.body?.typing === 'boolean') set.typingUntil = req.body.typing ? new Date(now.getTime() + 6000) : null;
    if (req.body?.away === true) set.lastSeenAt = new Date(now.getTime() - ONLINE_WINDOW_MS - 1000);
    await User.updateOne({ _id: req.user._id }, { $set: set });
    await deliverDue(req.couple._id).catch(() => 0);
    const partnerId = [req.couple.partner1, req.couple.partner2]
      .map((id) => (id ? String(id) : ''))
      .find((id) => id && id !== String(req.user._id));
    const [partner, latest] = await Promise.all([
      partnerId ? User.findById(partnerId).select('lastSeenAt typingUntil') : null,
      Message.findOne({ coupleId: req.couple._id }).sort({ createdAt: -1 }).select('_id updatedAt'),
    ]);
    const seen = partner?.lastSeenAt ? partner.lastSeenAt.getTime() : 0;
    res.json({
      partnerOnline: now.getTime() - seen < ONLINE_WINDOW_MS,
      partnerTyping: Boolean(partner?.typingUntil && partner.typingUntil > now),
      partnerLastSeen: partner?.lastSeenAt || null,
      latestMessageId: latest ? String(latest._id) : '',
      latestUpdatedAt: latest?.updatedAt || null,
    });
  } catch (error) {
    next(error);
  }
});

// Servers the phones use to find each other for a call. STUN works on most Wi-Fi;
// a TURN relay is needed on mobile data and strict routers, so set TURN_URLS,
// TURN_USERNAME and TURN_CREDENTIAL (e.g. from metered.ca or Cloudflare Calls).
router.get('/ice', (_req, res) => {
  const iceServers = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ];
  const turnUrls = String(process.env.TURN_URLS || '').split(',').map((url) => url.trim()).filter(Boolean);
  if (turnUrls.length) {
    iceServers.push({
      urls: turnUrls,
      username: process.env.TURN_USERNAME || '',
      credential: process.env.TURN_CREDENTIAL || '',
    });
  }
  res.set('Cache-Control', 'private, max-age=300');
  res.json({ iceServers, relay: turnUrls.length > 0 });
});

// Ring the partner's phone with a push notification so a call reaches them
// even when the app is in the background.
const lastRing = new Map();
router.post('/ring', async (req, res, next) => {
  try {
    const me = String(req.user._id);
    const now = Date.now();
    if (now - (lastRing.get(me) || 0) < 10000) return res.json({ ok: true });
    lastRing.set(me, now);
    const partnerId = [req.couple.partner1, req.couple.partner2]
      .map((id) => (id ? String(id) : ''))
      .find((id) => id && id !== me);
    if (!partnerId) return res.status(409).json({ error: 'Your partner has not joined yet' });
    const partner = await User.findById(partnerId);
    const name = req.user.name || 'Your person';
    const video = req.body?.callType === 'video';
    deliver(partner, {
      kind: 'call',
      title: `${video ? '📹' : '📞'} ${name} is calling you`,
      body: 'Tap to answer',
      icon: iconFor(req.user),
    }).catch(() => undefined);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
