"use strict";

const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const Database = require("better-sqlite3");
const helmet = require("helmet");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const fs = require("fs");

const app = express();
const port = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";
const databasePath = path.join(__dirname, "studentmatch.db");
const uploadsPath = path.join(__dirname, "uploads");
const db = new Database(databasePath);

db.pragma("foreign_keys = ON");
db.pragma("journal_mode = WAL");

// Keep the schema definitions idempotent so an existing classroom database can start.
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('student', 'employer', 'admin')),
    skills TEXT DEFAULT '',
    company TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY,
    employer_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    skills TEXT DEFAULT '',
    location TEXT DEFAULT '',
    type TEXT DEFAULT '',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (employer_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY,
    job_id INTEGER NOT NULL,
    student_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending'
      CHECK (status IN ('Pending', 'Accepted', 'Rejected')),
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (job_id, student_id),
    FOREIGN KEY (job_id) REFERENCES jobs(id),
    FOREIGN KEY (student_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    read INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS interviews (
    id INTEGER PRIMARY KEY,
    application_id INTEGER NOT NULL UNIQUE,
    scheduled_at TEXT NOT NULL,
    details TEXT DEFAULT '',
    FOREIGN KEY (application_id) REFERENCES applications(id)
  );

  CREATE TABLE IF NOT EXISTS resumes (
    student_id INTEGER PRIMARY KEY,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    uploaded_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (student_id) REFERENCES users(id)
  );
`);

fs.mkdirSync(uploadsPath, { recursive: true });

// An admin is provisioned from environment variables. Existing admin passwords are not
// silently overwritten on every restart; change them through a deliberate admin workflow.
if (process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD) {
  const adminEmail = clean(process.env.ADMIN_EMAIL, 150).toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (/^\S+@\S+\.\S+$/.test(adminEmail) && adminPassword.length >= 8) {
    const existingAdmin = db.prepare("SELECT id FROM users WHERE email = ?").get(adminEmail);
    if (!existingAdmin) {
      db.prepare("INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, 'admin')")
        .run("Administrator", adminEmail, bcrypt.hashSync(adminPassword, 12));
    }
  } else {
    console.warn("ADMIN_EMAIL or ADMIN_PASSWORD is invalid; admin provisioning was skipped.");
  }
}

function clean(value, maxLength = 500) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function userView(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    skills: user.skills || "",
    company: user.company || "",
  };
}

function asyncRoute(handler) {
  return (req, res, next) => {
    try {
      const result = handler(req, res, next);
      if (result && typeof result.catch === "function") result.catch(next);
    } catch (error) {
      next(error);
    }
  };
}

function requireAuth(role) {
  return (req, res, next) => {
    const sessionUser = req.session.user;
    if (!sessionUser || (role && sessionUser.role !== role)) {
      return res.status(403).json({ error: "Access denied." });
    }

    const user = db.prepare("SELECT id, role FROM users WHERE id = ?").get(sessionUser.id);
    if (!user || user.role !== sessionUser.role) {
      return req.session.destroy(() => res.status(401).json({ error: "Please log in again." }));
    }

    next();
  };
}

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => error ? reject(error) : resolve());
  });
}

function saveSession(req) {
  return new Promise((resolve, reject) => {
    req.session.save((error) => error ? reject(error) : resolve());
  });
}

function notify(userId, message) {
  db.prepare("INSERT INTO notifications (user_id, message) VALUES (?, ?)").run(userId, message);
}

function deleteJob(jobId) {
  const remove = db.transaction((id) => {
    const resumeNotifications = db.prepare(`
      SELECT id FROM applications WHERE job_id = ?
    `).all(id);
    const applicationIds = resumeNotifications.map((row) => row.id);
    if (applicationIds.length) {
      const placeholders = applicationIds.map(() => "?").join(",");
      db.prepare(`DELETE FROM interviews WHERE application_id IN (${placeholders})`).run(...applicationIds);
    }
    db.prepare("DELETE FROM applications WHERE job_id = ?").run(id);
    return db.prepare("DELETE FROM jobs WHERE id = ?").run(id).changes;
  });
  return remove(jobId);
}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadsPath),
    filename: (_req, _file, callback) => callback(null, `${crypto.randomUUID()}.pdf`),
  }),
  limits: {
    fileSize: 2 * 1024 * 1024,
    files: 1,
    fields: 5,
    parts: 6,
    fieldNameSize: 100,
    fieldSize: 10 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const hasPdfName = path.extname(file.originalname).toLowerCase() === ".pdf";
    const hasPdfMime = file.mimetype === "application/pdf";
    callback(null, hasPdfName && hasPdfMime);
  },
});

if (isProduction && !process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET must be set when NODE_ENV=production.");
}

app.disable("x-powered-by");
app.use(helmet());
app.use(express.json({ limit: "20kb" }));
app.use(express.urlencoded({ extended: false, limit: "10kb" }));
app.use(session({
  name: "studentmatch.sid",
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex"),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    maxAge: 24 * 60 * 60 * 1000,
  },
}));
app.use(express.static(path.join(__dirname, "public"), {
  index: "index.html",
  etag: true,
  maxAge: isProduction ? "1h" : 0,
}));

app.post("/api/register", asyncRoute(async (req, res) => {
  const name = clean(req.body.name, 100);
  const email = clean(req.body.email, 150).toLowerCase();
  const password = req.body.password;
  const role = req.body.role;

  if (!name || !/^\S+@\S+\.\S+$/.test(email) || typeof password !== "string"
      || password.length < 8 || password.length > 200
      || !["student", "employer"].includes(role)) {
    return res.status(400).json({
      error: "Provide a name, valid email, account type, and password of 8 to 200 characters.",
    });
  }

  const result = db.prepare(`
    INSERT INTO users (name, email, password, role, skills, company)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    name,
    email,
    bcrypt.hashSync(password, 12),
    role,
    role === "student" ? clean(req.body.skills) : "",
    role === "employer" ? clean(req.body.company, 100) : "",
  );

  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(result.lastInsertRowid);
  await regenerateSession(req);
  req.session.user = { id: user.id, role: user.role };
  await saveSession(req);
  res.status(201).json(userView(user));
}));

app.post("/api/login", asyncRoute(async (req, res) => {
  const email = clean(req.body.email, 150).toLowerCase();
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);

  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: "Incorrect email or password." });
  }

  await regenerateSession(req);
  req.session.user = { id: user.id, role: user.role };
  await saveSession(req);
  res.json(userView(user));
}));

app.post("/api/logout", (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie("studentmatch.sid", {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction,
    });
    res.json({ ok: true });
  });
});

app.get("/api/me", (req, res) => {
  if (!req.session.user) return res.json(null);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.session.user.id);
  if (!user) {
    return req.session.destroy(() => res.json(null));
  }
  res.json(userView(user));
});

app.patch("/api/profile", requireAuth(), (req, res) => {
  const name = clean(req.body.name, 100);
  if (!name) return res.status(400).json({ error: "Name is required." });

  const id = req.session.user.id;
  db.prepare("UPDATE users SET name = ?, skills = ?, company = ? WHERE id = ?")
    .run(name, clean(req.body.skills), clean(req.body.company, 100), id);
  res.json(userView(db.prepare("SELECT * FROM users WHERE id = ?").get(id)));
});

function skillTokens(value) {
  return new Set(String(value || "").toLowerCase().split(",").map((item) => item.trim()).filter(Boolean));
}

function calculateMatch(studentSkills, jobSkills) {
  const required = skillTokens(jobSkills);
  if (!required.size) return 0;
  const owned = skillTokens(studentSkills);
  const matched = [...required].filter((skill) => owned.has(skill)).length;
  return Math.round((matched / required.size) * 100);
}

app.get("/api/jobs", requireAuth(), (req, res) => {
  const jobs = db.prepare(`
    SELECT jobs.*, users.company, users.name AS employer_name
    FROM jobs
    JOIN users ON users.id = jobs.employer_id
    ORDER BY jobs.id DESC
  `).all();
  const user = db.prepare("SELECT skills FROM users WHERE id = ?").get(req.session.user.id);
  res.json(jobs.map((job) => ({
    ...job,
    match: req.session.user.role === "student"
      ? calculateMatch(user?.skills, job.skills)
      : null,
  })));
});

app.post("/api/jobs", requireAuth("employer"), (req, res) => {
  const title = clean(req.body.title, 120);
  const description = clean(req.body.description, 2000);
  if (!title || !description) {
    return res.status(400).json({ error: "Job title and description are required." });
  }

  const result = db.prepare(`
    INSERT INTO jobs (employer_id, title, description, skills, location, type)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    req.session.user.id,
    title,
    description,
    clean(req.body.skills, 500),
    clean(req.body.location, 120),
    clean(req.body.type, 50),
  );
  res.status(201).json({ id: result.lastInsertRowid });
});

app.delete("/api/jobs/:id", requireAuth("employer"), (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isSafeInteger(jobId) || jobId < 1) return res.status(400).json({ error: "Invalid job ID." });
  const job = db.prepare("SELECT id FROM jobs WHERE id = ? AND employer_id = ?")
    .get(jobId, req.session.user.id);
  if (!job) return res.status(404).json({ error: "Job not found." });
  deleteJob(job.id);
  res.json({ ok: true });
});

app.post("/api/jobs/:id/apply", requireAuth("student"), (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isSafeInteger(jobId) || jobId < 1) return res.status(400).json({ error: "Invalid job ID." });
  const job = db.prepare("SELECT id, employer_id FROM jobs WHERE id = ?").get(jobId);
  if (!job) return res.status(404).json({ error: "Job not found." });

  try {
    db.prepare("INSERT INTO applications (job_id, student_id) VALUES (?, ?)")
      .run(job.id, req.session.user.id);
  } catch (error) {
    if (error.code === "SQLITE_CONSTRAINT_UNIQUE") {
      return res.status(409).json({ error: "You have already applied for this job." });
    }
    throw error;
  }

  notify(job.employer_id, "A student has applied for one of your jobs.");
  res.status(201).json({ ok: true });
});

app.get("/api/applications", requireAuth(), (req, res) => {
  const { id, role } = req.session.user;
  if (role === "admin") return res.json([]);

  if (role === "student") {
    return res.json(db.prepare(`
      SELECT applications.*, jobs.title, jobs.location
      FROM applications
      JOIN jobs ON jobs.id = applications.job_id
      WHERE applications.student_id = ?
      ORDER BY applications.id DESC
    `).all(id));
  }

  res.json(db.prepare(`
    SELECT applications.*, jobs.title,
      users.name AS student_name,
      users.email AS student_email,
      users.skills AS student_skills
    FROM applications
    JOIN jobs ON jobs.id = applications.job_id
    JOIN users ON users.id = applications.student_id
    WHERE jobs.employer_id = ?
    ORDER BY applications.id DESC
  `).all(id));
});

app.patch("/api/applications/:id", requireAuth("employer"), (req, res) => {
  const applicationId = Number(req.params.id);
  const status = req.body.status;
  if (!Number.isSafeInteger(applicationId) || applicationId < 1
      || !["Accepted", "Rejected", "Pending"].includes(status)) {
    return res.status(400).json({ error: "Provide a valid application ID and status." });
  }

  const application = db.prepare(`
    SELECT applications.id, applications.student_id
    FROM applications
    JOIN jobs ON jobs.id = applications.job_id
    WHERE applications.id = ? AND jobs.employer_id = ?
  `).get(applicationId, req.session.user.id);
  if (!application) return res.status(404).json({ error: "Application not found." });

  db.prepare("UPDATE applications SET status = ? WHERE id = ?").run(status, applicationId);
  notify(application.student_id, `Your application status is now ${status}.`);
  res.json({ ok: true });
});

app.get("/api/admin/summary", requireAuth("admin"), (_req, res) => {
  const count = (table, condition = "") => db.prepare(`SELECT COUNT(*) AS total FROM ${table} ${condition}`).get().total;
  res.json({
    students: count("users", "WHERE role = 'student'"),
    employers: count("users", "WHERE role = 'employer'"),
    jobs: count("jobs"),
    applications: count("applications"),
    users: db.prepare("SELECT id, name, email, role FROM users ORDER BY id DESC").all(),
  });
});

app.delete("/api/admin/jobs/:id", requireAuth("admin"), (req, res) => {
  const jobId = Number(req.params.id);
  if (!Number.isSafeInteger(jobId) || jobId < 1) return res.status(400).json({ error: "Invalid job ID." });
  const deleted = deleteJob(jobId);
  if (!deleted) return res.status(404).json({ error: "Job not found." });
  res.json({ ok: true });
});

app.get("/api/notifications", requireAuth(), (req, res) => {
  res.json(db.prepare(`
    SELECT id, message, created_at, read
    FROM notifications
    WHERE user_id = ?
    ORDER BY id DESC
    LIMIT 30
  `).all(req.session.user.id));
});

app.post("/api/notifications/read", requireAuth(), (req, res) => {
  db.prepare("UPDATE notifications SET read = 1 WHERE user_id = ?").run(req.session.user.id);
  res.json({ ok: true });
});

app.post("/api/resume", requireAuth("student"), (req, res, next) => {
  upload.single("resume")(req, res, (uploadError) => {
    if (uploadError) {
      const message = uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE"
        ? "Resume must be 2 MB or smaller."
        : "Upload failed. Choose one PDF file no larger than 2 MB.";
      return res.status(400).json({ error: message });
    }

    if (!req.file) {
      return res.status(400).json({ error: "Choose a PDF file (maximum 2 MB)." });
    }

    // MIME type and extension are supplied by the client, so verify the PDF signature too.
    const fileHandle = fs.openSync(req.file.path, "r");
    const signature = Buffer.alloc(5);
    fs.readSync(fileHandle, signature, 0, signature.length, 0);
    fs.closeSync(fileHandle);

    if (signature.toString("ascii") !== "%PDF-") {
      fs.rmSync(req.file.path, { force: true });
      return res.status(400).json({ error: "The uploaded file is not a valid PDF." });
    }

    const previous = db.prepare("SELECT filename FROM resumes WHERE student_id = ?")
      .get(req.session.user.id);
    try {
      db.prepare(`
        INSERT INTO resumes (student_id, filename, original_name)
        VALUES (?, ?, ?)
        ON CONFLICT(student_id) DO UPDATE SET
          filename = excluded.filename,
          original_name = excluded.original_name,
          uploaded_at = CURRENT_TIMESTAMP
      `).run(req.session.user.id, req.file.filename, clean(req.file.originalname, 255));
    } catch (error) {
      fs.rmSync(req.file.path, { force: true });
      return next(error);
    }

    if (previous?.filename) {
      fs.rmSync(path.join(uploadsPath, path.basename(previous.filename)), { force: true });
    }
    res.status(201).json({ ok: true });
  });
});

app.get("/api/resume/:studentId", requireAuth(), (req, res) => {
  const studentId = Number(req.params.studentId);
  if (!Number.isSafeInteger(studentId) || studentId < 1) return res.sendStatus(400);

  const role = req.session.user.role;
  if (role === "student" && studentId !== req.session.user.id) return res.sendStatus(403);
  if (role === "employer") {
    const hasApplicantRelationship = db.prepare(`
      SELECT 1
      FROM applications
      JOIN jobs ON jobs.id = applications.job_id
      WHERE applications.student_id = ? AND jobs.employer_id = ?
      LIMIT 1
    `).get(studentId, req.session.user.id);
    if (!hasApplicantRelationship) return res.sendStatus(403);
  }
  if (role === "admin") return res.sendStatus(403);

  const resume = db.prepare("SELECT filename FROM resumes WHERE student_id = ?").get(studentId);
  if (!resume) return res.sendStatus(404);
  const filename = path.basename(resume.filename);
  res.type("application/pdf").set("Content-Disposition", "inline");
  res.sendFile(path.join(uploadsPath, filename));
});

app.post("/api/interviews", requireAuth("employer"), (req, res) => {
  const applicationId = Number(req.body.application_id);
  const scheduledAt = clean(req.body.scheduled_at, 40);
  const details = clean(req.body.details, 500);
  const parsedDate = Date.parse(scheduledAt);

  if (!Number.isSafeInteger(applicationId) || applicationId < 1
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(scheduledAt)
      || !Number.isFinite(parsedDate) || parsedDate <= Date.now()) {
    return res.status(400).json({ error: "Enter a valid future date and time (YYYY-MM-DDTHH:MM)." });
  }

  const application = db.prepare(`
    SELECT applications.student_id
    FROM applications
    JOIN jobs ON jobs.id = applications.job_id
    WHERE applications.id = ? AND jobs.employer_id = ?
  `).get(applicationId, req.session.user.id);
  if (!application) return res.status(404).json({ error: "Application not found." });

  db.prepare(`
    INSERT INTO interviews (application_id, scheduled_at, details)
    VALUES (?, ?, ?)
    ON CONFLICT(application_id) DO UPDATE SET
      scheduled_at = excluded.scheduled_at,
      details = excluded.details
  `).run(applicationId, scheduledAt, details);
  notify(application.student_id, `Interview scheduled for ${scheduledAt}. ${details}`.trim());
  res.status(201).json({ ok: true });
});

app.get("/api/interviews", requireAuth(), (req, res) => {
  const { id, role } = req.session.user;
  if (role === "admin") return res.json([]);

  const ownerColumn = role === "student" ? "applications.student_id" : "jobs.employer_id";
  res.json(db.prepare(`
    SELECT interviews.*, jobs.title, applications.student_id
    FROM interviews
    JOIN applications ON applications.id = interviews.application_id
    JOIN jobs ON jobs.id = applications.job_id
    WHERE ${ownerColumn} = ?
    ORDER BY interviews.scheduled_at
  `).all(id));
});

// Centralized errors keep internal stack traces and SQL details out of API responses.
app.use((error, _req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  res.status(500).json({ error: "An unexpected server error occurred." });
});

const server = app.listen(port, () => {
  console.log(`StudentMatch is running at http://localhost:${port}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
