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
const staff = requireRole("RECEPTIONIST", "ADMIN", "DOCTOR");

router.use(requireAuth);
router.get("/", frontDesk, patientController.list);
router.get("/doctors", patientController.doctors);
router.post("/", frontDesk, validate(createPatientSchema), patientController.create);
router.patch("/:id", staff, ownPatient, validate(updatePatientSchema), patientController.update);
router.patch("/:id/queue", staff, ownPatient, validate(setQueueStatusSchema), patientController.setQueueStatus);
router.delete("/:id", requireRole("ADMIN"), patientController.remove);
router.get("/fees", frontDesk, patientController.listFees);
router.post("/fees", frontDesk, validate(collectFeeSchema), patientController.collectFee);

module.exports = router;