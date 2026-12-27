const { normalizeName, normalizePhone, phoneVariants, samePerson } = require("../utils/normalize");
const { prisma } = require("../config/db");
const { ApiError } = require("../utils/ApiError");
const { getDayRange } = require("../utils/dateRange");

const DOCTOR_SELECT = { select: { id: true, name: true, specialty: true } };

async function listPatients({ conditionLevel, search, date, page, limit, lite }) {
  const where = {};
  if (conditionLevel && conditionLevel !== "all") where.conditionLevel = conditionLevel;
  if (search) where.name = { contains: search };
  if (date) {
    const { start, end } = getDayRange(date);
    where.createdAt = { gte: start, lt: end };
  }

  const include = { assignedDoctor: DOCTOR_SELECT };
  const oldestFirst = [{ createdAt: "asc" }, { id: "asc" }];

  if (lite) {
    return prisma.patient.findMany({ where, orderBy: oldestFirst, select: { id: true, name: true, contact: true, ...include } });
  }
  if (!page) return prisma.patient.findMany({ where, orderBy: oldestFirst, include });

  const size = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 100);
  const number = Math.max(parseInt(page, 10) || 1, 1);
  const [items, total, waiting, queue] = await Promise.all([
    prisma.patient.findMany({ where, include, orderBy: [{ seenAt: "asc" }, ...oldestFirst], skip: (number - 1) * size, take: size }),
    prisma.patient.count({ where }),
    prisma.patient.count({ where: { ...where, seenAt: null } }),
    prisma.patient.findMany({ where: { ...where, queuedAt: { not: null }, seenAt: null }, select: { id: true, queuedAt: true } }),
  ]);
  return { items, total, waiting, queue };
}


// One record per person: same phone (last 10 digits) and same name.

const { withLock } = require("../utils/lock");

const inFlight = new Map();

function createPatient(data, createdById) {
  const phone = normalizePhone(data.contact);
  const name = normalizeName(data.name).toLowerCase();
  const same = JSON.stringify([phone, name, data, createdById]);

  if (!inFlight.has(same)) {
    const job = withLock(`patient:${phone}:${name}`, () => saveRegistration(data, createdById))
      .catch((err) => {
        if (err.code === "P2003") throw new ApiError(400, "Selected doctor does not exist");
        throw err;
      })
      .finally(() => inFlight.delete(same));
    inFlight.set(same, job);
  }
  return inFlight.get(same);
}


async function saveRegistration(data, createdById) {
  const name = normalizeName(data.name);
  const contact = normalizePhone(data.contact);
  if (contact.length !== 10) throw new ApiError(400, "A 10-digit phone number is required");

  const matches = await prisma.patient.findMany({ where: { contact: { in: phoneVariants(contact) } }, orderBy: { createdAt: "asc" } });
  const existing = matches.find((p) => samePerson(p.name, name));
  if (existing) {
    return prisma.patient.update({
      where: { id: existing.id },
      data: {
        name,
        contact,
        description: data.description || existing.description,
        conditionLevel: data.conditionLevel,
        doctorId: data.doctorId || null,
        createdById,
        createdAt: new Date(),
        queuedAt: null,
        seenAt: null,
      },
      include: { assignedDoctor: DOCTOR_SELECT },
    });
  }

  return prisma.patient.create({
    data: {
      name,
      contact,
      description: data.description || null,
      conditionLevel: data.conditionLevel,
      doctorId: data.doctorId || null,
      createdById,
    },
    include: { assignedDoctor: DOCTOR_SELECT },
  });
}

async function updatePatient(id, data) {
  const patient = await prisma.patient.findUnique({ where: { id } });
  if (!patient) throw new ApiError(404, "Patient not found");

  if (data.name) data.name = normalizeName(data.name);
  if (data.contact) data.contact = normalizePhone(data.contact) || data.contact;

  return prisma.patient.update({
    where: { id },
    data,
    include: { assignedDoctor: DOCTOR_SELECT },
  });
}

// Ticking the "sent to doctor" checkbox stamps queuedAt with the current
// time; unticking (or the doctor clicking "Next patient") clears it back to
// null. Doctor.getQueue orders by this timestamp, so whoever gets ticked
// first is seen first (FIFO) — not whoever was registered first.
//
// A doctor may only dequeue/queue their own assigned patients — otherwise
// any signed-in doctor could clear an arbitrary patient's queue position by
// guessing/sending an id. Reception and admin are unrestricted.
async function setQueueStatus(id, queued, requestingUser) {
  const patient = await prisma.patient.findUnique({ where: { id } });
  if (!patient) throw new ApiError(404, "Patient not found");
  if (requestingUser?.role === "DOCTOR" && patient.doctorId !== requestingUser.id) {
    throw new ApiError(403, "This patient is not assigned to you");
  }

  return prisma.patient.update({
    where: { id },
    data: queued ? { queuedAt: new Date(), seenAt: null } : { queuedAt: null },
    include: { assignedDoctor: DOCTOR_SELECT },
  });
}

async function deletePatient(id) {
  const patient = await prisma.patient.findUnique({ where: { id } });
  if (!patient) throw new ApiError(404, "Patient not found");
  await prisma.patient.delete({ where: { id } });
}

async function listDoctors() {
  return prisma.user.findMany({
    where: { role: "DOCTOR" },
    select: { id: true, name: true, email: true, specialty: true },
    orderBy: { name: "asc" },
  });
}

async function collectFee(data, collectedById) {
  const patient = await prisma.patient.findUnique({ where: { id: data.patientId } });
  if (!patient) throw new ApiError(404, "Patient not found");

  return prisma.fee.create({
    data: {
      patientId: data.patientId,
      amount: data.amount,
      method: data.method,
      description: data.description || null,
      collectedById,
    },
    include: { patient: { select: { name: true } } },
  });
}

async function listFees() {
  return prisma.fee.findMany({
    orderBy: { createdAt: "desc" },
    include: { patient: { select: { name: true } } },
  });
}

module.exports = {
  listPatients,
  createPatient,
  updatePatient,
  setQueueStatus,
  deletePatient,
  listDoctors,
  collectFee,
  listFees,
};