const { prisma } = require("../config/db");
const { ApiError } = require("../utils/ApiError");
const { asyncHandler } = require("../utils/asyncHandler");

const mine = (id) => ({ OR: [{ doctorId: id }, { consultations: { some: { doctorId: id } } }] });

const finders = {
  patient: (id, me) => prisma.patient.findFirst({ where: { id, ...mine(me) } }),
  consultation: (id, me) => prisma.consultation.findFirst({ where: { id, OR: [{ doctorId: me }, { patient: { doctorId: me } }] } }),
  item: (id, me) => prisma.prescriptionItem.findFirst({ where: { id, prescription: { consultation: { OR: [{ doctorId: me }, { patient: { doctorId: me } }] } } } }),
  meeting: (id, me) => prisma.meeting.findFirst({ where: { id, doctorId: me } }),
};

// Doctors may only touch their own records. Other roles are handled by requireRole.
const owns = (type, getId) =>
  asyncHandler(async (req, _res, next) => {
    if (req.user.role === "DOCTOR") {
      const id = getId(req);
      if (typeof id !== "string" || !(await finders[type](id, req.user.id))) {
        throw new ApiError(403, "You do not have access to this record");
      }
    }
    next();
  });

module.exports = { owns };