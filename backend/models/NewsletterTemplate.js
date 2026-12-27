import mongoose from "mongoose";

const newsletterTemplateSchema = new mongoose.Schema(
  {
    templateId: { type: String, unique: true, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    subject: { type: String, required: true, trim: true, maxlength: 200 },
    introText: { type: String, default: "Here are the top AI-curated stories for your selected topics.", maxlength: 2000 },
    footerText: { type: String, default: "Curated by AI NewsHub Editorial Intelligence.", maxlength: 1000 },
    topics: { type: [String], default: ["Technology", "AI"] },
    updatedBy: { type: String, default: "admin", maxlength: 80 },
    stats: {
      sentCount: { type: Number, default: 0, min: 0 },
      opens: { type: Number, default: 0, min: 0 },
      clicks: { type: Number, default: 0, min: 0 },
      lastSentAt: { type: Date, default: null }
    }
  },
  { collection: "NewsletterTemplates", timestamps: true }
);

export default mongoose.model("NewsletterTemplate", newsletterTemplateSchema);
