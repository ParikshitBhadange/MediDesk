const { Router } = require("express");
const patientController = require("../controllers/patient.controller");
const { requireAuth } = require("../middleware/auth");
const { requireRole } = require("../middleware/role");
const { validate } = require("../middleware/validate");
const {
  createPatientSchema,
  updatePatientSchema,
  setQueueStatusSchema,
  collectFeeSchema,
} = require("../validations/patient.validation");

const { owns } = require("../middleware/ownership");

const router = Router();
const ownPatient = owns("patient", (req) => req.params.id);
const frontDesk = requireRole("RECEPTIONIST", "ADMIN");

router.use(requireAuth);

router.get("/", frontDesk, patientController.list);
router.get("/doctors", patientController.doctors);
router.post("/", requireRole("RECEPTIONIST", "ADMIN"), validate(createPatientSchema), patientController.create);
router.patch("/:id", requireRole("RECEPTIONIST", "ADMIN", "DOCTOR"), ownPatient, validate(updatePatientSchema), patientController.update);
router.patch(
  "/:id/queue",
  requireRole("RECEPTIONIST", "ADMIN", "DOCTOR"),
  ownPatient,
  validate(setQueueStatusSchema),
  patientController.setQueueStatus,
);
router.delete("/:id", requireRole("ADMIN"), patientController.remove);

router.get("/fees", frontDesk, patientController.listFees);
router.post("/fees", requireRole("RECEPTIONIST", "ADMIN"), validate(collectFeeSchema), patientController.collectFee);

module.exports = router;