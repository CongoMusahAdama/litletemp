// Live updates used to run on a Socket.IO server here. They now go through Ably
// (see lib/realtime.js); this file keeps the old import path working.
const { getIo, onlineUserIds } = require('./lib/realtime');

const ONLINE_WINDOW_MS = 45 * 1000;

/**
 * Is this person online? Ably presence when it's set up; otherwise (or as well)
 * a check-in from the app in the last 45 seconds (see POST /api/realtime/pulse).
 */
async function isOnline(userId, coupleId) {
  if (!coupleId) return false;
  if ((await onlineUserIds(coupleId)).includes(String(userId))) return true;
  const User = require('./models/User');
  const user = await User.findById(userId).select('lastSeenAt');
  return Boolean(user?.lastSeenAt && Date.now() - user.lastSeenAt.getTime() < ONLINE_WINDOW_MS);
}

module.exports = { getIo, isOnline };
