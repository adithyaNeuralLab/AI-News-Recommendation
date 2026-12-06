import { Router } from "express";
import {
  createUser,
  getUser,
  getUsers,
  updateUser
} from "../controllers/userController.js";

const router = Router();

router.get("/", getUsers);
router.get("/:userId", getUser);
router.post("/", createUser);
router.patch("/:userId", updateUser);

export default router;
