import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Publisher from "../models/Publisher.js";
import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import Notification from "../models/Notification.js";
import {
  DEFAULT_PUBLISHERS,
  DEFAULT_USERS,
  buildSeedComments,
  buildSeedInteractions,
  buildSeedNews,
  buildSeedNotifications
} from "../data/seedData.js";
import {
  buildArticleEmbeddingText,
  generateEmbeddingsBatch
} from "../services/embeddingService.js";

dotenv.config();

async function buildEmbeddedSeedNews(now) {
  const articles = buildSeedNews(now);
  const texts = articles.map(article => buildArticleEmbeddingText(article));
  const embedded = await generateEmbeddingsBatch(texts);
  return articles.map((article, idx) => ({
    ...article,
    embedding: embedded.vectors[idx] || [],
    embeddingModel: embedded.model
  }));
}

/**
 * Seed the database only when users and news collections are empty.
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
  const seededNews = await buildEmbeddedSeedNews(now);
  await Promise.all([
    Publisher.insertMany(DEFAULT_PUBLISHERS),
    User.insertMany(DEFAULT_USERS),
    News.insertMany(seededNews),
    Interaction.insertMany(buildSeedInteractions(now)),
    Comment.insertMany(buildSeedComments()),
    Notification.insertMany(buildSeedNotifications())
  ]);

  console.log("Database auto-seeded with initial v3 demo ecosystem");
  return true;
}

/**
 * Reset and re-seed the database with fresh v3 demo data.
 */
export async function resetAndSeed() {
  const now = Date.now();
  await Promise.all([
    User.deleteMany({}),
    News.deleteMany({}),
    Interaction.deleteMany({}),
    Publisher.deleteMany({}),
    Comment.deleteMany({}),
    Feedback.deleteMany({}),
    Notification.deleteMany({})
  ]);

  const news = await buildEmbeddedSeedNews(now);
  const interactions = buildSeedInteractions(now);
  const comments = buildSeedComments();
  const notifications = buildSeedNotifications();

  await Promise.all([
    Publisher.insertMany(DEFAULT_PUBLISHERS),
    User.insertMany(DEFAULT_USERS),
    News.insertMany(news),
    Interaction.insertMany(interactions),
    Comment.insertMany(comments),
    Notification.insertMany(notifications)
  ]);

  return {
    publishers: DEFAULT_PUBLISHERS.length,
    users: DEFAULT_USERS.length,
    news: news.length,
    interactions: interactions.length,
    comments: comments.length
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
