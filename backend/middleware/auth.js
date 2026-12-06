import User from "../models/User.js";
import { getSessionFromRequest } from "../services/authService.js";
import { isValidId, sanitizeString } from "./validate.js";

/**
 * Attach authenticated session user if present; otherwise allow optional X-Demo-User / query context.
 */
export async function attachAuthContext(req, _res, next) {
  try {
    const auth = await getSessionFromRequest(req);
    if (auth) {
      req.authUser = auth.user;
      req.authSession = auth.session;
    }
  } catch {
    // Non-blocking
  }
  next();
}

/**
 * Require a valid authenticated session cookie.
 */
export function requireAuth(req, res, next) {
  if (!req.authUser) {
    return res.status(401).json({ message: "Authentication required. Sign in via Account & Privacy." });
  }
  return next();
}

/**
 * Enforce Role-Based Access Control (supports signed-in session OR active demo admin/editor profile when acting locally).
 */
export function requireRole(...allowedRoles) {
  return async function roleGuard(req, res, next) {
    if (req.authUser) {
      if (allowedRoles.includes(req.authUser.role)) return next();
      return res.status(403).json({ message: "Insufficient permissions for this role" });
    }

    const demoUserId = sanitizeString(req.query.actorUserId || req.body?.actorUserId || "", 64);
    if (isValidId(demoUserId)) {
      const user = await User.findOne({ userId: demoUserId }).lean();
      if (user && allowedRoles.includes(user.role)) {
        req.authUser = user;
        return next();
      }
    }

    return res.status(403).json({ message: "Editor or Admin role required" });
  };
}
