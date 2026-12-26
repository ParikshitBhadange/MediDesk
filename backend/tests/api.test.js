/**
 * Integration test suite for MediDesk's API.
 *
 * Runs against a REAL TiDB/MySQL database (via Prisma) and the actual Express
 * app — no mocking of the DB layer — so a green run here is evidence the
 * auth flow, RBAC middleware, and validation pipeline genuinely work end to
 * end. Coverage % and pass/fail counts from this file are safe to quote on
 * a resume because they come from `jest --coverage`, not from estimation.
 *
 * Setup (see backend/tests/README.md for the full walkthrough):
 *   1. Point DATABASE_URL at a disposable database with "bench" in its name
 *      (do NOT point this at real patient data).
 *   2. npx prisma migrate deploy
 *   3. npm test            // or: npx jest --coverage
 *
 * NOTE ON ORDERING: the rate-limiter test at the bottom deliberately fires
 * 55 requests at the shared `/api/auth` limiter (max 50 / 15 min) and trips
 * it on purpose. Jest runs this file in a single process, so that limiter
 * stays tripped for the rest of the run — that's why it's the LAST describe
 * block. If you add more tests that call /api/auth/register or /login,
 * add them above this block, not below it.
 */

const request = require("supertest");
const { app } = require("../src/app");
const { prisma } = require("../src/config/db");
const { hashPassword } = require("../src/utils/hashPassword");

if (!/bench/.test(process.env.DATABASE_URL || "")) throw new Error("Use a bench database");
jest.setTimeout(30000);

const uniqueEmail = (label) => `${label}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@test.medidesk.local`;
let seq = Date.now() % 1e8;
const phone = () => `6${String(seq++).padStart(9, "0")}`;

// Signup cannot grant roles any more, so test users are created directly, then logged in.
async function registerUser(role) {
  const email = uniqueEmail(role.toLowerCase());
  const user = await prisma.user.create({
    data: { name: `Test ${role}`, email, password: await hashPassword("Password123!"), role },
  });
  const res = await request(app).post("/api/auth/login").send({ email, password: "Password123!" });
  return { email, token: res.body?.data?.token, id: user.id, res };
}

// One user per role keeps the suite under the 50-request auth limit.
const cache = {};
const userFor = (role) => (cache[role] ??= registerUser(role));
const signup = (email) =>
  request(app).post("/api/auth/register").send({ name: "Signup Test", email, password: "Password123!", role: "ADMIN" });

afterAll(async () => {
  await prisma.patient.deleteMany({ where: { name: { startsWith: "ZZJest" } } });
  await prisma.auditLog.deleteMany({ where: { user: { email: { endsWith: "@test.medidesk.local" } } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: "@test.medidesk.local" } } });
  await prisma.$disconnect();
});

describe("Health check", () => {
  test("GET /api/health returns 200 and uptime", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(typeof res.body.uptime).toBe("number");
  });
});

describe("Auth: register & login", () => {
  test("signup is closed by default", async () => {
    delete process.env.ALLOW_SIGNUP;
    expect((await signup(uniqueEmail("closed"))).status).toBe(403);
  });

  test("when enabled, signup never grants the requested role", async () => {
    process.env.ALLOW_SIGNUP = "true";
    const res = await signup(uniqueEmail("open"));
    expect(res.status).toBe(201);
    expect(res.body.data.user.role).toBe("RECEPTIONIST");
  });

  test("rejects registration with an invalid email (Zod validation)", async () => {
    const res = await request(app).post("/api/auth/register").send({
      name: "Bad Email",
      email: "not-an-email",
      password: "Password123!",
      role: "RECEPTIONIST",
    });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  test("rejects a duplicate email on register", async () => {
    process.env.ALLOW_SIGNUP = "true";
    const { email } = await userFor("RECEPTIONIST");
    const res = await request(app).post("/api/auth/register").send({
      name: "Dup",
      email,
      password: "Password123!",
      role: "RECEPTIONIST",
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  test("logs in with correct credentials", async () => {
    const { email } = await userFor("RECEPTIONIST");
    const res = await request(app).post("/api/auth/login").send({ email, password: "Password123!" });
    expect(res.status).toBe(200);
    expect(res.body.data.token).toBeDefined();
  });

  test("rejects login with wrong password", async () => {
    const { email } = await userFor("RECEPTIONIST");
    const res = await request(app).post("/api/auth/login").send({ email, password: "WrongPassword!" });
    expect(res.status).toBe(401);
  });

  test("GET /api/auth/me requires a valid token", async () => {
    const res = await request(app).get("/api/auth/me");
    expect(res.status).toBe(401);
  });

  test("GET /api/auth/me returns the caller's profile when authenticated", async () => {
    const { token } = await userFor("DOCTOR");
    const res = await request(app).get("/api/auth/me").set("Authorization", `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe("DOCTOR");
  });
});

describe("RBAC: patient routes", () => {
  test("unauthenticated request to /api/patients is rejected", async () => {
    const res = await request(app).get("/api/patients");
    expect(res.status).toBe(401);
  });

  test("DOCTOR cannot create a patient (RECEPTIONIST/ADMIN only)", async () => {
    const { token } = await userFor("DOCTOR");
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "ZZJest Jane", contact: phone() });
    expect(res.status).toBe(403);
  });

  test("RECEPTIONIST can create a patient", async () => {
    const { token } = await userFor("RECEPTIONIST");
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "ZZJest Jane", contact: phone() });
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe("ZZJest Jane");
  });

  test("only ADMIN can delete a patient", async () => {
    const { token: receptionistToken } = await userFor("RECEPTIONIST");
    const create = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ name: "ZZJest Delete", contact: phone() });
    const patientId = create.body.data.id;

    const deniedRes = await request(app)
      .delete(`/api/patients/${patientId}`)
      .set("Authorization", `Bearer ${receptionistToken}`);
    expect(deniedRes.status).toBe(403);

    const { token: adminToken } = await userFor("ADMIN");
    const allowedRes = await request(app)
      .delete(`/api/patients/${patientId}`)
      .set("Authorization", `Bearer ${adminToken}`);
    expect(allowedRes.status).toBe(204);
  });

  test("rejects patient creation with missing required fields", async () => {
    const { token } = await userFor("RECEPTIONIST");
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${token}`)
      .send({ contact: phone() }); // no name
    expect(res.status).toBe(400);
  });
});

describe("Fees", () => {
  test("RECEPTIONIST can record a fee against a patient", async () => {
    const { token } = await userFor("RECEPTIONIST");
    const patientRes = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "ZZJest Fee", contact: phone() });

    const feeRes = await request(app)
      .post("/api/patients/fees")
      .set("Authorization", `Bearer ${token}`)
      .send({ patientId: patientRes.body.data.id, amount: 500, method: "CASH" });

    expect(feeRes.status).toBe(201);
    expect(feeRes.body.data.amount).toBe(500);
  });
});

describe("Queue workflow (send-to-doctor FIFO)", () => {
  // Shared across this block: one doctor, and a receptionist to register
  // patients against them.
  let doctorToken;
  let doctorId;
  let receptionistToken;

  beforeAll(async () => {
    const doctor = await userFor("DOCTOR");
    doctorToken = doctor.token;
    doctorId = doctor.id;
    const receptionist = await userFor("RECEPTIONIST");
    receptionistToken = receptionist.token;
  });

  async function registerPatientForDoctor(name) {
    const res = await request(app)
      .post("/api/patients")
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ name: `ZZJest ${name}`, contact: phone(), doctorId });
    return res.body.data;
  }

  test("unauthenticated request to PATCH /api/patients/:id/queue is rejected", async () => {
    const res = await request(app).patch("/api/patients/some-id/queue").send({ queued: true });
    expect(res.status).toBe(401);
  });

  test("rejects a non-boolean 'queued' value (Zod validation)", async () => {
    const patient = await registerPatientForDoctor("Validation Test Patient");
    const res = await request(app)
      .patch(`/api/patients/${patient.id}/queue`)
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ queued: "yes" }); // should be boolean, not string
    expect(res.status).toBe(400);
  });

  test("returns 404 when queuing a patient id that doesn't exist", async () => {
    const res = await request(app)
      .patch("/api/patients/does-not-exist/queue")
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ queued: true });
    expect(res.status).toBe(404);
  });

  test("RECEPTIONIST sending a patient to the doctor stamps queuedAt and surfaces them in the doctor's queue", async () => {
    const patient = await registerPatientForDoctor("Queue Test Patient");

    const queueRes = await request(app)
      .patch(`/api/patients/${patient.id}/queue`)
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ queued: true });
    expect(queueRes.status).toBe(200);
    expect(queueRes.body.data.queuedAt).not.toBeNull();

    const doctorQueueRes = await request(app)
      .get("/api/doctor/queue")
      .set("Authorization", `Bearer ${doctorToken}`);
    expect(doctorQueueRes.status).toBe(200);
    const ids = doctorQueueRes.body.data.map((p) => p.id);
    expect(ids).toContain(patient.id);
  });

  test("a DOCTOR cannot dequeue a patient who isn't assigned to them", async () => {
    const patient = await registerPatientForDoctor("Someone Else's Patient");
    await request(app)
      .patch(`/api/patients/${patient.id}/queue`)
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ queued: true });

    const { token: otherDoctorToken } = await registerUser("DOCTOR");
    const res = await request(app)
      .patch(`/api/patients/${patient.id}/queue`)
      .set("Authorization", `Bearer ${otherDoctorToken}`)
      .send({ queued: false });
    expect(res.status).toBe(403);
  });

  test("the assigned DOCTOR can dequeue their own patient, removing them from the queue", async () => {
    const patient = await registerPatientForDoctor("Advance Test Patient");
    await request(app)
      .patch(`/api/patients/${patient.id}/queue`)
      .set("Authorization", `Bearer ${receptionistToken}`)
      .send({ queued: true });

    const dequeueRes = await request(app)
      .patch(`/api/patients/${patient.id}/queue`)
      .set("Authorization", `Bearer ${doctorToken}`)
      .send({ queued: false });
    expect(dequeueRes.status).toBe(200);
    expect(dequeueRes.body.data.queuedAt).toBeNull();

    const doctorQueueRes = await request(app)
      .get("/api/doctor/queue")
      .set("Authorization", `Bearer ${doctorToken}`);
    const ids = doctorQueueRes.body.data.map((p) => p.id);
    expect(ids).not.toContain(patient.id);
  });
});

// This block MUST stay last in the file — see the note at the top.
describe("Rate limiting", () => {
  test("auth rate limiter blocks after repeated bad login attempts", async () => {
    const email = uniqueEmail("bruteforce");
    const attempts = Array.from({ length: 55 }, () =>
      request(app).post("/api/auth/login").send({ email, password: "wrong" })
    );
    const results = await Promise.all(attempts);
    const limited = results.filter((r) => r.status === 429);
    expect(limited.length).toBeGreaterThan(0);
  }, 20000);
});