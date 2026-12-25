import { Router } from "express";
import User from "../models/User.js";
import { evaluateAllFlagsForUser } from "../services/featureFlagService.js";
import { isValidId, sanitizeString } from "../middleware/validate.js";

const router = Router();

router.get("/evaluate", async (req, res, next) => {
  try {
    let userId = req.authUser?.userId || sanitizeString(req.query?.userId || "", 64);
    let role = req.authUser?.role || "reader";

    if (!req.authUser && userId && isValidId(userId)) {
      const user = await User.findOne({ userId }).select("userId role").lean();
      if (user) {
        role = user.role || "reader";
      }
    }
    if (!userId) userId = "anonymous";

    const result = await evaluateAllFlagsForUser({ userId, role });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
});

export default router;
