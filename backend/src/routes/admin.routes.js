const { Router } = require("express");
const adminController = require("../controllers/admin.controller");
const { requireAuth } = require("../middleware/auth");
const { requireRole } = require("../middleware/role");

const router = Router();

router.use(requireAuth, requireRole("ADMIN"));

router.get("/stats", adminController.stats);
router.get("/staff", adminController.staff);
router.post("/assign-role", adminController.assignRole);
router.get("/audit-logs", adminController.auditLogs);

const { prisma } = require("../config/db");
const { asyncHandler } = require("../utils/asyncHandler");

router.delete(
  "/audit-logs",
  asyncHandler(async (req, res) => {
    await prisma.$transaction([
      prisma.auditLog.deleteMany({}),
      prisma.auditLog.create({ data: { userId: req.user.id, action: "CLEAR_LOGS", entity: "AuditLog" } }),
    ]);
    res.json({ success: true });
  }),
);

module.exports = router;
