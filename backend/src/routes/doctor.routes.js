const { Router } = require("express");
const doctorController = require("../controllers/doctor.controller");
const { requireAuth } = require("../middleware/auth");
const { requireRole } = require("../middleware/role");
const { validate } = require("../middleware/validate");
const {
  updateConsultationSchema,
  addPrescriptionItemSchema,
  updatePatientByDoctorSchema,
  
} = require("../validations/doctor.validation");

const { owns } = require("../middleware/ownership");
const { prisma } = require("../config/db");
const { ApiError } = require("../utils/ApiError");
const { asyncHandler } = require("../utils/asyncHandler");

const param = (name) => (req) => req.params[name];
const patientFromConsultation = asyncHandler(async (req, _res, next) => {
  const c = await prisma.consultation.findUnique({ where: { id: req.params.consultationId } });
  if (!c) throw new ApiError(404, "Consultation not found");
  req.body.patientId = c.patientId;
  next();
});
const validStatus = (req, _res, next) =>
  ["PENDING", "COMPLETED", "CANCELLED"].includes(req.body.status) ? next() : next(new ApiError(400, "Invalid status"));



const router = Router();

router.use(requireAuth, requireRole("DOCTOR", "ADMIN"));

router.get("/queue", doctorController.queue);
router.get("/patients/search", doctorController.searchPatients);
router.get("/patients/:patientId/consultation", doctorController.getOrCreateConsultation);
router.get("/patients/:patientId/consultations", doctorController.previousConsultations);
router.get("/patients/:patientId/profile", doctorController.patientDetail);

router.get("/patients/:patientId/ai-summary", doctorController.aiSummary);
router.patch("/patients/:patientId", owns("patient", param("patientId")), validate(updatePatientByDoctorSchema), doctorController.updatePatient);

router.patch("/consultations/:id", owns("consultation", param("id")), validate(updateConsultationSchema), doctorController.updateConsultation);
router.get("/consultations/:consultationId/items", owns("consultation", param("consultationId")), doctorController.prescriptionItems);
router.post("/consultations/:consultationId/items", owns("consultation", param("consultationId")), validate(addPrescriptionItemSchema), patientFromConsultation, doctorController.addPrescriptionItem);
router.delete("/items/:id", owns("item", param("id")), doctorController.removePrescriptionItem);
router.get("/meetings", doctorController.meetings);
router.post("/meetings", owns("patient", (req) => req.body.patientId), doctorController.scheduleMeeting);
router.patch("/meetings/:id/status", owns("meeting", param("id")), validStatus, doctorController.updateMeetingStatus);

module.exports = router;