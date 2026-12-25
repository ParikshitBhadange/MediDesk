const { verifyToken } = require("../utils/jwt");
const { ApiError } = require("../utils/ApiError");
const { prisma } = require("../config/db");
const { asyncHandler } = require("../utils/asyncHandler");

// Short cache saves a database round trip on each request; role changes apply within 30s.
const cache = new Map();

// Verifies the bearer token, loads a minimal current-user record, and
// attaches it to req.user for downstream controllers/role checks.
const requireAuth = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) {
    throw new ApiError(401, "No authorization token provided");
  }

  const token = header.slice("Bearer ".length);
  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw new ApiError(401, "Invalid or expired token");
  }

  const hit = cache.get(payload.sub);
  const user = hit && hit.until > Date.now() ? hit.user : await prisma.user.findUnique({
    where: { id: payload.sub },
    select: { id: true, name: true, email: true, role: true, specialty: true, phone: true },
  });
  if (!user) throw new ApiError(401, "User no longer exists");

  if (!hit || hit.until <= Date.now()) cache.set(user.id, { user, until: Date.now() + 30000 });
  req.user = user;
  next();
});

module.exports = { requireAuth };