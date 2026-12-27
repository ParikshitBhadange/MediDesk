<p align="center">
  <img src="docs/images/banner.svg" alt="MediDesk banner" width="100%">
</p>

<p align="center">
  <a href="https://github.com/ParikshitBhadange/MediDesk/actions/workflows/ci.yml"><img src="https://github.com/ParikshitBhadange/MediDesk/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=nodedotjs&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white" alt="Express">
  <img src="https://img.shields.io/badge/Prisma-ORM-2D3748?logo=prisma&logoColor=white" alt="Prisma">
  <img src="https://img.shields.io/badge/MySQL%20%2F%20TiDB-database-4479A1?logo=mysql&logoColor=white" alt="MySQL / TiDB">
  <img src="https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black" alt="React">
  <img src="https://img.shields.io/badge/Jest-22%2F22%20passing-brightgreen?logo=jest" alt="Jest 22/22">
</p>

<p align="center">
  <b>A role-based OPD and clinic management system: reception registers, the doctor's queue updates live, the visit becomes a printable record.</b>
</p>

<p align="center">
  <a href="https://medidesk-theta.vercel.app"><b>🌐 Live demo</b></a> ·
  <a href="#-architecture">Architecture</a> ·
  <a href="#️-database-design">Database</a> ·
  <a href="#-testing-and-benchmarks">Benchmarks</a> ·
  <a href="#-getting-started">Setup</a> ·
  <a href="#-api-reference">API</a> ·
  <a href="#-future-goals-pharmacy-integration">Future goals</a>
</p>

> [!IMPORTANT]
> A portfolio project. Use made-up patient data only; it has not been security audited for real medical records.

## 🎬 See it in action

![Reception registers a patient and the doctor's queue updates](docs/images/live-queue-demo.gif)

<sub>Recorded from a local run with fictional patients and no AI key.</sub>

## 🎯 The problem

Outpatient departments lose time to paper registers, the same patient being registered twice, and hand-formatted prescriptions.

| Problem | How MediDesk handles it |
|---|---|
| 📋 Paper queue at the counter | First-in, first-out "send to doctor" queue with live updates |
| 👥 Duplicate registrations | Normalised name and phone matching behind a per-patient lock |
| ✍️ Hand-written prescriptions | Ordered medicine list with PDF export and sharing |

## 👤 Roles and features

| Role | What they can do |
|---|---|
| 🛡️ **Admin** | Manage staff accounts, view clinic statistics, review audit logs |
| 🧾 **Receptionist** | Register patients, detect revisits, collect fees, queue patients for a doctor |
| 🩺 **Doctor** | Work the live queue, record consultations, prescribe, read AI summaries, export reports |

<details open>
<summary><b>🧾 Reception desk</b></summary>
<br>

![Reception screen](docs/images/reception.png)
</details>

<details>
<summary><b>🩺 Doctor workspace</b></summary>
<br>

![Doctor screen](docs/images/doctor.png)

<sub>Without an AI key, the summary panel falls back to the stored records.</sub>
</details>

<details>
<summary><b>🛡️ Admin dashboard</b></summary>
<br>

![Admin screen](docs/images/admin.png)
</details>

## 🏗 Architecture

```mermaid
flowchart LR
    U([Reception / Doctor / Admin]) --> F["React + Vite<br/>Vercel"]
    F -->|"REST + JWT"| M
    subgraph API["Express API on Render"]
        M["Middleware<br/>auth · role · ownership · Zod"] --> C[Controllers] --> S[Services]
    end
    S -->|Prisma| D[("MySQL / TiDB")]
    S -->|"OpenAI-compatible"| AI["AI provider"]
    S -->|HTTPS| B["Brevo email"]
    API -.->|"Server-Sent Events"| F

    classDef client fill:#dbeafe,stroke:#2563eb,color:#0f172a
    classDef server fill:#ccfbf1,stroke:#0f766e,color:#0f172a
    classDef store fill:#fef3c7,stroke:#d97706,color:#0f172a
    class U,F client
    class M,C,S server
    class D,AI,B store
```

### One patient visit

```mermaid
sequenceDiagram
    autonumber
    participant R as Receptionist
    participant A as API
    participant DB as Database
    participant D as Doctor
    R->>A: POST /api/patients
    A->>A: Normalise name and phone, take lock
    A->>DB: Find matching patient, then create or update
    R->>A: PATCH /api/patients/:id/queue
    A->>DB: Set queuedAt
    A-->>D: "change" event
    D->>A: GET /api/doctor/queue
    D->>A: Save consultation and prescription
```

## 🗄️ Database design

Eight Prisma models with versioned migrations. Main relationships:

```mermaid
erDiagram
    USER |o--o{ PATIENT : "assigned doctor"
    USER |o--o{ CONSULTATION : writes
    USER |o--o{ AUDIT_LOG : performs
    PATIENT ||--o{ CONSULTATION : has
    PATIENT ||--o{ FEE : pays
    PATIENT ||--o{ MEETING : books
    CONSULTATION ||--o{ PRESCRIPTION : produces
    PRESCRIPTION ||--o{ PRESCRIPTION_ITEM : contains

    PATIENT {
        string id PK
        string name
        string contact
        enum conditionLevel
        datetime queuedAt
        datetime seenAt
    }
    CONSULTATION {
        string id PK
        string patientId FK
        string doctorId FK
        text disease
    }
    PRESCRIPTION_ITEM {
        string id PK
        string prescriptionId FK
        int sequence
        string medicine
    }
```

| Index | Serves |
|---|---|
| `patients(contact, name)` | Revisit detection by phone |
| `patients(doctorId, queuedAt)` | A doctor's queue |
| `patients(doctorId, createdAt)` | A doctor's patients by date |
| `consultations(patientId, doctorId, createdAt)` | Visit history |

## ⚙️ Engineering highlights

- **🔒 Race conditions.** A keyed lock (`utils/lock.js`) turns 10 simultaneous identical registrations into one record, and gives medicines added together unique sequence numbers. Family members sharing a phone stay separate.
- **⚡ Live sync.** `utils/live.js` sends Server-Sent Events after successful changes. `lib/useLive.js` reloads and reconnects. Measured write-to-signal time: **2,049 ms**.
- **📄 Pagination.** `GET /api/patients?page=1&limit=50` returns one page instead of the whole list.
- **🤖 AI with a fallback.** Summaries time out after 8 s and fall back to stored records. The patient's name and phone-like numbers are stripped from prompts.

### 🛡️ Security layers

| Layer | Implementation |
|---|---|
| Registration | Public signup off unless `ALLOW_SIGNUP=true`; never grants a requested role |
| Authentication | JWT, bcrypt password hashing |
| Authorization | Role checks (`role.js`) and record ownership (`ownership.js`): doctors reach patients assigned to or consulted by them |
| Input | Zod schemas on the main auth, patient and consultation writes |
| Abuse control | Rate limits on auth and OTP routes (HTTP 429) |
| Password reset | Hashed one-time code, 10 minute expiry, 5 attempts |
| Headers | Helmet |

## 🧪 Testing and benchmarks

### Jest + Supertest: ✅ 22/22 passed

| Coverage (all files) | Lines | Branches |
|---|---|---|
| Final run | 58.73% | 27.5% |

Validation schemas and `patient.routes.js` have 100% line coverage. Doctor and AI services have little coverage.

### Platform and concurrency checks: ✅ 26 passed, 0 failed, 1 skipped

| Group | Result | Verifies |
|---|---|---|
| Authentication and roles | 7/7 | Bad tokens, closed signup, blocked role access |
| Input edge cases | 11/11 | Bad JSON, names, phones, fees; Hindi and SQL-like text stored as typed |
| Deduplication | 3/3 | Revisits, shared family phone, 10 simultaneous registrations |
| Visit workflow | 4/4 | Queue routing, isolation, status, medicine order |
| Live sync | 1/1 | 2,049 ms (limit 3,000 ms) |

The skipped test is the opt-in rate limit check.

### Load tests: 20 connections, 15 s per scenario, 3 local runs

| Endpoint | Requests/s | p50 | p99 | Errors |
|---|---|---|---|---|
| `GET /api/health` | 1,673–1,831 | 9 ms | 49–62 ms | 0 |
| `GET /api/doctor/queue` | 89.1–105.3 | 182–208 ms | 407–684 ms | 0 |
| `GET /api/patients?page=1&limit=50` | 23.9–31.5 | 602–713 ms | 1,127–2,776 ms | 0 |
| `POST /api/patients` | 4 | 1,905–3,174 ms | 6,144–6,574 ms | 0 |

> [!NOTE]
> The `POST` test sends one identical body, so concurrent requests are merged into a single database write. It measures duplicate-click handling, not 20 different registrations.

Raw logs: [`docs/final-results/`](docs/final-results/). These are local measurements, not production capacity.

### Build and dependency audit

`vite build` transforms 2,033 modules in 9.07 s with a separate chunk per dashboard.

The last `npm audit` reported **21 backend** (2 critical) and **20 frontend** (3 critical) advisories. They include runtime packages such as `axios`, `zod` and `compression`, not only development tools. `xlsx` has no fix on npm; the app uses it only to write exports. Updating and retesting is pending.

## 📂 Project structure

```text
MediDesk/
├── .github/workflows/ci.yml
├── docker-compose.yml
├── render.yaml
├── backend/
│   ├── server.js
│   ├── Dockerfile
│   ├── prisma/          # schema, migrations, seeds
│   ├── loadtest/
│   ├── tests/
│   └── src/
│       ├── config/
│       ├── controllers/
│       ├── middleware/
│       ├── routes/
│       ├── services/
│       ├── utils/
│       └── validations/
└── frontend/
    ├── vercel.json
    └── src/
        ├── components/
        ├── context/
        ├── lib/
        └── pages/       # Auth/, Dashboard/
```

## 🚀 Getting started

**Requirements:** Node.js 20+ and a MySQL or TiDB database.

```bash
git clone https://github.com/ParikshitBhadange/MediDesk.git
cd MediDesk
```

### Backend

Create `backend/.env`:

```env
DATABASE_URL="mysql://USER:PASSWORD@HOST:3306/medidesk"
JWT_SECRET="replace-with-a-long-random-string"
JWT_EXPIRES_IN="7d"
CLIENT_ORIGIN="http://localhost:5173"
PORT=5000

# Optional: AI summaries (any OpenAI-compatible provider)
AI_API_KEY=""
AI_BASE_URL="https://api.groq.com/openai/v1"
AI_MODEL="openai/gpt-oss-120b"

# Optional: password reset email
BREVO_API_KEY=""
MAIL_FROM="your-verified-sender@example.com"
```

```bash
cd backend
npm install
npx prisma generate
npx prisma migrate deploy
npm run seed
npm run dev            # http://localhost:5000
```

### Frontend

```bash
cd frontend
npm install
npm run dev            # http://localhost:5173
```

Set `VITE_API_BASE_URL` to change the API address.

**Local demo accounts** (password `Password123!`): `admin@medidesk.com`, `doctor@medidesk.com`, `reception@medidesk.com`

### 🐳 Docker Compose

Create `backend/.env` first. Compose starts the API and frontend, **not a database**.

```bash
docker compose up --build
docker compose exec backend npx prisma migrate deploy   # second terminal
```

### Running the tests

> [!WARNING]
> Tests write and delete data. Use a separate database with `bench` in its name. Never use production.

```bash
cd backend
npx prisma migrate deploy
npm run seed
npm test

npm run dev                                              # terminal 1
node --test --test-concurrency=1 tests/platform.check.js # terminal 2
node loadtest/run.js                                     # terminal 2
```

CI validates the Prisma schema, loads the backend, and lints and builds the frontend. It does not yet run these test suites.

## 📡 API reference

All routes start with `/api`. Health, signup, login and password reset are public; the rest need a bearer token.

| Group | Method | Endpoint | Access / purpose |
|---|---|---|---|
| **Auth** | POST | `/auth/register`, `/auth/login` | Signup (off by default), login |
| | POST | `/auth/forgot-password`, `/auth/verify-otp`, `/auth/reset-password` | Password reset |
| | GET | `/auth/me` | Current user |
| **System** | GET | `/health`, `/live` | Health check, live event stream |
| **Patients and queue** | GET, POST | `/patients` | Reception, Admin |
| | GET | `/patients/doctors` | Any signed-in user |
| | PATCH | `/patients/:id`, `/patients/:id/queue` | Reception, Admin, owning Doctor |
| | DELETE | `/patients/:id` | Admin |
| | GET, POST | `/patients/fees` | Reception, Admin |
| **Doctor** (Doctor, Admin) | GET | `/doctor/queue`, `/doctor/patients/search` | Queue and search |
| | GET | `/doctor/patients/:patientId/consultation`, `/consultations`, `/profile`, `/ai-summary` | Visit, history, profile, summary |
| | PATCH, DELETE | `/doctor/patients/:patientId` | Edit or delete |
| | PATCH | `/doctor/consultations/:id` | Save consultation |
| | GET, POST | `/doctor/consultations/:consultationId/items` | Prescription items |
| | DELETE | `/doctor/items/:id` | Remove item |
| | GET, POST | `/doctor/meetings` | List and schedule |
| | PATCH | `/doctor/meetings/:id/status` | Update status |
| **Appointments** | GET | `/appointments` | Reception, Admin |
| **Admin** | GET | `/admin/stats`, `/admin/staff`, `/admin/audit-logs` | Admin |
| | POST | `/admin/users`, `/admin/assign-role` | Admin |
| | PATCH, DELETE | `/admin/users/:id` | Admin |
| | DELETE | `/admin/audit-logs` | Admin |

## 🧭 Known limitations and roadmap

- [ ] A newly assigned doctor can edit an earlier doctor's consultation
- [ ] Consultation and prescription edits are not audit logged, and admins can delete logs
- [ ] A patient registered before today does not appear in the queue when sent
- [ ] Deleting a patient also deletes consultations and fees
- [ ] Separate `Visit` model, database unique constraints and `Decimal` fees
- [ ] Locks and live updates are in memory, so only one API instance is supported
- [ ] Wider test coverage, run in CI
- [ ] Dependency updates and a non-root Docker image

## 🔮 Future goals: pharmacy integration

> **Planned, not built yet.**

If a medical store (pharmacy) is connected to the clinic:

- **💊 Medicine dropdown.** As the doctor types a medicine name, matching products from the pharmacy's stock appear.
- **📦 Availability at a glance.** Each option shows whether it is in stock (✅ Available / ❌ Not available).
- **🔁 Alternatives.** If a medicine is unavailable, the doctor can pick and suggest another one. The system never substitutes on its own; the doctor decides.

```mermaid
flowchart LR
    A["Doctor types<br/>medicine name"] --> B["Dropdown of<br/>pharmacy products"]
    B --> C{In stock?}
    C -->|Yes| D["Add to prescription"]
    C -->|No| E["Doctor chooses<br/>an alternative"]
    E --> D
```

## 📄 License

Available for educational and portfolio purposes.