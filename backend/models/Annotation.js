import mongoose from "mongoose";

export const ANNOTATION_COLORS = ["yellow", "green", "blue", "pink", "purple"];

const annotationSchema = new mongoose.Schema(
  {
    annotationId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, trim: true, index: true },
    newsId: { type: String, required: true, trim: true, index: true },
    range: {
      startOffset: { type: Number, default: 0, min: 0 },
      endOffset: { type: Number, default: 0, min: 0 },
      paragraphIndex: { type: Number, default: 0, min: 0 }
    },
    quote: { type: String, required: true, trim: true, minlength: 1, maxlength: 2000 },
    note: { type: String, default: "", trim: true, maxlength: 2000 },
    color: {
      type: String,
      enum: ANNOTATION_COLORS,
      default: "yellow"
    }
  },
  { collection: "Annotations", timestamps: true, versionKey: false }
);

annotationSchema.index({ userId: 1, newsId: 1, createdAt: -1 });

export default mongoose.model("Annotation", annotationSchema);
