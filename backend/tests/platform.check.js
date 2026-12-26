// Run from backend/ while the API is running on the SAME bench database:
//   node --test --test-concurrency=1 tests/platform.check.js
require("dotenv").config();
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { PrismaClient } = require("@prisma/client");

const BASE = process.env.BASE_URL || "http://localhost:5000/api";
const prisma = new PrismaClient();
const tokens = {}, ids = {};
let seq = Date.now() % 1e8;
const phone = () => `7${String(seq++).padStart(9, "0")}`;

async function api(method, path, { as, body, raw } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(as && { Authorization: `Bearer ${tokens[as]}` }) },
    body: raw ?? (body && JSON.stringify(body)),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, data: json.data };
}
const addPatient = (extra = {}) =>
  api("POST", "/patients", { as: "reception", body: { name: `ZZTest ${seq}`, contact: phone(), doctorId: ids.doctor, ...extra } });

async function signIn(key, email) {
  const r = await api("POST", "/auth/login", { body: { email, password: "Password123!" } });
  assert.equal(r.status, 200, `login failed for ${email}`);
  tokens[key] = r.data.token;
  ids[key] = r.data.user.id;
}

before(async () => {
  assert.match(process.env.DATABASE_URL, /bench/, "Refusing to run outside a bench database");
  const base = await prisma.user.findUniqueOrThrow({ where: { email: "doctor@medidesk.com" } });
  await prisma.user.upsert({
    where: { email: "doctor2@medidesk.com" },
    update: {},
    create: { name: "Dr. Two", email: "doctor2@medidesk.com", password: base.password, role: "DOCTOR" },
  });
  for (const k of ["admin", "doctor", "doctor2", "reception"]) await signIn(k, `${k}@medidesk.com`);
  const probe = await addPatient();
  assert.equal(probe.status, 201);
  assert.ok(await prisma.patient.findUnique({ where: { id: probe.data.id } }), "API uses a different database");
});

after(async () => {
  await prisma.patient.deleteMany({ where: { name: { startsWith: "ZZTest" } } });
  await prisma.$disconnect();
});

describe("authentication and roles", () => {
  test("no token is rejected", async () => assert.equal((await api("GET", "/patients")).status, 401));
  test("bad token is rejected", async () => {
    tokens.bad = "abc.def.ghi";
    assert.equal((await api("GET", "/patients", { as: "bad" })).status, 401);
  });
  test("public signup is closed", async () => {
    const r = await api("POST", "/auth/register", { body: { name: "Intruder", email: `x${seq}@test.local`, password: "Password123!", role: "ADMIN" } });
    assert.equal(r.status, 403);
  });
  for (const path of ["/patients", "/patients/fees", "/appointments", "/admin/stats"]) {
    test(`doctor cannot read ${path}`, async () => assert.equal((await api("GET", path, { as: "doctor" })).status, 403));
  }
});

describe("input edge cases", () => {
  const bad = { "missing name": { name: undefined }, "1-letter name": { name: "A" }, "short phone": { contact: "12345" }, "missing phone": { contact: "" }, "unknown level": { conditionLevel: "EXTREME" } };
  for (const [label, extra] of Object.entries(bad)) {
    test(`rejects ${label}`, async () => assert.equal((await addPatient(extra)).status, 400));
  }
  test("malformed JSON gives 400", async () => assert.equal((await api("POST", "/patients", { as: "reception", raw: "{oops" })).status, 400));
  test("unknown doctor id is not a server error", async () => assert.ok((await addPatient({ doctorId: "nope" })).status < 500));
  test("Hindi text and SQL-like text are stored as typed", async () => {
    const name = `ZZTest रवि '; DROP TABLE patients;-- ${seq}`;
    const r = await addPatient({ name });
    assert.equal(r.status, 201);
    assert.equal(r.data.name, name);
  });
  for (const amount of [0, -5, "abc"]) {
    test(`rejects fee amount ${amount}`, async () => {
      const p = await addPatient();
      assert.equal((await api("POST", "/patients/fees", { as: "reception", body: { patientId: p.data.id, amount } })).status, 400);
    });
  }
});

describe("duplicates", () => {
  test("revisit reuses the record (case, spaces, phone format)", async () => {
    const n = phone();
    const a = await addPatient({ name: "ZZTest Repeat Person", contact: n });
    const b = await addPatient({ name: "  zztest   repeat person ", contact: `+91 ${n}` });
    assert.equal(a.data.id, b.data.id);
  });
  test("family members sharing a phone stay separate", async () => {
    const n = phone();
    const a = await addPatient({ name: "ZZTest Parent", contact: n });
    const b = await addPatient({ name: "ZZTest Child", contact: n });
    assert.notEqual(a.data.id, b.data.id);
  });
  test("10 simultaneous registrations create one record", async () => {
    const body = { name: `ZZTest Race ${seq}`, contact: phone() };
    await Promise.all(Array.from({ length: 10 }, () => addPatient(body)));
    assert.equal(await prisma.patient.count({ where: { name: body.name } }), 1);
  });
});

describe("visit workflow", () => {
  let patient, consultation;
  before(async () => {
    patient = (await addPatient()).data;
    await api("PATCH", `/patients/${patient.id}/queue`, { as: "reception", body: { queued: true } });
  });
  test("patient appears in the right doctor's queue only", async () => {
    const mine = await api("GET", "/doctor/queue", { as: "doctor" });
    const other = await api("GET", "/doctor/queue", { as: "doctor2" });
    assert.ok(mine.data.some((p) => p.id === patient.id));
    assert.ok(!other.data.some((p) => p.id === patient.id));
  });
  test("another doctor cannot open or edit the visit", async () => {
    consultation = (await api("GET", `/doctor/patients/${patient.id}/consultation`, { as: "doctor" })).data;
    assert.equal((await api("GET", `/doctor/patients/${patient.id}/consultation`, { as: "doctor2" })).status, 403);
    assert.equal((await api("PATCH", `/doctor/consultations/${consultation.id}`, { as: "doctor2", body: { disease: "x" } })).status, 403);
  });
  test("saving marks the patient as consulted", async () => {
    assert.equal((await api("PATCH", `/doctor/consultations/${consultation.id}`, { as: "doctor", body: { disease: "Fever" } })).status, 200);
    assert.ok((await prisma.patient.findUnique({ where: { id: patient.id } })).seenAt);
  });
  test("simultaneous medicines get unique sequence numbers", async () => {
    const path = `/doctor/consultations/${consultation.id}/items`;
    await Promise.all(Array.from({ length: 5 }, (_, i) => api("POST", path, { as: "doctor", body: { patientId: patient.id, medicine: `Med ${i}` } })));
    const items = await prisma.prescriptionItem.findMany({ where: { prescription: { consultationId: consultation.id } } });
    assert.equal(items.length, 5);
    assert.equal(new Set(items.map((i) => i.sequence)).size, 5);
  });
});

test("live update arrives within 3 seconds", async (t) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  const stream = await fetch(`${BASE}/live`, { headers: { Authorization: `Bearer ${tokens.doctor}` }, signal: stop.signal });
  const reader = stream.body.getReader();
  await reader.read();
  const start = performance.now();
  const write = addPatient();
  let text = "";
  while (!text.includes("data:")) text += new TextDecoder().decode((await reader.read()).value);
  const ms = Math.round(performance.now() - start);
  t.diagnostic(`write-to-screen signal: ${ms} ms`);
  await write;
  clearTimeout(timer);
  stop.abort();
  assert.ok(ms < 3000);
});

// Opt in with RATE_TEST=1. Locks sign-in for 15 minutes (or until the API restarts).
test("repeated bad logins are rate limited", { skip: !process.env.RATE_TEST }, async () => {
  let status;
  for (let i = 0; i < 60 && status !== 429; i++) status = (await api("POST", "/auth/login", { body: { email: "nobody@test.local", password: "wrong" } })).status;
  assert.equal(status, 429);
});