import User from "../models/User.js";
import Interaction from "../models/Interaction.js";
import News from "../models/News.js";
import Feedback from "../models/Feedback.js";
import { sanitizeString } from "../middleware/validate.js";

export const LEAGUE_TIERS = [
  { name: "Bronze", minXp: 0 },
  { name: "Silver", minXp: 100 },
  { name: "Gold", minXp: 300 },
  { name: "Platinum", minXp: 700 }
];

export const BADGE_FAMILIES = [
  {
    family: "Fact-Checker",
    description: "Verify high-credibility reporting and contribute quality feedback.",
    badges: [
      { name: "Fact-Checker Apprentice", rule: "Read 2+ verified/corroborated stories or submit 1 feedback review" },
      { name: "Fact-Checker Pro", rule: "Read 5+ verified/corroborated stories or submit 3+ feedback reviews" }
    ]
  },
  {
    family: "Polyglot",
    description: "Read stories across multiple languages and regional editions.",
    badges: [
      { name: "Polyglot Explorer", rule: "Engage with stories in 2+ languages" },
      { name: "Polyglot Master", rule: "Engage with stories in 3+ languages" }
    ]
  },
  {
    family: "Explorer",
    description: "Break out of filter bubbles by exploring diverse categories and perspectives.",
    badges: [
      { name: "Category Explorer", rule: "Engage with 3+ distinct news categories" },
      { name: "Perspective Explorer", rule: "Engage with 4+ categories or 2+ distinct editorial framings" }
    ]
  },
  {
    family: "Core",
    description: "Everyday reading streaks, curation, and community participation.",
    badges: [
      { name: "First Read", rule: "Read your first article" },
      { name: "Curator", rule: "Bookmark an article" },
      { name: "Community Voice", rule: "Share a story" },
      { name: "Deep Diver", rule: "Earn 100+ total XP" },
      { name: "Consistent Reader", rule: "Maintain a 3+ day reading streak" },
      { name: "News Explorer", rule: "Complete 5+ article reads" }
    ]
  }
];

function isoDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/**
 * Compute ISO calendar week key (YYYY-Www) for weekly XP and challenge resets.
 */
export function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function computeLeagueTier(xp = 0) {
  const safeXp = Math.max(0, Number(xp) || 0);
  let tier = "Bronze";
  for (const item of LEAGUE_TIERS) {
    if (safeXp >= item.minXp) tier = item.name;
  }
  return tier;
}

async function computeBadgeSignals(userId) {
  const [interactions, feedbackCount] = await Promise.all([
    Interaction.find({ userId }).select("newsId action timestamp").lean(),
    Feedback.countDocuments({ userId })
  ]);

  const newsIds = Array.from(new Set(interactions.map(i => i.newsId).filter(Boolean)));
  const articles = newsIds.length
    ? await News.find({ newsId: { $in: newsIds } })
      .select("newsId category language credibility bias")
      .lean()
    : [];
  const newsById = new Map(articles.map(a => [a.newsId, a]));

  const categories = new Set();
  const languages = new Set();
  const biasLabels = new Set();
  let verifiedCount = 0;

  for (const inter of interactions) {
    const art = newsById.get(inter.newsId);
    if (!art) continue;
    if (art.category) categories.add(art.category);
    if (art.language) languages.add(String(art.language).toLowerCase());
    if (art.bias?.label) biasLabels.add(art.bias.label);
    if ((art.credibility?.score || 0) >= 75) verifiedCount += 1;
  }

  return {
    interactions,
    newsById,
    feedbackCount,
    verifiedCount,
    distinctCategories: categories.size,
    distinctLanguages: languages.size,
    distinctBiasLabels: biasLabels.size
  };
}

/**
 * Update reader XP, weekly XP, league tier, daily streak, reading duration,
 * and unlockable badges (including v4.0 Fact-Checker, Polyglot, and Explorer families).
 */
export async function updateGamificationForAction(userId, action, durationSeconds = 0) {
  const user = await User.findOne({ userId });
  if (!user) return null;

  const today = isoDay();
  const yesterday = isoDay(new Date(Date.now() - 86400000));
  const weekKey = getIsoWeekKey();
  const existing = user.gamification || {};
  const gam = {
    xp: existing.xp || 0,
    weeklyXp: existing.weeklyResetKey === weekKey ? (existing.weeklyXp || 0) : 0,
    weeklyResetKey: weekKey,
    leagueTier: existing.leagueTier || "Bronze",
    leagueOptIn: Boolean(existing.leagueOptIn),
    displayAlias: existing.displayAlias || "",
    streakDays: existing.streakDays || 1,
    lastActiveDate: existing.lastActiveDate || "",
    totalReadSeconds: existing.totalReadSeconds || 0,
    badges: Array.isArray(existing.badges) ? [...existing.badges] : []
  };

  const xpMap = { read: 15, like: 10, bookmark: 12, share: 20 };
  const gainedXp = xpMap[action] || 5;
  gam.xp += gainedXp;
  gam.weeklyXp += gainedXp;
  gam.leagueTier = computeLeagueTier(gam.xp);
  gam.totalReadSeconds += Math.max(0, Number(durationSeconds) || 0);

  if (gam.lastActiveDate === yesterday) {
    gam.streakDays = (gam.streakDays || 1) + 1;
  } else if (gam.lastActiveDate !== today) {
    gam.streakDays = Math.max(1, gam.streakDays || 1);
  }
  gam.lastActiveDate = today;

  const badges = new Set(gam.badges);
  if (action === "read") badges.add("First Read");
  if (action === "bookmark") badges.add("Curator");
  if (action === "share") badges.add("Community Voice");
  if (gam.xp >= 100) badges.add("Deep Diver");
  if (gam.streakDays >= 3) badges.add("Consistent Reader");

  const readCount = await Interaction.countDocuments({ userId, action: "read" });
  if (readCount >= 5) badges.add("News Explorer");

  // Evaluate v4.0 badge families (Fact-Checker, Polyglot, Explorer)
  const signals = await computeBadgeSignals(userId);
  if (signals.verifiedCount >= 2 || signals.feedbackCount >= 1) {
    badges.add("Fact-Checker Apprentice");
  }
  if (signals.verifiedCount >= 5 || signals.feedbackCount >= 3) {
    badges.add("Fact-Checker Pro");
  }
  if (signals.distinctLanguages >= 2) {
    badges.add("Polyglot Explorer");
  }
  if (signals.distinctLanguages >= 3) {
    badges.add("Polyglot Master");
  }
  if (signals.distinctCategories >= 3) {
    badges.add("Category Explorer");
  }
  if (signals.distinctCategories >= 4 || signals.distinctBiasLabels >= 2) {
    badges.add("Perspective Explorer");
  }

  gam.badges = Array.from(badges);
  user.gamification = gam;
  await user.save();

  const startOfDay = new Date(`${today}T00:00:00.000Z`);
  const todayReads = await Interaction.countDocuments({
    userId,
    action: "read",
    timestamp: { $gte: startOfDay }
  });

  return {
    gamification: gam,
    todayReads,
    dailyGoalArticles: user.preferences?.dailyGoalArticles || 3
  };
}

/**
 * Compute live weekly challenges for a user over the rolling last 7 days.
 */
export async function computeWeeklyChallenges(userId) {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const recent = await Interaction.find({ userId, timestamp: { $gte: weekAgo } })
    .select("newsId action")
    .lean();

  const newsIds = Array.from(new Set(recent.map(r => r.newsId).filter(Boolean)));
  const articles = newsIds.length
    ? await News.find({ newsId: { $in: newsIds } })
      .select("newsId category language credibility")
      .lean()
    : [];
  const newsById = new Map(articles.map(a => [a.newsId, a]));

  let weeklyReads = 0;
  let verifiedReads = 0;
  const languages = new Set();
  const categories = new Set();

  for (const r of recent) {
    if (r.action === "read") weeklyReads += 1;
    const art = newsById.get(r.newsId);
    if (!art) continue;
    if (art.language) languages.add(String(art.language).toLowerCase());
    if (art.category) categories.add(art.category);
    if ((art.credibility?.score || 0) >= 75) verifiedReads += 1;
  }

  const definitions = [
    {
      id: "wk-reads",
      title: "Read 5 stories this week",
      family: "Core",
      current: weeklyReads,
      target: 5,
      xpReward: 50
    },
    {
      id: "wk-fact-checker",
      title: "Verify 3 high-credibility stories",
      family: "Fact-Checker",
      current: verifiedReads,
      target: 3,
      xpReward: 40
    },
    {
      id: "wk-polyglot",
      title: "Read stories in 2 different languages",
      family: "Polyglot",
      current: languages.size,
      target: 2,
      xpReward: 60
    },
    {
      id: "wk-explorer",
      title: "Explore 3 different news categories",
      family: "Explorer",
      current: categories.size,
      target: 3,
      xpReward: 45
    }
  ];

  return definitions.map(ch => ({
    ...ch,
    progressPct: Math.min(100, Math.round((ch.current / ch.target) * 100)),
    completed: ch.current >= ch.target
  }));
}

/**
 * Full Gamification v2 profile for a reader (challenges, badge families, league status).
 */
export async function getUserGamificationProfile(userId) {
  const user = await User.findOne({ userId }).lean();
  if (!user) return null;

  const gam = user.gamification || {};
  const earnedSet = new Set(gam.badges || []);
  const challenges = await computeWeeklyChallenges(userId);
  const xp = gam.xp || 0;
  const leagueTier = gam.leagueTier || computeLeagueTier(xp);

  const badgeFamilies = BADGE_FAMILIES.map(group => ({
    family: group.family,
    description: group.description,
    earnedCount: group.badges.filter(b => earnedSet.has(b.name)).length,
    totalCount: group.badges.length,
    badges: group.badges.map(b => ({
      ...b,
      earned: earnedSet.has(b.name)
    }))
  }));

  return {
    userId: user.userId,
    weekKey: getIsoWeekKey(),
    xp,
    weeklyXp: gam.weeklyXp || 0,
    leagueTier,
    leagueOptIn: Boolean(gam.leagueOptIn),
    displayAlias: gam.displayAlias || `${user.name.split(" ")[0]}#${user.userId.slice(-2)}`,
    streakDays: gam.streakDays || 1,
    totalReadMinutes: Math.round((gam.totalReadSeconds || 0) / 60),
    badges: Array.from(earnedSet),
    badgeFamilies,
    challenges
  };
}

/**
 * Update a user's opt-in preference and privacy-safe display alias for Leagues/Leaderboards.
 */
export async function updateLeagueOptIn(userId, { leagueOptIn, displayAlias } = {}) {
  const user = await User.findOne({ userId });
  if (!user) return null;

  const gam = user.gamification || {};
  if (typeof leagueOptIn === "boolean") {
    gam.leagueOptIn = leagueOptIn;
  }
  if (typeof displayAlias === "string") {
    gam.displayAlias = sanitizeString(displayAlias, 32);
  }
  gam.leagueTier = computeLeagueTier(gam.xp || 0);
  user.gamification = gam;
  await user.save();

  return {
    userId: user.userId,
    leagueOptIn: Boolean(gam.leagueOptIn),
    displayAlias: gam.displayAlias || `${user.name.split(" ")[0]}#${user.userId.slice(-2)}`,
    leagueTier: gam.leagueTier
  };
}

/**
 * Privacy-safe, STRICTLY OPT-IN league leaderboard.
 * Never returns email, real full name (uses alias), password hashes, or opted-out users.
 */
export async function getOptInLeaderboard({ league = "All", limit = 20, viewerUserId = "" } = {}) {
  const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 20, 1), 50);
  const filter = { "gamification.leagueOptIn": true };
  if (league && league !== "All" && LEAGUE_TIERS.some(t => t.name === league)) {
    filter["gamification.leagueTier"] = league;
  }

  const users = await User.find(filter)
    .select("userId name gamification")
    .sort({ "gamification.weeklyXp": -1, "gamification.xp": -1 })
    .limit(safeLimit)
    .lean();

  return {
    weekKey: getIsoWeekKey(),
    league: league || "All",
    privacyNotice: "Only readers who explicitly opt in appear here, identified solely by their chosen alias.",
    entries: users.map((u, idx) => {
      const g = u.gamification || {};
      const fallbackAlias = `Reader-${String(u.userId || idx).slice(-3)}`;
      return {
        rank: idx + 1,
        alias: g.displayAlias || fallbackAlias,
        leagueTier: g.leagueTier || computeLeagueTier(g.xp || 0),
        weeklyXp: g.weeklyXp || 0,
        xp: g.xp || 0,
        streakDays: g.streakDays || 1,
        badgeCount: Array.isArray(g.badges) ? g.badges.length : 0,
        isYou: Boolean(viewerUserId && viewerUserId === u.userId)
      };
    })
  };
}
