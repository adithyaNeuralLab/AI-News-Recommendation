import User from "../models/User.js";
import Interaction from "../models/Interaction.js";

function isoDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

/**
 * Update reader XP, daily streak, reading duration, and unlockable badges upon engagement.
 */
export async function updateGamificationForAction(userId, action, durationSeconds = 0) {
  const user = await User.findOne({ userId });
  if (!user) return null;

  const today = isoDay();
  const yesterday = isoDay(new Date(Date.now() - 86400000));
  const gam = user.gamification || {
    xp: 0,
    streakDays: 1,
    lastActiveDate: "",
    totalReadSeconds: 0,
    badges: []
  };

  const xpMap = { read: 15, like: 10, bookmark: 12, share: 20 };
  gam.xp = (gam.xp || 0) + (xpMap[action] || 5);
  gam.totalReadSeconds = (gam.totalReadSeconds || 0) + Math.max(0, Number(durationSeconds) || 0);

  if (gam.lastActiveDate === yesterday) {
    gam.streakDays = (gam.streakDays || 1) + 1;
  } else if (gam.lastActiveDate !== today) {
    gam.streakDays = Math.max(1, gam.streakDays || 1);
  }
  gam.lastActiveDate = today;

  const badges = new Set(gam.badges || []);
  if (action === "read") badges.add("First Read");
  if (action === "bookmark") badges.add("Curator");
  if (action === "share") badges.add("Community Voice");
  if (gam.xp >= 100) badges.add("Deep Diver");
  if (gam.streakDays >= 3) badges.add("Consistent Reader");

  const readCount = await Interaction.countDocuments({ userId, action: "read" });
  if (readCount >= 5) badges.add("News Explorer");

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
