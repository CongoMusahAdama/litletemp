const express = require('express');
const User = require('../models/User');
const { requireAuth, requireCouple } = require('../middleware/auth');
const { tokenRequest } = require('../lib/realtime');
const { deliver, iconFor } = require('../lib/push');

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
