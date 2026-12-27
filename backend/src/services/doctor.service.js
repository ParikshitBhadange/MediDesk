const aiService = require("./ai.service");
const { normalizeName, normalizePhone, phoneVariants, samePerson } = require("../utils/normalize");
const { prisma } = require("../config/db");
const { ApiError } = require("../utils/ApiError");
const { getDayRange } = require("../utils/dateRange");

// Doctor's queue: only patients routed to them TODAY (IST calendar day) AND
// explicitly ticked "sent to doctor" by reception (queuedAt is set). Without
// the day filter, every patient ever assigned to this doctor would resurface
// forever; without the queuedAt filter, patients would show up the instant
// they're registered instead of when reception actually sends them in.
//
// Ordered by queuedAt (not createdAt) so the queue is First In First Out
// based on when each patient was ticked into the queue — a patient
// registered earlier but ticked later falls behind one registered later
// but ticked first.
async function getQueue(doctorId) {
  const { start, end } = getDayRange();
  return prisma.patient.findMany({
    where: { doctorId, queuedAt: { not: null }, createdAt: { gte: start, lt: end } },
    orderBy: { queuedAt: "asc" },
    select: { id: true, name: true, contact: true, description: true, conditionLevel: true, createdAt: true, queuedAt: true },
  });
}

async function getOrCreateTodayConsultation(patientId, doctorId, role) {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new ApiError(404, "Patient not found");
  if (role !== "ADMIN" && patient.doctorId !== doctorId) {
    throw new ApiError(403, "This patient is not assigned to you");
  }

  const { start, end } = getDayRange();

  const existing = await prisma.consultation.findFirst({
    // Registering again starts a new visit (patient.createdAt is reset), so an earlier
    // record from the same day stays in history and the new form opens empty.
    where: { patientId, createdAt: { gte: patient.createdAt > start ? patient.createdAt : start, lt: end } },
    orderBy: { createdAt: "desc" },
  });
  if (existing) return existing;

  return prisma.consultation.create({ data: { patientId, doctorId } });
}

async function updateConsultation(id, data) {
  const consultation = await prisma.consultation.findUnique({ where: { id } });
  if (!consultation) throw new ApiError(404, "Consultation not found");
  const [updated] = await prisma.$transaction([
    prisma.consultation.update({ where: { id }, data }),
    prisma.patient.update({ where: { id: consultation.patientId }, data: { seenAt: new Date() } }),
  ]);
  return updated;
}

async function getPrescriptionItems(consultationId) {
  const prescription = await prisma.prescription.findFirst({ where: { consultationId } });
  if (!prescription) return [];
  return prisma.prescriptionItem.findMany({
    where: { prescriptionId: prescription.id },
    orderBy: { sequence: "asc" },
  });
}

const { withLock } = require("../utils/lock");

function addPrescriptionItem(consultationId, patientId, doctorId, item) {
  return withLock(`rx:${consultationId}`, () => saveItem(consultationId, patientId, doctorId, item));
}

async function saveItem(consultationId, patientId, doctorId, item) {
  let prescription = await prisma.prescription.findFirst({ where: { consultationId } });
  if (!prescription) {
    prescription = await prisma.prescription.create({
      data: { consultationId, patientId, doctorId },
    });
  }

  const count = await prisma.prescriptionItem.count({ where: { prescriptionId: prescription.id } });
  const { medicine, dosage, frequency, duration, instructions } = item;

  return prisma.prescriptionItem.create({
    data: { prescriptionId: prescription.id, sequence: count + 1, medicine, dosage, frequency, duration, instructions },
  });
}

async function removePrescriptionItem(id) {
  const item = await prisma.prescriptionItem.findUnique({ where: { id } });
  if (!item) throw new ApiError(404, "Prescription item not found");
  await prisma.prescriptionItem.delete({ where: { id } });
}

function treatedByCondition(doctorId, role) {
  if (role === "ADMIN") return {};
  return { OR: [{ doctorId }, { consultations: { some: { doctorId } } }] };
}

async function getPreviousConsultations(patientId, doctorId, role) {
  if (role !== "ADMIN") {
    const treated = await prisma.patient.findFirst({
      where: { id: patientId, ...treatedByCondition(doctorId, role) },
      select: { id: true },
    });
    if (!treated) throw new ApiError(403, "You have not treated this patient");
  }

  return prisma.consultation.findMany({
    where: { patientId },
    orderBy: { createdAt: "desc" },
    include: {
      prescriptions: {
        include: {
          items: {
            select: { medicine: true, dosage: true, frequency: true, duration: true, instructions: true, sequence: true },
            orderBy: { sequence: "asc" },
          },
        },
      },
    },
  });
}

// AI recap of this doctor's last 5 earlier visits. Returns null on a first visit.
async function getRevisitSummary(patientId, doctorId) {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new ApiError(404, "Patient not found");

  // Older duplicate rows of the same person count as history too.
  const ids = [patient.id];
  const phone = normalizePhone(patient.contact);
  if (phone.length === 10) {
    const rows = await prisma.patient.findMany({ where: { contact: { in: phoneVariants(phone) } }, select: { id: true, name: true } });
    for (const row of rows) if (row.id !== patient.id && samePerson(row.name, patient.name)) ids.push(row.id);
  }

  const filled = ["disease", "symptoms", "cause", "condition", "additionalNote"].map((field) => ({ [field]: { not: "" } }));
  const consultations = await prisma.consultation.findMany({
    where: {
      patientId: { in: ids },
      doctorId,
      createdAt: { lt: patient.createdAt }, // today's visit is not history
      OR: [...filled, { prescriptions: { some: { items: { some: {} } } } }],
    },
    orderBy: { createdAt: "desc" },
    take: 5,
    select: {
      createdAt: true,
      disease: true,
      symptoms: true,
      cause: true,
      condition: true,
      additionalNote: true,
      prescriptions: {
        select: { items: { orderBy: { sequence: "asc" }, select: { medicine: true, dosage: true, frequency: true, duration: true } } },
      },
    },
  });
  if (!consultations.length) return null;
  return aiService.generatePatientSummary({ patient, consultations });
}

async function searchMyPatients(doctorId, query, role, page) {
  const number = Math.max(parseInt(page, 10) || 1, 1);
  const q = (query || "").trim();
  const digits = q.replace(/\D/g, "");
  const consultationFilter = role === "ADMIN" ? {} : { doctorId };

  const where = { ...treatedByCondition(doctorId, role) };
  if (q) {
    where.AND = [
      {
        OR: [
          { name: { contains: q } },
          ...(digits.length >= 3 ? [{ contact: { contains: digits } }] : []),
          { consultations: { some: { ...consultationFilter, disease: { contains: q } } } },
        ],
      },
    ];
  }

  return prisma.patient.findMany({
    where,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    // One extra row tells the screen whether there is a next page
    skip: (number - 1) * 10,
    take: 11,
    select: {
      id: true,
      name: true,
      contact: true,
      conditionLevel: true,
      createdAt: true,
      consultations: {
        where: consultationFilter,
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { disease: true, cause: true, symptoms: true, createdAt: true },
      },
    },
  });
}

// Permanently removes the patient with their visits, prescriptions, meetings and fees.
async function deleteMyPatient(patientId, doctorId, role) {
  if (role !== "ADMIN") {
    const shared = await prisma.patient.findFirst({
      where: {
        id: patientId,
        OR: [{ doctorId: { not: doctorId } }, { consultations: { some: { doctorId: { not: doctorId } } } }],
      },
      select: { id: true },
    });
    if (shared) throw new ApiError(403, "Another doctor also treats this patient. Ask an admin to delete the record.");
  }
  await prisma.patient.delete({ where: { id: patientId } });
}

async function getPatientForDoctor(patientId, doctorId, role) {
  const patient = await prisma.patient.findFirst({
    where: { id: patientId, ...treatedByCondition(doctorId, role) },
    select: { id: true, name: true, contact: true, description: true, conditionLevel: true, createdAt: true },
  });
  if (!patient) throw new ApiError(404, "Patient not found");
  return patient;
}

async function updatePatientBasics(patientId, data) {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new ApiError(404, "Patient not found");
  if (data.name) data.name = normalizeName(data.name);
  if (data.contact) data.contact = normalizePhone(data.contact) || data.contact;
  return prisma.patient.update({ where: { id: patientId }, data });
}

async function listDoctorMeetings(doctorId) {
  return prisma.meeting.findMany({
    where: { doctorId },
    orderBy: { scheduledAt: "asc" },
    include: { patient: { select: { name: true } } },
  });
}

async function scheduleMeeting({ patientId, doctorId, title, scheduledAt, consultationId }) {
  const patient = await prisma.patient.findUnique({ where: { id: patientId } });
  if (!patient) throw new ApiError(404, "Patient not found");
  if (!scheduledAt) throw new ApiError(400, "scheduledAt is required");

  return prisma.meeting.create({
    data: { patientId, doctorId, title: title || "Follow-up", scheduledAt: new Date(scheduledAt), consultationId },
  });
}

async function updateMeetingStatus(id, status) {
  const meeting = await prisma.meeting.findUnique({ where: { id } });
  if (!meeting) throw new ApiError(404, "Meeting not found");
  return prisma.meeting.update({ where: { id }, data: { status } });
}

module.exports = {
  getQueue,
  getOrCreateTodayConsultation,
  updateConsultation,
  getPrescriptionItems,
  addPrescriptionItem,
  removePrescriptionItem,
  getPreviousConsultations,
  searchMyPatients,
  getRevisitSummary,
  getPatientForDoctor,
  deleteMyPatient,
  updatePatientBasics,
  listDoctorMeetings,
  scheduleMeeting,
  updateMeetingStatus,
};