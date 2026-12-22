import mongoose from "mongoose";

const collectionItemSchema = new mongoose.Schema(
  {
    newsId: { type: String, required: true, trim: true },
    order: { type: Number, default: 0, min: 0 },
    note: { type: String, default: "", trim: true, maxlength: 500 },
    addedAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const collectionSchema = new mongoose.Schema(
  {
    collectionId: { type: String, unique: true, required: true, index: true },
    userId: { type: String, required: true, trim: true, index: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
    description: { type: String, default: "", trim: true, maxlength: 500 },
    slug: { type: String, unique: true, sparse: true, trim: true, lowercase: true, index: true },
    isPublic: { type: Boolean, default: false, index: true },
    items: { type: [collectionItemSchema], default: [] }
  },
  { collection: "Collections", timestamps: true, versionKey: false }
);

collectionSchema.index({ userId: 1, updatedAt: -1 });

export default mongoose.model("Collection", collectionSchema);
