-- DropIndex
DROP INDEX `patients_contact_idx` ON `patients`;

-- CreateIndex
CREATE INDEX `consultations_patientId_doctorId_createdAt_idx` ON `consultations`(`patientId`, `doctorId`, `createdAt`);

-- CreateIndex
CREATE INDEX `patients_contact_name_idx` ON `patients`(`contact`, `name`);
