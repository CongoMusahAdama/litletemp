const express = require('express');
const { bubbleUnlocked } = require('../lib/rewards');
const bcrypt = require('bcryptjs');
const Message = require('../models/Message');
const JournalEntry = require('../models/JournalEntry');
const BucketItem = require('../models/BucketItem');
const User = require('../models/User');
const { requireAuth, requireCouple } = require('../middleware/auth');
const { presentCouple, daysUntil, presentMessage, bareUpload } = require('../lib/present');
const { getIo } = require('../socket');
const { rateLimit } = require('../lib/limit');

const router = express.Router();

router.use(requireAuth);

router.patch('/', async (req, res, next) => {
  try {
    const { name, username, avatarUrl, notifications, language, theme, pin, bubbleColor } = req.body;
    if (name !== undefined) {
      const clean = String(name).trim().slice(0, 40);
      if (!clean) return res.status(400).json({ error: 'Name cannot be empty' });
      req.user.name = clean;
    }
    if (username !== undefined) {
      const clean = String(username).trim().replace(/^@/, '').toLowerCase().slice(0, 20);
      if (clean && !/^[a-z0-9_]{3,20}$/.test(clean)) {
        return res.status(400).json({ error: 'Usernames need 3 to 20 letters or numbers' });
      }
      if (clean) {
        const taken = await User.findOne({ username: clean, _id: { $ne: req.user._id } });
        if (taken) return res.status(409).json({ error: 'That username is taken. Choose a different one.' });
      }
      req.user.username = clean || undefined;
    }
    if (avatarUrl !== undefined) {
      const next = String(avatarUrl || '');
      req.user.avatarUrl = next ? bareUpload(next) : '';
      if (next && !req.user.avatarUrl) return res.status(400).json({ error: 'That photo could not be saved' });
    }
    if (typeof notifications === 'boolean') req.user.notifications = notifications;
    if (language) req.user.language = String(language).slice(0, 40);
    if (theme === 'light' || theme === 'dark') req.user.theme = theme;
    if (typeof bubbleColor === 'string' && /^#[0-9A-Fa-f]{6}$/.test(bubbleColor)) {
      if (!bubbleUnlocked(bubbleColor, req.couple)) {
        return res.status(403).json({ error: 'Keep your streak going to unlock this colour' });
      }
      req.user.bubbleColor = bubbleColor.toUpperCase();
    }
    if (pin !== undefined) {
      const digits = String(pin);
      if (!/^\d{4,6}$/.test(digits)) {
        return res.status(400).json({ error: 'PIN must be 4 to 6 digits' });
      }
      req.user.pinHash = await bcrypt.hash(digits, 10);
      req.user.pinLength = digits.length;
    }
    await req.user.save();
    const io = getIo();
    if (io && req.user.coupleId) {
      io.to(`couple:${req.user.coupleId}`).emit('partner:updated', { user: req.user.toPublic() });
    }
    res.json({ user: req.user.toPublic() });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'That username is taken' });
    next(error);
  }
});

// App lock: check the PIN (limited tries, so it can't be guessed).
router.post('/pin/verify', rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }), async (req, res, next) => {
  try {
    if (!req.user.pinHash) return res.status(400).json({ error: 'No PIN is set' });
    const ok = await bcrypt.compare(String(req.body.pin || ''), req.user.pinHash);
    if (!ok) return res.status(400).json({ error: 'Incorrect PIN' });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

// Turn the app lock off. Needs your password, so someone holding your
// unlocked phone can't just switch it off.
router.delete('/pin', rateLimit({ windowMs: 15 * 60 * 1000, max: 10 }), async (req, res, next) => {
  try {
    const password = String(req.body?.password || '');
    if (!req.user.passwordHash || !(await bcrypt.compare(password, req.user.passwordHash))) {
      return res.status(400).json({ error: 'Password is incorrect' });
    }
    req.user.pinHash = undefined;
    req.user.pinLength = undefined;
    await req.user.save();
    res.json({ user: req.user.toPublic() });
  } catch (error) {
    next(error);
  }
});

router.get('/stats', requireCouple, async (req, res, next) => {
  try {
    const [memories, bucket] = await Promise.all([
      JournalEntry.countDocuments({ coupleId: req.couple._id }),
      BucketItem.countDocuments({ coupleId: req.couple._id }),
    ]);
    res.json({
      memories,
      bucket,
      daysToGo: daysUntil(req.couple.anniversary),
      streak: req.couple.currentStreak,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/couple', requireCouple, async (req, res, next) => {
  try {
    const partnerId = String(req.couple.partner1) === String(req.user._id)
      ? req.couple.partner2
      : req.couple.partner1;
    const partner = partnerId ? await User.findById(partnerId) : null;
    res.json({
      couple: presentCouple(req.couple, req.user),
      partner: partner ? partner.toPublic() : null,
    });
  } catch (error) {
    next(error);
  }
});

router.patch('/couple', requireCouple, async (req, res, next) => {
  try {
    if (req.body.anniversary) {
      const date = new Date(req.body.anniversary);
      if (Number.isNaN(date.getTime())) return res.status(400).json({ error: 'Invalid anniversary date' });
      req.couple.anniversary = date;
    }
    if (req.body.wallpaperUrl !== undefined) {
      const next = String(req.body.wallpaperUrl || '');
      // A built-in wallpaper ("preset:doodle") or an uploaded photo.
      req.couple.wallpaperUrl = /^preset:[a-z0-9-]{1,24}$/.test(next) ? next : (next ? bareUpload(next) : '');
      if (next && !req.couple.wallpaperUrl) return res.status(400).json({ error: 'That photo could not be saved' });
    }
    await req.couple.save();
    const io = getIo();
    if (io) io.to(`couple:${req.couple._id}`).emit('couple:updated', presentCouple(req.couple, req.user));
    res.json({ couple: presentCouple(req.couple, req.user) });
  } catch (error) {
    next(error);
  }
});

router.post('/logout', requireCouple, async (req, res, next) => {
  try {
    const reason = String(req.body.reason || '').trim().slice(0, 200);
    if (!reason) return res.status(400).json({ error: 'Tell your partner why you are leaving' });

    const message = await Message.create({
      coupleId: req.couple._id,
      senderId: req.user._id,
      text: `👋 I logged out. Reason: ${reason}`,
      type: 'text',
    });
    const io = getIo();
    if (io) {
      io.to(`couple:${req.couple._id}`).emit('message:new', presentMessage(message));
    }
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
