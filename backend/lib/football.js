// Fixtures, live scores and teams for the competitions below, from ESPN's public
// scoreboard (no API key). Everything is cached so phones never call ESPN directly.
const LEAGUES = {
  'eng.1': { name: 'Premier League', logo: '/i/leaguelogos/soccer/500/23.png' },
  'esp.1': { name: 'LaLiga', logo: '/i/leaguelogos/soccer/500/15.png' },
  'uefa.champions': { name: 'Champions League', logo: '/i/leaguelogos/soccer/500/2.png' },
};

const BASE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const DAY_MS = 24 * 60 * 60 * 1000;
const cache = new Map();

async function cached(key, ttlMs, load) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data;
  try {
    const data = await load();
    cache.set(key, { at: Date.now(), data });
    return data;
  } catch (error) {
    if (hit) return hit.data; // ESPN hiccup: keep showing the last good copy.
    throw error;
  }
}

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Football data unavailable (${response.status})`);
  return response.json();
}

// ESPN crests are 500px (~70KB); its resizer serves a small copy (~12KB).
function smallLogo(url, size = 96) {
  const match = String(url || '').match(/^(?:https:\/\/a\.espncdn\.com)?(\/i\/(?:teamlogos|leaguelogos)\/[^?]+)/);
  return match ? `https://a.espncdn.com/combiner/i?img=${match[1]}&w=${size}&h=${size}` : String(url || '');
}

function leagueInfo(league) {
  const info = LEAGUES[league];
  return { leagueName: info.name, leagueLogo: smallLogo(info.logo, 64) };
}

function side(competitor, state) {
  const team = competitor?.team || {};
  return {
    id: String(team.id || ''),
    name: team.displayName || team.name || '',
    short: team.shortDisplayName || team.abbreviation || team.displayName || '',
    logo: smallLogo(team.logo || team.logos?.[0]?.href),
    score: state === 'pre' ? null : Number(competitor?.score ?? 0),
  };
}

function normalize(event, league) {
  const competition = event.competitions?.[0] || {};
  const type = event.status?.type || {};
  const state = type.state || 'pre';
  const name = String(type.name || '');
  let status = state === 'in' ? 'live' : state === 'post' ? 'finished' : 'scheduled';
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED/.test(name)) status = 'off';
  const home = competition.competitors?.find((item) => item.homeAway === 'home');
  const away = competition.competitors?.find((item) => item.homeAway === 'away');
  return {
    id: String(event.id),
    league,
    ...leagueInfo(league),
    kickoff: event.date,
    status,
    detail: type.shortDetail || type.detail || '',
    clock: event.status?.displayClock || '',
    home: side(home, state),
    away: side(away, state),
  };
}

function monthKey(date) {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

// A whole month of one competition in a single request (ESPN rejects day ranges).
async function monthEvents(league, yyyymm, ttlMs) {
  return cached(`month:${league}:${yyyymm}`, ttlMs, async () => {
    const data = await getJson(`${BASE}/${league}/scoreboard?dates=${yyyymm}`);
    return (data.events || []).map((event) => normalize(event, league));
  });
}

/** Matches from 3 days ago to 3 weeks ahead, every competition, soonest first. */
async function getMatches() {
  const now = new Date();
  const months = new Set([monthKey(new Date(now.getTime() - 3 * DAY_MS)), monthKey(now), monthKey(new Date(now.getTime() + 21 * DAY_MS))]);
  const lists = await Promise.all(Object.keys(LEAGUES).flatMap((league) => [...months].map((month) => {
    // The current month refreshes often (live scores); others rarely change.
    const ttl = month === monthKey(now) ? 60 * 1000 : 15 * 60 * 1000;
    return monthEvents(league, month, ttl).catch(() => []);
  })));
  const from = now.getTime() - 3 * DAY_MS;
  const to = now.getTime() + 21 * DAY_MS;
  const seen = new Set();
  return lists.flat()
    .filter((match) => {
      const at = new Date(match.kickoff).getTime();
      if (seen.has(match.id) || at < from || at > to) return false;
      seen.add(match.id);
      return true;
    })
    .sort((a, b) => new Date(a.kickoff) - new Date(b.kickoff));
}

/** One match, even if it's older than the main list (used when settling bets). */
async function findMatch(league, matchId, kickoff) {
  const list = await monthEvents(league, monthKey(new Date(kickoff)), 60 * 1000);
  return list.find((match) => match.id === String(matchId)) || null;
}

/**
 * Every club you can support. A club in both its league and the Champions League
 * (same ESPN id) is listed once under its league; the rest of Europe's
 * Champions League clubs (Bayern, PSG…) are listed under "Champions League".
 */
async function getTeams() {
  return cached('teams', DAY_MS, async () => {
    const lists = await Promise.all(Object.keys(LEAGUES).map(async (league) => {
      const data = await getJson(`${BASE}/${league}/teams`);
      const teams = data.sports?.[0]?.leagues?.[0]?.teams || [];
      return teams.map(({ team }) => ({
        id: String(team.id),
        name: team.displayName,
        short: team.shortDisplayName || team.abbreviation,
        logo: smallLogo(team.logos?.[0]?.href),
        league,
        ...leagueInfo(league),
      }));
    }));
    const seen = new Set();
    return lists.flat()
      .filter((team) => {
        if (seen.has(team.id)) return false;
        seen.add(team.id);
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  });
}

/**
 * Starting XI, formation and bench for one match. Teams announce lineups about
 * an hour before kickoff; until then `announced` is false.
 */
async function getLineups(league, matchId) {
  if (!LEAGUES[league]) return null;
  return cached(`lineups:${league}:${matchId}`, 2 * 60 * 1000, async () => {
    const data = await getJson(`${BASE}/${league}/summary?event=${encodeURIComponent(matchId)}`);
    const teams = (data.rosters || []).map((side) => {
      const players = (side.roster || []).map((p) => {
        const plays = p.plays || [];
        const subPlay = plays.find((play) => play.substitution);
        const minute = (play) => (play?.clock?.displayValue || '').replace(/\s/g, '');
        return {
          name: p.athlete?.displayName || '',
          short: p.athlete?.shortName || p.athlete?.displayName || '',
          number: p.jersey || '',
          position: p.position?.abbreviation || '',
          starter: Boolean(p.starter),
          subbedIn: Boolean(p.subbedIn),
          subbedOut: Boolean(p.subbedOut),
          subMinute: subPlay ? minute(subPlay) : '',
          yellow: plays.some((play) => play.yellowCard),
          red: plays.some((play) => play.redCard),
          goals: plays.filter((play) => play.scoringPlay && !play.ownGoal).length,
          ownGoals: plays.filter((play) => play.ownGoal).length,
          place: Number(p.formationPlace) || 99,
        };
      });
      return {
        homeAway: side.homeAway || '',
        name: side.team?.displayName || '',
        short: side.team?.shortDisplayName || side.team?.abbreviation || '',
        logo: smallLogo(side.team?.logo || side.team?.logos?.[0]?.href),
        formation: side.formation || '',
        // Kit colour for the shirts on the pitch (this match's kit, else the club colour).
        color: `#${side.uniform?.color || side.team?.color || '888888'}`,
        altColor: `#${side.uniform?.alternateColor || side.team?.alternateColor || 'ffffff'}`,
        starters: players.filter((p) => p.starter).sort((a, b) => a.place - b.place),
        bench: players.filter((p) => !p.starter),
      };
    }).sort((a, b) => (a.homeAway === 'home' ? -1 : b.homeAway === 'home' ? 1 : 0));
    return { announced: teams.some((team) => team.starters.length > 0), teams };
  });
}

/** League tables (standings) for every competition, refreshed every couple of minutes. */
async function getTables() {
  const stat = (entry, name) => {
    const found = (entry.stats || []).find((item) => item.name === name);
    return found ? Number(found.value ?? found.displayValue) || 0 : 0;
  };
  return Promise.all(Object.keys(LEAGUES).map((league) => cached(`table:${league}`, 2 * 60 * 1000, async () => {
    const data = await getJson(`https://site.api.espn.com/apis/v2/sports/soccer/${league}/standings`);
    const group = (data.children || [])[0] || {};
    const rows = (group.standings?.entries || []).map((entry) => ({
      rank: stat(entry, 'rank'),
      team: {
        id: String(entry.team?.id || ''),
        name: entry.team?.displayName || '',
        short: entry.team?.shortDisplayName || entry.team?.abbreviation || '',
        logo: smallLogo(entry.team?.logos?.[0]?.href, 64),
      },
      played: stat(entry, 'gamesPlayed'),
      won: stat(entry, 'wins'),
      drawn: stat(entry, 'ties'),
      lost: stat(entry, 'losses'),
      goalsFor: stat(entry, 'pointsFor'),
      goalsAgainst: stat(entry, 'pointsAgainst'),
      goalDiff: stat(entry, 'pointDifferential'),
      points: stat(entry, 'points'),
      zone: entry.note ? { color: entry.note.color || '', label: entry.note.description || '' } : null,
    })).sort((a, b) => a.rank - b.rank);
    return { league, ...leagueInfo(league), stage: group.name || '', rows };
  }).catch(() => ({ league, ...leagueInfo(league), stage: '', rows: [] }))));
}

module.exports = { LEAGUES, getMatches, findMatch, getTeams, getLineups, getTables };
