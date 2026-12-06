import mongoose from "mongoose";

/**
 * Connect to MongoDB with bounded server selection timeout.
 */
export async function connectDB(uri) {
  const targetUri = uri || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/news_recommendation";
  await mongoose.connect(targetUri, {
    serverSelectionTimeoutMS: 5000
  });
  console.log("MongoDB connected:", mongoose.connection.name);
}

/**
 * Gracefully close the active MongoDB connection.
 */
export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}
