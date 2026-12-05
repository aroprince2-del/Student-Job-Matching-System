
const SESSION_COOKIE = "studentmatch_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24;
const PBKDF2_ITERATIONS = 100000;

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

function clean(value, max = 500) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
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

function base64url(bytes) {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64url(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(
    normalized + "=".repeat((4 - normalized.length % 4) % 4)
  );
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  return new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(value)
    )
  );
}

async function passwordHash(
  password,
  salt = crypto.getRandomValues(new Uint8Array(16))
) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    key,
    256
  );

  return `pbkdf2$${PBKDF2_ITERATIONS}$${base64url(salt)}$${base64url(bits)}`;
}

async function verifyPassword(password, stored) {
  const [scheme, rounds, saltText, hashText] =
    String(stored || "").split("$");

  if (
    scheme !== "pbkdf2" ||
    rounds !== String(PBKDF2_ITERATIONS) ||
    !saltText ||
    !hashText
  ) {
    return false;
  }

  const actual = await passwordHash(
    password,
    fromBase64url(saltText)
  );

  const a = actual.split("$")[3];
  const b = hashText;

  if (a.length !== b.length) return false;

  const left = fromBase64url(a);
  const right = fromBase64url(b);

  let difference = 0;

  for (let index = 0; index < left.length; index += 1) {
    difference |= left[index] ^ right[index];
  }

  return difference === 0;
}

function cookieValue(request, name) {
  const cookie = request.headers.get("cookie") || "";

  for (const part of cookie.split(";")) {
    const [key, ...rest] = part.trim().split("=");

    if (key === name) return rest.join("=");
  }

  return "";
}

function cookieHeader(value, maxAge) {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

async function createSession(env, user) {
  const id = crypto.randomUUID();
  const expires =
    Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;

  await env.DB.prepare(
    "INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)"
  )
    .bind(id, user.id, expires)
    .run();

  const signature = base64url(
    await hmac(env.SESSION_SECRET, `${id}.${expires}`)
  );

  return {
    value: `${id}.${expires}.${signature}`,
    header: cookieHeader(
      `${id}.${expires}.${signature}`,
      SESSION_TTL_SECONDS
    ),
  };
}

async function getSession(request, env) {
  const raw = cookieValue(request, SESSION_COOKIE);
  if (!raw) return null;

  const [id, expiresText, signature] = raw.split(".");
  const expires = Number(expiresText);

  if (
    !id ||
    !Number.isSafeInteger(expires) ||
    expires <= Date.now() / 1000 ||
    !signature
  ) {
    return null;
  }

  const expected = base64url(
    await hmac(env.SESSION_SECRET, `${id}.${expires}`)
  );

  if (signature !== expected) return null;

  const row = await env.DB.prepare(
    "SELECT users.id, users.name, users.email, users.role, users.skills, users.company FROM sessions JOIN users ON users.id = sessions.user_id WHERE sessions.id = ? AND sessions.expires_at > ?"
  )
    .bind(id, Math.floor(Date.now() / 1000))
    .first();

  return row ? { id, user: row } : null;
}

async function requireUser(request, env, role) {
  const session = await getSession(request, env);

  if (!session) {
    return {
      error: json({ error: "Please log in again." }, 401),
    };
  }

  if (role && session.user.role !== role) {
    return {
      error: json({ error: "Access denied." }, 403),
    };
  }

  return {
    session,
    user: session.user,
  };
}

async function bodyJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function skillTokens(value) {
  return new Set(
    String(value || "")
      .toLowerCase()
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
  );
}

function calculateMatch(studentSkills, jobSkills) {
  const required = skillTokens(jobSkills);

  if (!required.size) return 0;

  const owned = skillTokens(studentSkills);

  return Math.round(
    ([...required].filter((skill) => owned.has(skill)).length /
      required.size) *
      100
  );
}

async function api(request, env) {
  const url = new URL(request.url);
  const method = request.method;
  const path = url.pathname;

  const data = ["POST", "PATCH", "PUT"].includes(method)
    ? await bodyJson(request)
    : {};

  if (path === "/api/health" && method === "GET") {
    return json({ ok: true, service: "StudentMatch" });
  }

  // REGISTER
  if (path === "/api/register" && method === "POST") {
    const name = clean(data?.name, 100);
    const email = clean(data?.email, 150).toLowerCase();
    const password = data?.password;
    const role = data?.role;

    if (
      !name ||
      !/^\S+@\S+\.\S+$/.test(email) ||
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 200 ||
      !["student", "employer"].includes(role)
    ) {
      return json(
        {
          error:
            "Provide a name, valid email, account type, and password of 8 to 200 characters.",
        },
        400
      );
    }

    const hash = await passwordHash(password);

    let result;

    try {
      result = await env.DB.prepare(
        "INSERT INTO users (name, email, password_hash, role, skills, company) VALUES (?, ?, ?, ?, ?, ?)"
      )
        .bind(
          name,
          email,
          hash,
          role,
          role === "student" ? clean(data.skills) : "",
          role === "employer" ? clean(data.company, 100) : ""
        )
        .run();
    } catch (error) {
      if (String(error).toLowerCase().includes("unique")) {
        return json(
          { error: "An account with this email already exists." },
          409
        );
      }

      throw error;
    }

    const user = await env.DB.prepare(
      "SELECT id, name, email, role, skills, company FROM users WHERE id = ?"
    )
      .bind(result.meta.last_row_id)
      .first();

    const session = await createSession(env, user);

    return json(userView(user), 201, {
      "set-cookie": session.header,
    });
  }

  // LOGIN
  if (path === "/api/login" && method === "POST") {
    const email = clean(data?.email, 150).toLowerCase();

    const password =
      typeof data?.password === "string" ? data.password : "";

    const user = await env.DB.prepare(
      "SELECT * FROM users WHERE email = ?"
    )
      .bind(email)
      .first();

    if (
      !user ||
      !(await verifyPassword(password, user.password_hash))
    ) {
      return json(
        { error: "Incorrect email or password." },
        401
      );
    }

    const session = await createSession(env, user);

    return json(userView(user), 200, {
      "set-cookie": session.header,
    });
  }

  // LOGOUT
  if (path === "/api/logout" && method === "POST") {
    const session = await getSession(request, env);

    if (session) {
      await env.DB.prepare(
        "DELETE FROM sessions WHERE id = ?"
      )
        .bind(session.id)
        .run();
    }

    return json(
      { ok: true },
      200,
      { "set-cookie": cookieHeader("", 0) }
    );
  }

  // CURRENT USER
  if (path === "/api/me" && method === "GET") {
    const auth = await requireUser(request, env);

    return auth.error || json(userView(auth.user));
  }

  // UPDATE PROFILE
  if (path === "/api/profile" && method === "PATCH") {
    const auth = await requireUser(request, env);

    if (auth.error) return auth.error;

    const name = clean(data?.name, 100);

    if (!name) {
      return json({ error: "Name is required." }, 400);
    }

    await env.DB.prepare(
      "UPDATE users SET name = ?, skills = ?, company = ? WHERE id = ?"
    )
      .bind(
        name,
        clean(data.skills),
        clean(data.company, 100),
        auth.user.id
      )
      .run();

    const updated = await env.DB.prepare(
      "SELECT id, name, email, role, skills, company FROM users WHERE id = ?"
    )
      .bind(auth.user.id)
      .first();

    return json(userView(updated));
  }

  // VIEW JOBS
  if (path === "/api/jobs" && method === "GET") {
    const auth = await requireUser(request, env);

    if (auth.error) return auth.error;

    const { results } = await env.DB.prepare(
      "SELECT jobs.*, users.company, users.name AS employer_name FROM jobs JOIN users ON users.id = jobs.employer_id ORDER BY jobs.id DESC"
    ).all();

    return json(
      results.map((job) => ({
        ...job,
        match:
          auth.user.role === "student"
            ? calculateMatch(auth.user.skills, job.skills)
            : null,
      }))
    );
  }

  // POST JOB
  if (path === "/api/jobs" && method === "POST") {
    const auth = await requireUser(
      request,
      env,
      "employer"
    );

    if (auth.error) return auth.error;

    const title = clean(data?.title, 120);
    const description = clean(data?.description, 2000);

    if (!title || !description) {
      return json(
        { error: "Job title and description are required." },
        400
      );
    }

    const result = await env.DB.prepare(
      "INSERT INTO jobs (employer_id, title, description, skills, location, type) VALUES (?, ?, ?, ?, ?, ?)"
    )
      .bind(
        auth.user.id,
        title,
        description,
        clean(data.skills, 500),
        clean(data.location, 120),
        clean(data.type, 50)
      )
      .run();

    return json({ id: result.meta.last_row_id }, 201);
  }

  // DELETE JOB
  const deleteJobMatch = path.match(/^\/api\/jobs\/(\d+)$/);

  if (deleteJobMatch && method === "DELETE") {
    const auth = await requireUser(
      request,
      env,
      "employer"
    );

    if (auth.error) return auth.error;

    const jobId = Number(deleteJobMatch[1]);

    const job = await env.DB.prepare(
      "SELECT id FROM jobs WHERE id = ? AND employer_id = ?"
    )
      .bind(jobId, auth.user.id)
      .first();

    if (!job) {
      return json({ error: "Job not found." }, 404);
    }

    await env.DB.prepare(
      "DELETE FROM jobs WHERE id = ?"
    )
      .bind(jobId)
      .run();

    return json({ ok: true });
  }

  // APPLY FOR JOB
  const applyMatch = path.match(/^\/api\/jobs\/(\d+)\/apply$/);

  if (applyMatch && method === "POST") {
    const auth = await requireUser(
      request,
      env,
      "student"
    );

    if (auth.error) return auth.error;

    const jobId = Number(applyMatch[1]);

    const job = await env.DB.prepare(
      "SELECT id FROM jobs WHERE id = ?"
    )
      .bind(jobId)
      .first();

    if (!job) {
      return json({ error: "Job not found." }, 404);
    }

    try {
      await env.DB.prepare(
        "INSERT INTO applications (job_id, student_id) VALUES (?, ?)"
      )
        .bind(jobId, auth.user.id)
        .run();
    } catch (error) {
      if (String(error).toLowerCase().includes("unique")) {
        return json(
          { error: "You have already applied for this job." },
          409
        );
      }

      throw error;
    }

    return json({ ok: true }, 201);
  }

  // VIEW APPLICATIONS
  if (path === "/api/applications" && method === "GET") {
    const auth = await requireUser(request, env);

    if (auth.error) return auth.error;

    if (auth.user.role === "student") {
      const { results } = await env.DB.prepare(
        "SELECT applications.*, jobs.title, jobs.location FROM applications JOIN jobs ON jobs.id = applications.job_id WHERE applications.student_id = ? ORDER BY applications.id DESC"
      )
        .bind(auth.user.id)
        .all();

      return json(results);
    }

    const { results } = await env.DB.prepare(
      "SELECT applications.*, jobs.title, users.name AS student_name, users.email AS student_email, users.skills AS student_skills FROM applications JOIN jobs ON jobs.id = applications.job_id JOIN users ON users.id = applications.student_id WHERE jobs.employer_id = ? ORDER BY applications.id DESC"
    )
      .bind(auth.user.id)
      .all();

    return json(results);
  }

  // UPDATE APPLICATION STATUS
  const applicationMatch = path.match(
    /^\/api\/applications\/(\d+)$/
  );

  if (applicationMatch && method === "PATCH") {
    const auth = await requireUser(
      request,
      env,
      "employer"
    );

    if (auth.error) return auth.error;

    const applicationId = Number(applicationMatch[1]);
    const status = data?.status;

    if (!["Accepted", "Rejected", "Pending"].includes(status)) {
      return json(
        { error: "Provide a valid application status." },
        400
      );
    }

    const application = await env.DB.prepare(
      "SELECT applications.id FROM applications JOIN jobs ON jobs.id = applications.job_id WHERE applications.id = ? AND jobs.employer_id = ?"
    )
      .bind(applicationId, auth.user.id)
      .first();

    if (!application) {
      return json(
        { error: "Application not found." },
        404
      );
    }

    await env.DB.prepare(
      "UPDATE applications SET status = ? WHERE id = ?"
    )
      .bind(status, applicationId)
      .run();

    return json({ ok: true });
  }

  return json({ error: "Not found." }, 404);
}

export default {
  async fetch(request, env) {
    try {
      if (
        !env.SESSION_SECRET ||
        env.SESSION_SECRET.length < 32
      ) {
        return json(
          {
            error:
              "Server setup incomplete: add a SESSION_SECRET of at least 32 characters in Cloudflare Worker secrets.",
          },
          500
        );
      }

      if (new URL(request.url).pathname.startsWith("/api/")) {
        return await api(request, env);
      }

      const response = await env.ASSETS.fetch(request);
      const headers = new Headers(response.headers);

      headers.set("X-Content-Type-Options", "nosniff");
      headers.set(
        "Referrer-Policy",
        "strict-origin-when-cross-origin"
      );
      headers.set("X-Frame-Options", "DENY");

      return new Response(response.body, {
        status: response.status,
        headers,
      });
    } catch (error) {
      console.error("StudentMatch request failed:", error);

      return json(
        { error: "An unexpected server error occurred." },
        500
      );
    }
  },
};
