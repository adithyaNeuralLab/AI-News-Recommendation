import mongoose from "mongoose";

const userSchema = new mongoose.Schema(
  {
    userId: { type: String, unique: true, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 160 },
    role: { type: String, enum: ["reader", "editor", "admin"], default: "reader" },
    passwordHash: { type: String, default: "" },
    passwordSalt: { type: String, default: "" },
    emailVerified: { type: Boolean, default: true },
    verificationToken: { type: String, default: "" },
    resetToken: { type: String, default: "" },
    resetTokenExpires: { type: Date, default: null },
    twoFactor: {
      enabled: { type: Boolean, default: false },
      secret: { type: String, default: "" },
      pendingSecret: { type: String, default: "" },
      backupCodes: {
        type: [
          {
            hash: { type: String, required: true },
            usedAt: { type: Date, default: null }
          }
        ],
        default: []
      },
      enabledAt: { type: Date, default: null }
    },
    oauthAccounts: {
      type: [
        {
          provider: { type: String, enum: ["google", "github"], required: true },
          providerId: { type: String, required: true },
          email: { type: String, default: "" },
          linkedAt: { type: Date, default: Date.now }
        }
      ],
      default: []
    },
    passkeys: {
      type: [
        {
          credentialId: { type: String, required: true },
          publicKey: { type: String, required: true },
          counter: { type: Number, default: 0 },
          transports: { type: [String], default: [] },
          deviceLabel: { type: String, default: "Passkey Device", maxlength: 120 },
          createdAt: { type: Date, default: Date.now },
          lastUsedAt: { type: Date, default: null }
        }
      ],
      default: []
    },
    security: {
      failedLoginAttempts: { type: Number, default: 0, min: 0 },
      lockoutUntil: { type: Date, default: null },
      lastFailedLoginAt: { type: Date, default: null },
      trustedDevices: {
        type: [
          {
            deviceHash: { type: String, required: true },
            label: { type: String, default: "Browser", maxlength: 120 },
            ip: { type: String, default: "", maxlength: 80 },
            userAgent: { type: String, default: "", maxlength: 300 },
            firstSeenAt: { type: Date, default: Date.now },
            lastSeenAt: { type: Date, default: Date.now },
            trusted: { type: Boolean, default: true }
          }
        ],
        default: []
      }
    },
    interests: { type: [String], default: [] },
    experimentGroup: { type: String, enum: ["A", "B", "C"], default: "C" },
    interestProfile: {
      vector: { type: [Number], default: [] },
      totalWeight: { type: Number, default: 0 },
      signalCount: { type: Number, default: 0 },
      halfLifeDays: { type: Number, default: 14 },
      lastUpdatedAt: { type: Date, default: null },
      topAnchorArticles: {
        type: [
          {
            newsId: { type: String, default: "" },
            title: { type: String, default: "" },
            weight: { type: Number, default: 1 },
            updatedAt: { type: Date, default: Date.now }
          }
        ],
        default: []
      }
    },
    onboarding: {
      completed: { type: Boolean, default: false },
      completedAt: { type: Date, default: null },
      swipesCount: { type: Number, default: 0 }
    },
    preferences: {
      preferredPublishers: { type: [String], default: [] },
      blockedPublishers: { type: [String], default: [] },
      blockedTopics: { type: [String], default: [] },
      preferredLanguage: { type: String, default: "en" },
      readingLanguages: { type: [String], default: [] },
      explorationWeight: { type: Number, default: 0.3, min: 0, max: 1 },
      dailyGoalArticles: { type: Number, default: 3, min: 1, max: 50 },
      dailyGoalMinutes: { type: Number, default: 10, min: 1, max: 300 },
      digestSchedule: { type: String, enum: ["morning", "evening", "both", "off"], default: "both" },
      breakingAlerts: { type: Boolean, default: true },
      notifications: {
        channels: {
          inApp: {
            breaking: { type: Boolean, default: true },
            digest: { type: Boolean, default: true },
            replies: { type: Boolean, default: true },
            followed: { type: Boolean, default: true }
          },
          push: {
            breaking: { type: Boolean, default: true },
            digest: { type: Boolean, default: false },
            replies: { type: Boolean, default: true },
            followed: { type: Boolean, default: true }
          },
          email: {
            breaking: { type: Boolean, default: false },
            digest: { type: Boolean, default: true },
            replies: { type: Boolean, default: false },
            followed: { type: Boolean, default: false }
          },
          telegram: {
            breaking: { type: Boolean, default: true },
            digest: { type: Boolean, default: true },
            replies: { type: Boolean, default: false },
            followed: { type: Boolean, default: true }
          }
        },
        quietHours: {
          enabled: { type: Boolean, default: false },
          startHour: { type: Number, default: 22, min: 0, max: 23 },
          endHour: { type: Number, default: 7, min: 0, max: 23 },
          timezone: { type: String, default: "Asia/Kolkata", trim: true, maxlength: 64 }
        },
        maxPerDay: { type: Number, default: 10, min: 1, max: 100 },
        telegram: {
          chatId: { type: String, default: "", trim: true, maxlength: 64 },
          username: { type: String, default: "", trim: true, maxlength: 80 },
          linkedAt: { type: Date, default: null }
        }
      },
      location: {
        country: { type: String, default: "India", trim: true, maxlength: 80 },
        state: { type: String, default: "", trim: true, maxlength: 80 },
        city: { type: String, default: "", trim: true, maxlength: 80 }
      }
    },
    gamification: {
      xp: { type: Number, default: 0 },
      weeklyXp: { type: Number, default: 0 },
      weeklyResetKey: { type: String, default: "" },
      streakDays: { type: Number, default: 1 },
      lastActiveDate: { type: String, default: "" },
      totalReadSeconds: { type: Number, default: 0 },
      badges: { type: [String], default: [] },
      leagueTier: {
        type: String,
        enum: ["Bronze", "Silver", "Gold", "Platinum"],
        default: "Bronze"
      },
      leagueOptIn: { type: Boolean, default: false, index: true },
      displayAlias: { type: String, default: "", trim: true, maxlength: 48 }
    },
    moderation: {
      shadowBanned: { type: Boolean, default: false, index: true },
      shadowBanReason: { type: String, default: "", maxlength: 300 },
      shadowBannedAt: { type: Date, default: null },
      shadowBannedBy: { type: String, default: "", maxlength: 64 }
    }
  },
  { timestamps: true }
);

export default mongoose.model("User", userSchema);
