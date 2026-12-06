// Push reminders for your favourite team: one a day before kickoff and one
// 15 minutes before. Run often (every 5 minutes) via /api/cron/matches.
const mongoose = require('./pg/mongoose');
const User = require('../models/User');
const { getMatches } = require('./football');
const { deliver } = require('./push');
const { log } = require('./log');

const sentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  matchId: { type: String, required: true },
  kind: { type: String, enum: ['day', 'soon'], required: true },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 14 }, // tidy up after 2 weeks
});
sentSchema.index({ userId: 1, matchId: 1, kind: 1 }, { unique: true });
const MatchReminder = mongoose.models.MatchReminder || mongoose.model('MatchReminder', sentSchema);

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
// "A day before": anything kicking off within the next 24 hours that hasn't had one yet.
const DAY_WINDOW = 24 * HOUR;
// "15 minutes before": fires between 16 and 0 minutes out, so a 5-minute pinger never misses it.
const SOON_WINDOW = 16 * MINUTE;

/** Mark a reminder as sent; false if it was already sent (so we never double-send). */
async function claim(userId, matchId, kind) {
  try {
    await MatchReminder.create({ userId, matchId, kind });
    return true;
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
}

function opponentOf(match, teamId) {
  return match.home.id === teamId ? match.away : match.home;
}

async function sendMatchReminders(now = Date.now()) {
  const fans = await User.find({ 'favoriteTeam.id': { $nin: [null, ''] }, notifications: { $ne: false } });
  if (!fans.length) return { sent: 0 };
  const matches = (await getMatches()).filter((match) => match.status === 'scheduled');
  let sent = 0;

  for (const fan of fans) {
    const teamId = String(fan.favoriteTeam.id);
    for (const match of matches) {
      if (match.home.id !== teamId && match.away.id !== teamId) continue;
      const left = new Date(match.kickoff).getTime() - now;
      if (left <= 0) continue;
      const vs = `${match.home.short || match.home.name} vs ${match.away.short || match.away.name}`;
      const opponent = opponentOf(match, teamId);
      const team = fan.favoriteTeam.name || 'Your team';

      if (left <= SOON_WINDOW && await claim(fan._id, match.id, 'soon')) {
        // Don't also send a late "tomorrow" reminder for the same match.
        await claim(fan._id, match.id, 'day');
        deliver(fan, {
          kind: 'match',
          title: `⚽ ${vs} starts in ${Math.max(1, Math.round(left / MINUTE))} min`,
          body: `${team} vs ${opponent.name} · ${match.leagueName}. Grab a seat!`,
          icon: fan.favoriteTeam.logo || undefined,
        }).catch(() => undefined);
        sent += 1;
      } else if (left > SOON_WINDOW && left <= DAY_WINDOW && await claim(fan._id, match.id, 'day')) {
        const hours = Math.round(left / HOUR);
        deliver(fan, {
          kind: 'match',
          title: `📅 ${team} play ${hours >= 20 ? 'tomorrow' : `in ${hours} hours`}`,
          body: `${vs} · ${match.leagueName}`,
          icon: fan.favoriteTeam.logo || undefined,
        }).catch(() => undefined);
        sent += 1;
      }
    }
  }
  if (sent) log('info', 'match reminders sent', { sent });
  return { sent };
}

module.exports = { sendMatchReminders };
