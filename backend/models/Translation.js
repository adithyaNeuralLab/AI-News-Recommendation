import mongoose from "mongoose";

const translationSchema = new mongoose.Schema(
  {
    articleId: { type: String, required: true, trim: true, maxlength: 80, index: true },
    lang: {
      type: String,
      enum: ["en", "kn", "hi", "ta", "te", "mr", "bn"],
      required: true,
      index: true
    },
    summaryLevel: { type: String, default: "medium", trim: true, maxlength: 24 },
    title: { type: String, default: "", trim: true },
    text: { type: String, required: true },
    category: { type: String, default: "", trim: true },
    provider: { type: String, default: "local-glossary", trim: true, maxlength: 40 },
    createdAt: { type: Date, default: Date.now }
  },
  {
    timestamps: false,
    collection: "Translations"
  }
);

translationSchema.index({ articleId: 1, lang: 1, summaryLevel: 1 }, { unique: true });

export default mongoose.model("Translation", translationSchema);
