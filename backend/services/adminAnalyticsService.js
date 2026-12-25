import Interaction from "../models/Interaction.js";
import News from "../models/News.js";
import User from "../models/User.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export function parseDateRange({ from, to, defaultDays = 30 } = {}) {
  const now = new Date();
  const endDate = to && !Number.isNaN(new Date(to).getTime()) ? new Date(to) : now;
  const end = new Date(endDate);
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(String(to).trim())) {
    end.setUTCHours(23, 59, 59, 999);
  }

  let start;
  if (from && !Number.isNaN(new Date(from).getTime())) {
    start = new Date(from);
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(from).trim())) {
      start.setUTCHours(0, 0, 0, 0);
    }
  } else {
    start = new Date(end.getTime() - defaultDays * DAY_MS);
  }

  if (start.getTime() > end.getTime()) {
    start = new Date(end.getTime() - defaultDays * DAY_MS);
  }
  return { from: start, to: end };
}

/**
 * Compute DAU (24h), WAU (7d), MAU (30d), stickiness, and daily active trend series
 * via MongoDB aggregation pipelines.
 */
export async function getActiveUsersMetrics({ from, to } = {}) {
  const range = parseDateRange({ from, to, defaultDays: 30 });
  const endMs = range.to.getTime();
  const dauStart = new Date(endMs - DAY_MS);
  const wauStart = new Date(endMs - 7 * DAY_MS);
  const mauStart = new Date(endMs - 30 * DAY_MS);

  const [facetResult] = await Interaction.aggregate([
    {
      $facet: {
        dau: [
          { $match: { timestamp: { $gte: dauStart, $lte: range.to } } },
          { $group: { _id: "$userId" } },
          { $count: "count" }
        ],
        wau: [
          { $match: { timestamp: { $gte: wauStart, $lte: range.to } } },
          { $group: { _id: "$userId" } },
          { $count: "count" }
        ],
        mau: [
          { $match: { timestamp: { $gte: mauStart, $lte: range.to } } },
          { $group: { _id: "$userId" } },
          { $count: "count" }
        ],
        dailySeries: [
          { $match: { timestamp: { $gte: range.from, $lte: range.to } } },
          {
            $group: {
              _id: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp" } },
              users: { $addToSet: "$userId" },
              events: { $sum: 1 }
            }
          },
          {
            $project: {
              _id: 0,
              date: "$_id",
              dau: { $size: "$users" },
              events: 1
            }
          },
          { $sort: { date: 1 } }
        ]
      }
    }
  ]);

  const dau = facetResult?.dau?.[0]?.count || 0;
  const wau = facetResult?.wau?.[0]?.count || 0;
  const mau = facetResult?.mau?.[0]?.count || 0;
  const stickinessPct = mau > 0 ? Number(((dau / mau) * 100).toFixed(1)) : 0;

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    dau,
    wau,
    mau,
    stickinessPct,
    dailySeries: facetResult?.dailySeries || []
  };
}

/**
 * Compute weekly signup retention cohorts (Week 0 .. Week 4) using MongoDB aggregation.
 */
export async function getRetentionCohorts({ weeks = 6, referenceDate = new Date() } = {}) {
  const numWeeks = Math.max(2, Math.min(12, Number(weeks) || 6));
  const ref = new Date(referenceDate);
  const cutoff = new Date(ref.getTime() - numWeeks * 7 * DAY_MS);

  const cohortDocs = await User.aggregate([
    { $match: { createdAt: { $gte: cutoff, $lte: ref } } },
    {
      $addFields: {
        cohortWeekStart: {
          $dateTrunc: { date: "$createdAt", unit: "week", startOfWeek: "monday" }
        }
      }
    },
    {
      $lookup: {
        from: "interactions",
        localField: "userId",
        foreignField: "userId",
        as: "userInteractions"
      }
    },
    {
      $project: {
        userId: 1,
        cohortWeek: { $dateToString: { format: "%Y-%m-%d", date: "$cohortWeekStart" } },
        activeWeekOffsets: {
          $setUnion: [
            [0],
            {
              $map: {
                input: "$userInteractions",
                as: "ix",
                in: {
                  $floor: {
                    $divide: [
                      { $subtract: ["$$ix.timestamp", "$cohortWeekStart"] },
                      7 * DAY_MS
                    ]
                  }
                }
              }
            }
          ]
        }
      }
    },
    {
      $group: {
        _id: "$cohortWeek",
        cohortSize: { $sum: 1 },
        w0: { $sum: { $cond: [{ $in: [0, "$activeWeekOffsets"] }, 1, 0] } },
        w1: { $sum: { $cond: [{ $in: [1, "$activeWeekOffsets"] }, 1, 0] } },
        w2: { $sum: { $cond: [{ $in: [2, "$activeWeekOffsets"] }, 1, 0] } },
        w3: { $sum: { $cond: [{ $in: [3, "$activeWeekOffsets"] }, 1, 0] } },
        w4: { $sum: { $cond: [{ $in: [4, "$activeWeekOffsets"] }, 1, 0] } }
      }
    },
    { $sort: { _id: -1 } },
    { $limit: numWeeks }
  ]);

  return cohortDocs.map(row => {
    const size = row.cohortSize || 1;
    const pct = n => Number(((n / size) * 100).toFixed(1));
    return {
      cohortWeek: row._id,
      cohortSize: row.cohortSize,
      retention: {
        week0: pct(row.w0),
        week1: pct(row.w1),
        week2: pct(row.w2),
        week3: pct(row.w3),
        week4: pct(row.w4)
      }
    };
  });
}

/**
 * Top articles, top publishers, and top topics over the selected date range.
 */
export async function getTopContentMetrics({ from, to, limit = 10 } = {}) {
  const range = parseDateRange({ from, to, defaultDays: 30 });
  const topN = Math.max(1, Math.min(30, Number(limit) || 10));

  const [topArticles, topPublishers, topTopics] = await Promise.all([
    Interaction.aggregate([
      { $match: { timestamp: { $gte: range.from, $lte: range.to } } },
      {
        $group: {
          _id: "$newsId",
          totalEngagements: { $sum: 1 },
          reads: { $sum: { $cond: [{ $eq: ["$action", "read"] }, 1, 0] } },
          likes: { $sum: { $cond: [{ $eq: ["$action", "like"] }, 1, 0] } },
          bookmarks: { $sum: { $cond: [{ $eq: ["$action", "bookmark"] }, 1, 0] } },
          shares: { $sum: { $cond: [{ $eq: ["$action", "share"] }, 1, 0] } },
          uniqueUsers: { $addToSet: "$userId" }
        }
      },
      {
        $lookup: {
          from: "news",
          localField: "_id",
          foreignField: "newsId",
          as: "article"
        }
      },
      { $unwind: { path: "$article", preserveNullAndEmptyArrays: false } },
      {
        $project: {
          _id: 0,
          newsId: "$_id",
          title: "$article.title",
          source: "$article.source",
          category: "$article.category",
          language: "$article.language",
          totalEngagements: 1,
          reads: 1,
          likes: 1,
          bookmarks: 1,
          shares: 1,
          uniqueReaders: { $size: "$uniqueUsers" }
        }
      },
      { $sort: { totalEngagements: -1, reads: -1 } },
      { $limit: topN }
    ]),

    Interaction.aggregate([
      { $match: { timestamp: { $gte: range.from, $lte: range.to } } },
      {
        $lookup: {
          from: "news",
          localField: "newsId",
          foreignField: "newsId",
          as: "article"
        }
      },
      { $unwind: "$article" },
      {
        $group: {
          _id: "$article.source",
          engagements: { $sum: 1 },
          uniqueUsers: { $addToSet: "$userId" },
          articles: { $addToSet: "$newsId" }
        }
      },
      {
        $project: {
          _id: 0,
          publisher: "$_id",
          engagements: 1,
          uniqueReaders: { $size: "$uniqueUsers" },
          engagedArticles: { $size: "$articles" }
        }
      },
      { $sort: { engagements: -1 } },
      { $limit: topN }
    ]),

    News.aggregate([
      {
        $match: {
          "takedown.status": { $ne: "unpublished" },
          publishedAt: { $gte: range.from, $lte: range.to }
        }
      },
      {
        $project: {
          topicList: {
            $cond: [
              { $gt: [{ $size: { $ifNull: ["$topics", []] } }, 0] },
              "$topics",
              ["$category"]
            ]
          }
        }
      },
      { $unwind: "$topicList" },
      {
        $group: {
          _id: "$topicList",
          articleCount: { $sum: 1 }
        }
      },
      { $project: { _id: 0, topic: "$_id", articleCount: 1 } },
      { $sort: { articleCount: -1 } },
      { $limit: topN }
    ])
  ]);

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    topArticles,
    topPublishers,
    topTopics
  };
}

/**
 * Language split, region split (state/city), and session length analytics via MongoDB aggregation.
 */
export async function getSegmentsAndSessions({ from, to } = {}) {
  const range = parseDateRange({ from, to, defaultDays: 30 });

  const [languageSplit, regionSplit, sessionDocs] = await Promise.all([
    News.aggregate([
      {
        $match: {
          "takedown.status": { $ne: "unpublished" },
          publishedAt: { $gte: range.from, $lte: range.to }
        }
      },
      {
        $group: {
          _id: { $ifNull: ["$language", "en"] },
          count: { $sum: 1 }
        }
      },
      { $project: { _id: 0, language: "$_id", count: 1 } },
      { $sort: { count: -1 } }
    ]),

    News.aggregate([
      {
        $match: {
          "takedown.status": { $ne: "unpublished" },
          publishedAt: { $gte: range.from, $lte: range.to }
        }
      },
      {
        $group: {
          _id: {
            $cond: [
              { $and: [{ $ne: ["$geo.state", ""] }, { $ne: ["$geo.state", null] }] },
              "$geo.state",
              "National / Global"
            ]
          },
          count: { $sum: 1 },
          cities: { $addToSet: "$geo.city" }
        }
      },
      {
        $project: {
          _id: 0,
          region: "$_id",
          count: 1,
          cities: {
            $filter: {
              input: "$cities",
              as: "c",
              cond: { $and: [{ $ne: ["$$c", ""] }, { $ne: ["$$c", null] }] }
            }
          }
        }
      },
      { $sort: { count: -1 } },
      { $limit: 12 }
    ]),

    Interaction.aggregate([
      { $match: { timestamp: { $gte: range.from, $lte: range.to } } },
      {
        $group: {
          _id: {
            userId: "$userId",
            day: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp" } }
          },
          explicitSeconds: {
            $sum: {
              $add: [
                { $ifNull: ["$durationSeconds", 0] },
                { $ifNull: ["$ttsSeconds", 0] }
              ]
            }
          },
          eventCount: { $sum: 1 },
          firstAt: { $min: "$timestamp" },
          lastAt: { $max: "$timestamp" }
        }
      },
      {
        $project: {
          _id: 0,
          sessionSeconds: {
            $cond: [
              { $gt: ["$explicitSeconds", 0] },
              "$explicitSeconds",
              {
                $max: [
                  30,
                  {
                    $min: [
                      1800,
                      {
                        $divide: [{ $subtract: ["$lastAt", "$firstAt"] }, 1000]
                      }
                    ]
                  }
                ]
              }
            ]
          },
          eventCount: 1
        }
      },
      { $sort: { sessionSeconds: 1 } }
    ])
  ]);

  const durations = sessionDocs.map(d => Math.round(d.sessionSeconds || 0));
  const totalSessions = durations.length;
  const avgSeconds = totalSessions
    ? Math.round(durations.reduce((s, v) => s + v, 0) / totalSessions)
    : 0;
  const medianSeconds = totalSessions ? durations[Math.floor(totalSessions / 2)] : 0;
  const p90Seconds = totalSessions
    ? durations[Math.min(totalSessions - 1, Math.floor(totalSessions * 0.9))]
    : 0;

  const buckets = { under1m: 0, oneTo3m: 0, threeTo10m: 0, over10m: 0 };
  for (const sec of durations) {
    if (sec < 60) buckets.under1m += 1;
    else if (sec < 180) buckets.oneTo3m += 1;
    else if (sec < 600) buckets.threeTo10m += 1;
    else buckets.over10m += 1;
  }

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    languageSplit,
    regionSplit,
    sessionLength: {
      totalSessions,
      avgSeconds,
      medianSeconds,
      p90Seconds,
      buckets
    }
  };
}

/**
 * Engagement conversion funnel: view -> summary -> read -> share
 * Computed via MongoDB aggregation over distinct (userId, newsId) journeys.
 */
export async function getEngagementFunnel({ from, to } = {}) {
  const range = parseDateRange({ from, to, defaultDays: 30 });

  const [funnelDoc] = await Interaction.aggregate([
    { $match: { timestamp: { $gte: range.from, $lte: range.to } } },
    {
      $group: {
        _id: { userId: "$userId", newsId: "$newsId" },
        actions: { $addToSet: "$action" }
      }
    },
    {
      $project: {
        hasView: {
          $gt: [
            {
              $size: {
                $setIntersection: [
                  "$actions",
                  ["view", "summary", "read", "dwell", "scroll", "tts_listen", "like", "bookmark", "share"]
                ]
              }
            },
            0
          ]
        },
        hasSummary: {
          $gt: [
            {
              $size: {
                $setIntersection: [
                  "$actions",
                  ["summary", "read", "dwell", "tts_listen", "like", "bookmark", "share"]
                ]
              }
            },
            0
          ]
        },
        hasRead: {
          $gt: [
            {
              $size: {
                $setIntersection: ["$actions", ["read", "tts_listen", "like", "bookmark", "share"]]
              }
            },
            0
          ]
        },
        hasShare: {
          $in: ["share", "$actions"]
        }
      }
    },
    {
      $group: {
        _id: null,
        view: { $sum: { $cond: ["$hasView", 1, 0] } },
        summary: { $sum: { $cond: ["$hasSummary", 1, 0] } },
        read: { $sum: { $cond: ["$hasRead", 1, 0] } },
        share: { $sum: { $cond: ["$hasShare", 1, 0] } }
      }
    }
  ]);

  const view = funnelDoc?.view || 0;
  const summary = funnelDoc?.summary || 0;
  const read = funnelDoc?.read || 0;
  const share = funnelDoc?.share || 0;

  const pct = (part, whole) => (whole > 0 ? Number(((part / whole) * 100).toFixed(1)) : 0);

  return {
    range: { from: range.from.toISOString(), to: range.to.toISOString() },
    stages: [
      { stage: "view", label: "View", count: view, conversionFromStartPct: view > 0 ? 100 : 0, stepConversionPct: 100 },
      { stage: "summary", label: "Summary", count: summary, conversionFromStartPct: pct(summary, view), stepConversionPct: pct(summary, view) },
      { stage: "read", label: "Read", count: read, conversionFromStartPct: pct(read, view), stepConversionPct: pct(read, summary) },
      { stage: "share", label: "Share", count: share, conversionFromStartPct: pct(share, view), stepConversionPct: pct(share, read) }
    ]
  };
}

export async function getFullAdminAnalytics({ from, to, weeks = 6, limit = 10 } = {}) {
  const [activeUsers, cohorts, topContent, segments, funnel] = await Promise.all([
    getActiveUsersMetrics({ from, to }),
    getRetentionCohorts({ weeks }),
    getTopContentMetrics({ from, to, limit }),
    getSegmentsAndSessions({ from, to }),
    getEngagementFunnel({ from, to })
  ]);

  return {
    generatedAt: new Date().toISOString(),
    range: activeUsers.range,
    activeUsers,
    cohorts,
    topContent,
    segments,
    funnel
  };
}

function escapeCsvCell(val) {
  let str = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replaceAll('"', '""')}"`;
}

export function exportAdminAnalyticsCsv(analytics) {
  const rows = [["section", "metric_or_label", "value_1", "value_2", "value_3"].join(",")];
  const pushRow = (...cols) => rows.push(cols.map(escapeCsvCell).join(","));

  const au = analytics?.activeUsers || {};
  pushRow("active_users", "DAU", au.dau || 0, "", "");
  pushRow("active_users", "WAU", au.wau || 0, "", "");
  pushRow("active_users", "MAU", au.mau || 0, "", "");
  pushRow("active_users", "Stickiness %", au.stickinessPct || 0, "", "");

  for (const d of au.dailySeries || []) {
    pushRow("daily_trend", d.date, d.dau, d.events, "");
  }

  for (const s of analytics?.funnel?.stages || []) {
    pushRow("funnel", s.label, s.count, `${s.conversionFromStartPct}%`, `${s.stepConversionPct}%`);
  }

  const sess = analytics?.segments?.sessionLength || {};
  pushRow("session_length", "avg_seconds", sess.avgSeconds || 0, "median_seconds", sess.medianSeconds || 0);

  for (const l of analytics?.segments?.languageSplit || []) {
    pushRow("language_split", l.language, l.count, "", "");
  }

  for (const r of analytics?.segments?.regionSplit || []) {
    pushRow("region_split", r.region, r.count, (r.cities || []).join("; "), "");
  }

  for (const a of analytics?.topContent?.topArticles || []) {
    pushRow("top_articles", a.title, a.source, a.totalEngagements, a.reads);
  }

  for (const p of analytics?.topContent?.topPublishers || []) {
    pushRow("top_publishers", p.publisher, p.engagements, p.uniqueReaders, "");
  }

  for (const t of analytics?.topContent?.topTopics || []) {
    pushRow("top_topics", t.topic, t.articleCount, "", "");
  }

  for (const c of analytics?.cohorts || []) {
    pushRow("retention_cohort", c.cohortWeek, c.cohortSize, `W1:${c.retention.week1}%`, `W4:${c.retention.week4}%`);
  }

  return rows.join("\n");
}
