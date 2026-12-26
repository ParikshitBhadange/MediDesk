// node loadtest/perf.js <label>   (API running, bench database)
const fs = require("fs");
const BASE = process.env.BASE_URL || "http://localhost:5000/api";
const LIMIT = Number(process.env.P95_LIMIT || 1000);

async function token(email) {
  const res = await fetch(`${BASE}/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "Password123!" }) });
  if (!res.ok) throw new Error(`Login failed: ${res.status}`);
  return (await res.json()).data.token;
}

async function measure(path, auth, users, seconds = 15) {
  const times = [];
  let errors = 0;
  const start = Date.now();
  await Promise.all(Array.from({ length: users }, async () => {
    while (Date.now() - start < seconds * 1000) {
      const t = performance.now();
      try {
        const res = await fetch(BASE + path, { headers: { Authorization: `Bearer ${auth}` } });
        await res.arrayBuffer();
        if (res.ok) times.push(performance.now() - t);
        else errors++;
      } catch { errors++; }
    }
  }));
  times.sort((a, b) => a - b);
  const at = (p) => (times.length ? Math.round(times[Math.floor((times.length - 1) * p)]) : null);
  return { path, users, ok: times.length, errors, reqPerSec: +(times.length / ((Date.now() - start) / 1000)).toFixed(1), p50: at(0.5), p95: at(0.95), p99: at(0.99), pass: errors === 0 && at(0.95) !== null && at(0.95) <= LIMIT };
}

(async () => {
  const reception = await token("reception@medidesk.com");
  const doctor = await token("doctor@medidesk.com");
  const results = [];
  for (const [path, auth] of [["/health", reception], ["/patients", reception], ["/patients/fees", reception], ["/doctor/queue", doctor]])
    for (const users of [1, 10, 50]) results.push(await measure(path, auth, users));
  console.table(results);
  const label = process.argv[2] || "baseline";
  fs.writeFileSync(`results-${label}.json`, JSON.stringify({ date: new Date(), node: process.version, p95Limit: LIMIT, results }, null, 2));
  process.exitCode = results.every((r) => r.pass) ? 0 : 1;
})();