import { Router } from "express";
import {
  confirmPasswordReset,
  deleteAccount,
  exportData,
  getMe,
  listSessions,
  login,
  logout,
  register,
  requestPasswordReset,
  revokeSession,
  verifyEmail
} from "../controllers/authController.js";

const router = Router();

router.post("/register", register);
router.post("/login", login);
router.post("/logout", logout);
router.get("/me", getMe);
router.post("/verify-email", verifyEmail);
router.post("/password-reset/request", requestPasswordReset);
router.post("/password-reset/confirm", confirmPasswordReset);
router.get("/sessions", listSessions);
router.delete("/sessions/:sessionId", revokeSession);
router.get("/export", exportData);
router.delete("/account", deleteAccount);

export default router;
