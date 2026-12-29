import dotenv from "dotenv";
import { connectDB, disconnectDB } from "../config/db.js";
import User from "../models/User.js";
import News from "../models/News.js";
import Interaction from "../models/Interaction.js";
import Publisher from "../models/Publisher.js";
import Comment from "../models/Comment.js";
import Feedback from "../models/Feedback.js";
import Notification from "../models/Notification.js";
import NotificationDelivery from "../models/NotificationDelivery.js";
import PushSubscription from "../models/PushSubscription.js";
import FactCheck from "../models/FactCheck.js";
import Translation from "../models/Translation.js";
import Annotation from "../models/Annotation.js";
import Collection from "../models/Collection.js";
import AuditLog from "../models/AuditLog.js";
import ApiKey from "../models/ApiKey.js";
import FeatureFlag from "../models/FeatureFlag.js";
import Tombstone from "../models/Tombstone.js";
import Webhook from "../models/Webhook.js";
import WebhookDelivery from "../models/WebhookDelivery.js";
import NewsletterSubscription from "../models/NewsletterSubscription.js";
import NewsletterTemplate from "../models/NewsletterTemplate.js";
import ClusterExplainer from "../models/ClusterExplainer.js";
import {
  DEFAULT_PUBLISHERS,
  DEFAULT_USERS,
  REGIONAL_PUBLISHERS,
  buildSeedComments,
  buildSeedInteractions,
  buildSeedNews,
  buildSeedNotifications
} from "../data/seedData.js";
import {
  buildArticleEmbeddingText,
  generateEmbeddingsBatch
} from "../services/embeddingService.js";
import {
  DEFAULT_LOCAL_FACT_CHECKS,
  evaluateArticleCredibility
} from "../services/factCheckService.js";
import { recomputeAllPublisherReputations } from "../services/reputationService.js";
import { buildUserInterestVector } from "../services/modelCService.js";
import { seedDefaultFeatureFlags } from "../services/featureFlagService.js";
import { seedDefaultNewsletterTemplate } from "../services/newsletterService.js";
import { cacheService } from "../services/cacheService.js";

dotenv.config();

const ALL_SEED_PUBLISHERS = [...DEFAULT_PUBLISHERS, ...REGIONAL_PUBLISHERS];

async function buildEmbeddedSeedNews(now) {
  const articles = buildSeedNews(now);
  const texts = articles.map(article => buildArticleEmbeddingText(article));
  const embedded = await generateEmbeddingsBatch(texts);
  const withEmbeddings = articles.map((article, idx) => ({
    ...article,
    embedding: embedded.vectors[idx] || [],
    embeddingModel: embedded.model
  }));

  const pubByName = new Map(ALL_SEED_PUBLISHERS.map(p => [p.name, p]));
  const enriched = [];
  for (const art of withEmbeddings) {
    const cred = await evaluateArticleCredibility(art, {
      publisherDoc: pubByName.get(art.source) || null,
      candidateArticles: withEmbeddings,
      localFactChecks: DEFAULT_LOCAL_FACT_CHECKS,
      apiKeyOverride: ""
    });
    enriched.push({ ...art, credibility: cred });
  }
  return enriched;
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
    const fcCount = await FactCheck.countDocuments();
    if (fcCount === 0) {
      await FactCheck.insertMany(DEFAULT_LOCAL_FACT_CHECKS);
    }
    await seedDefaultFeatureFlags();
    return false;
  }

  const now = Date.now();
  const seededNews = await buildEmbeddedSeedNews(now);
  const seededInteractions = buildSeedInteractions(now);
  const newsById = new Map(seededNews.map(a => [a.newsId, a]));
  const usersWithProfiles = DEFAULT_USERS.map(u => {
    const uInter = seededInteractions.filter(i => i.userId === u.userId);
    const interestProfile = buildUserInterestVector(uInter, newsById, { nowMs: now });
    return { ...u, interestProfile };
  });
  await Promise.all([
    Publisher.insertMany(ALL_SEED_PUBLISHERS),
    User.insertMany(usersWithProfiles),
    News.insertMany(seededNews),
    Interaction.insertMany(seededInteractions),
    Comment.insertMany(buildSeedComments()),
    Notification.insertMany(buildSeedNotifications()),
    FactCheck.insertMany(DEFAULT_LOCAL_FACT_CHECKS)
  ]);

  await recomputeAllPublisherReputations();
  await seedDefaultFeatureFlags();

  console.log("Database auto-seeded with initial v3 demo ecosystem");
  return true;
}

/**
 * Reset and re-seed the database with fresh v3 demo data.
 */
export async function resetAndSeed() {
  const now = Date.now();
  await cacheService.clear();
  await Promise.all([
    User.deleteMany({}),
    News.deleteMany({}),
    Interaction.deleteMany({}),
    Publisher.deleteMany({}),
    Comment.deleteMany({}),
    Feedback.deleteMany({}),
    Notification.deleteMany({}),
    NotificationDelivery.deleteMany({}),
    PushSubscription.deleteMany({}),
    FactCheck.deleteMany({}),
    Translation.deleteMany({}),
    Annotation.deleteMany({}),
    Collection.deleteMany({}),
    AuditLog.deleteMany({}),
    ApiKey.deleteMany({}),
    FeatureFlag.deleteMany({}),
    Tombstone.deleteMany({}),
    Webhook.deleteMany({}),
    WebhookDelivery.deleteMany({}),
    NewsletterSubscription.deleteMany({}),
    NewsletterTemplate.deleteMany({}),
    ClusterExplainer.deleteMany({})
  ]);

  const news = await buildEmbeddedSeedNews(now);
  const interactions = buildSeedInteractions(now);
  const comments = buildSeedComments();
  const notifications = buildSeedNotifications();
  const newsById = new Map(news.map(a => [a.newsId, a]));
  const usersWithProfiles = DEFAULT_USERS.map(u => {
    const uInter = interactions.filter(i => i.userId === u.userId);
    const interestProfile = buildUserInterestVector(uInter, newsById, { nowMs: now });
    return { ...u, interestProfile };
  });

  await Promise.all([
    Publisher.insertMany(ALL_SEED_PUBLISHERS),
    User.insertMany(usersWithProfiles),
    News.insertMany(news),
    Interaction.insertMany(interactions),
    Comment.insertMany(comments),
    Notification.insertMany(notifications),
    FactCheck.insertMany(DEFAULT_LOCAL_FACT_CHECKS)
  ]);

  await recomputeAllPublisherReputations();
  await seedDefaultFeatureFlags();
  await seedDefaultNewsletterTemplate();

  return {
    publishers: ALL_SEED_PUBLISHERS.length,
    users: DEFAULT_USERS.length,
    news: news.length,
    interactions: interactions.length,
    comments: comments.length,
    factChecks: DEFAULT_LOCAL_FACT_CHECKS.length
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
