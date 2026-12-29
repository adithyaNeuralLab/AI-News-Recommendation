import mongoose from "mongoose";

const clusterExplainerSchema = new mongoose.Schema(
  {
    clusterId: { type: String, unique: true, required: true, index: true },
    title: { type: String, default: "", maxlength: 300 },
    articleCount: { type: Number, default: 0, min: 0 },
    articleIds: { type: [String], default: [] },
    background: { type: String, default: "", maxlength: 4000 },
    keyPlayers: {
      type: [
        {
          name: { type: String, required: true, maxlength: 120 },
          role: { type: String, default: "", maxlength: 200 }
        }
      ],
      default: []
    },
    timeline: {
      type: [
        {
          date: { type: String, default: "" },
          source: { type: String, default: "" },
          headline: { type: String, default: "" },
          newsId: { type: String, default: "" }
        }
      ],
      default: []
    },
    whatToWatchNext: { type: [String], default: [] },
    provider: { type: String, default: "local-explainer" },
    model: { type: String, default: "extractive-local" },
    generatedAt: { type: Date, default: Date.now }
  },
  { collection: "ClusterExplainers", timestamps: true }
);

export default mongoose.model("ClusterExplainer", clusterExplainerSchema);
