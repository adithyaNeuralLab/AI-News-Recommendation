import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import {
  DEFAULT_USERS,
  buildSeedNews,
  buildSeedInteractions
} from "../data/seedData.js";

dotenv.config();

/**
 * Seed the database only when both users and news collections are empty.
 */
export async function seedIfEmpty() {
  const [userCount, newsCount] = await Promise.all([
    User.countDocuments(),
    News.countDocuments()
  ]);

  if (userCount > 0 || newsCount > 0) {
    return false;
  }

  const now = Date.now();
  await User.insertMany(DEFAULT_USERS);
  await News.insertMany(buildSeedNews(now));
  await Interaction.insertMany(buildSeedInteractions(now));
  console.log("Database auto-seeded with initial demo data");
  return true;
}

/**
 * Reset and re-seed the database with fresh demo data.
 */
export async function resetAndSeed() {
  const now = Date.now();
  await User.deleteMany({});
  await News.deleteMany({});
  await Interaction.deleteMany({});

  const news = buildSeedNews(now);
  const interactions = buildSeedInteractions(now);

  await User.insertMany(DEFAULT_USERS);
  await News.insertMany(news);
  await Interaction.insertMany(interactions);

  return {
    users: DEFAULT_USERS.length,
    news: news.length,
    interactions: interactions.length
  };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("seed.js");
if (isDirectRun) {
  connectDB()
    .then(resetAndSeed)
    .then(counts => {
      console.log("Database seeded successfully:", counts);
      return disconnectDB();
    })
    .catch(async error => {
      console.error("Seed failed:", error.message);
      await disconnectDB();
      process.exit(1);
    });
}
