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
    interests: { type: [String], default: [] },
    experimentGroup: { type: String, enum: ["A", "B"], default: "B" },
    preferences: {
      preferredPublishers: { type: [String], default: [] },
      blockedPublishers: { type: [String], default: [] },
      blockedTopics: { type: [String], default: [] },
      preferredLanguage: { type: String, default: "en" },
      readingLanguages: { type: [String], default: [] },
      dailyGoalArticles: { type: Number, default: 3, min: 1, max: 50 },
      dailyGoalMinutes: { type: Number, default: 10, min: 1, max: 300 },
      digestSchedule: { type: String, enum: ["morning", "evening", "both", "off"], default: "both" },
      breakingAlerts: { type: Boolean, default: true },
      location: {
        country: { type: String, default: "India", trim: true, maxlength: 80 },
        state: { type: String, default: "", trim: true, maxlength: 80 },
        city: { type: String, default: "", trim: true, maxlength: 80 }
      }
    },
    gamification: {
      xp: { type: Number, default: 0 },
      streakDays: { type: Number, default: 1 },
      lastActiveDate: { type: String, default: "" },
      totalReadSeconds: { type: Number, default: 0 },
      badges: { type: [String], default: [] }
    }
  },
  { timestamps: true }
);

export default mongoose.model("User", userSchema);
