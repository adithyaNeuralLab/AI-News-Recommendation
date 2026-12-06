import mongoose from "mongoose";

const newsSchema = new mongoose.Schema(
  {
    newsId: { type: String, unique: true, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 300 },
    description: { type: String, default: "", trim: true, maxlength: 2000 },
    category: { type: String, default: "General", index: true },
    source: { type: String, default: "Unknown", trim: true, maxlength: 120 },
    url: { type: String, default: "#", trim: true, maxlength: 1000 },
    keywords: { type: [String], default: [] },
    readingTimeMinutes: { type: Number, default: 1, min: 1 },
    sentiment: {
      type: String,
      enum: ["Positive", "Neutral", "Analytical"],
      default: "Neutral"
    },
    publishedAt: { type: Date, default: Date.now, index: true }
  },
  { timestamps: true }
);

export default mongoose.model("News", newsSchema);
