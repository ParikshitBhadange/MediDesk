const { Router } = require("express");
const adminController = require("../controllers/admin.controller");
const { requireAuth } = require("../middleware/auth");
const { requireRole } = require("../middleware/role");
const { prisma } = require("../config/db");
const { ApiError } = require("../utils/ApiError");
const { asyncHandler } = require("../utils/asyncHandler");
const { hashPassword } = require("../utils/hashPassword");
const { logAction } = require("../services/audit.service");

const router = Router();
const ROLES = ["ADMIN", "DOCTOR", "RECEPTIONIST"];
const SAFE = { id: true, name: true, email: true, role: true, specialty: true };

router.use(requireAuth, requireRole("ADMIN"));

router.get("/stats", adminController.stats);
router.get("/staff", adminController.staff);
router.post("/assign-role", adminController.assignRole);
router.get("/audit-logs", adminController.auditLogs);

function check(condition, message) {
  if (!condition) throw new ApiError(400, message);
}
const record = (req, action, entityId) => logAction({ userId: req.user.id, action, entity: "User", entityId });

router.post("/users", asyncHandler(async (req, res) => {
  const { name = "", email = "", password = "", role, specialty } = req.body;
  check(name.trim().length >= 2, "Name is required");
  check(/^\S+@\S+\.\S+$/.test(email.trim()), "A valid email is required");
  check(password.length >= 8, "Password needs at least 8 characters");
  check(ROLES.includes(role), "Invalid role");
  const address = email.trim().toLowerCase();
  check(!(await prisma.user.findUnique({ where: { email: address } })), "That email is already registered");
  const user = await prisma.user.create({
    data: { name: name.trim(), email: address, password: await hashPassword(password), role, specialty: specialty?.trim() || null },
    select: SAFE,
  });
  await record(req, "CREATE_USER", user.id);
  res.status(201).json({ success: true, data: user });
}));

router.patch("/users/:id", asyncHandler(async (req, res) => {
  const { role, password } = req.body;
  const data = {};
  if (role !== undefined) {
    check(ROLES.includes(role), "Invalid role");
    check(req.params.id !== req.user.id, "You cannot change your own role");
    data.role = role;
  }
  if (password !== undefined) {
    check(String(password).length >= 8, "Password needs at least 8 characters");
    data.password = await hashPassword(String(password));
  }
  const user = await prisma.user.update({ where: { id: req.params.id }, data, select: SAFE });
  await record(req, "UPDATE_USER", user.id);
  res.json({ success: true, data: user });
}));

router.delete("/users/:id", asyncHandler(async (req, res) => {
  check(req.params.id !== req.user.id, "You cannot delete your own account");
  await prisma.user.delete({ where: { id: req.params.id } });
  await record(req, "DELETE_USER", req.params.id);
  res.status(204).end();
}));

router.delete("/audit-logs", asyncHandler(async (req, res) => {
  const { ids, all } = req.body || {};
  check(all === true || (Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === "string")), "Select entries to delete");
  const { count } = await prisma.auditLog.deleteMany({ where: all === true ? {} : { id: { in: ids } } });
  await logAction({ userId: req.user.id, action: "DELETE_AUDIT_LOGS", entity: "AuditLog", details: { count } });
  res.json({ success: true, data: { count } });
}));


module.exports = router;