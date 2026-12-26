/**
 * Bulk-seeds patient data for load testing — separate from prisma/seed.js
 * (which stays lean for normal dev use) so this only runs when you actually
 * want to benchmark against realistic data volume.
 *
 * Usage:
 *   node prisma/seed-load.js                  // 2,000 patients (default)
 *   PATIENT_COUNT=10000 node prisma/seed-load.js
 *
 * Requires prisma/seed.js to have already been run at least once (this
 * script looks up the seeded doctor/receptionist by email rather than
 * creating them).
 */

require("dotenv").config();
const { PrismaClient } = require("@prisma/client");

const prisma = new PrismaClient();

const PATIENT_COUNT = Number(process.env.PATIENT_COUNT || 2000);
// How many of the seeded patients get queuedAt set, so GET /api/doctor/queue
// has real rows to return under load instead of an empty array. 100 is
// enough to see real query cost without making every load-test run wait on
// a doctor manually clearing an enormous queue afterwards.
const QUEUED_COUNT = Number(process.env.QUEUED_COUNT || 100);

async function main() {
  if (!/bench/.test(process.env.DATABASE_URL || "")) throw new Error("Use a bench database");

  const doctor = await prisma.user.findUnique({ where: { email: "doctor@medidesk.com" } });
  const receptionist = await prisma.user.findUnique({ where: { email: "reception@medidesk.com" } });

  if (!doctor || !receptionist) {
    console.error('Seeded doctor/receptionist not found — run "npm run seed" first.');
    process.exit(1);
  }

  const existingPatients = await prisma.patient.count();
  if (existingPatients < PATIENT_COUNT) {
    const levels = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
    const batchSize = 500;
    for (let i = existingPatients; i < PATIENT_COUNT; i += batchSize) {
      const batch = Array.from({ length: Math.min(batchSize, PATIENT_COUNT - i) }, (_, j) => ({
        name: `Load Test Patient ${i + j}`,
        contact: String(8000000000 + i + j),
        conditionLevel: levels[(i + j) % levels.length],
        createdById: receptionist.id,
        doctorId: doctor.id,
      }));
      await prisma.patient.createMany({ data: batch });
      console.log(`Seeded patients ${i + batch.length} / ${PATIENT_COUNT}`);
    }
  } else {
    console.log(`Patients table already has ${existingPatients} rows, skipping bulk seed.`);
  }

  // Mark a subset as "sent to doctor" so /api/doctor/queue has real rows.
  const alreadyQueued = await prisma.patient.count({ where: { doctorId: doctor.id, queuedAt: { not: null } } });
  if (alreadyQueued < QUEUED_COUNT) {
    const toQueue = await prisma.patient.findMany({
      where: { doctorId: doctor.id, queuedAt: null },
      take: QUEUED_COUNT - alreadyQueued,
      select: { id: true },
    });
    // Stagger the timestamps slightly so ordering by queuedAt is meaningful
    // rather than every row sharing the exact same millisecond.
    for (let i = 0; i < toQueue.length; i++) {
      await prisma.patient.update({
        where: { id: toQueue[i].id },
        data: { queuedAt: new Date(Date.now() - (toQueue.length - i) * 1000) },
      });
    }
    console.log(`Queued ${toQueue.length} patients for Dr. ${doctor.name} (doctorId=${doctor.id}).`);
  } else {
    console.log(`Already ${alreadyQueued} patients queued for this doctor, skipping.`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });