"use strict";

const $ = (id) => document.getElementById(id);

let currentUser = null;
let isRegistering = false;
let allJobs = [];

async function api(url, method = "GET", data) {
  const options = {
    method,
    headers: {},
    credentials: "same-origin",
  };

  if (data !== undefined) {
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(data);
  }

  const response = await fetch(url, options);
  const contentType = response.headers.get("content-type") || "";
  const result = contentType.includes("application/json")
    ? await response.json()
    : null;

  if (!response.ok) {
    throw new Error(result?.error || `Request failed (${response.status}).`);
  }

  return result;
}

function show(message, isError = false) {
  const notice = $("notice");
  notice.textContent = message;
  notice.style.color = isError ? "#b42318" : "#147d52";
}

function createNode(tag, text = "", className = "") {
  const element = document.createElement(tag);
  element.textContent = text ?? "";
  if (className) element.className = className;
  return element;
}

function createButton(label, onClick) {
  const element = createNode("button", label);
  element.type = "button";
  element.addEventListener("click", onClick);
  return element;
}

function setBusy(form, busy) {
  const submit = form.querySelector('button[type="submit"], button:not([type])');
  if (submit) submit.disabled = busy;
}

function switchMode(registering) {
  isRegistering = registering;
  $("registration").hidden = !registering;
  $("registerName").required = registering;
  $("submitAuth").textContent = registering ? "Create Account" : "Login";
  $("authForm").reset();
  show("");
}

$("loginTab").addEventListener("click", () => switchMode(false));
$("registerTab").addEventListener("click", () => switchMode(true));

$("authForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const fields = new FormData(form);
  const payload = {
    email: fields.get("email"),
    password: fields.get("password"),
  };

  if (isRegistering) {
    payload.name = fields.get("name");
    payload.role = fields.get("role");
    payload.skills = payload.role === "student" ? fields.get("extra") : "";
    payload.company = payload.role === "employer" ? fields.get("extra") : "";
  }

  setBusy(form, true);
  try {
    currentUser = await api(isRegistering ? "/api/register" : "/api/login", "POST", payload);
    show(isRegistering ? "Account created successfully." : "Welcome back!");
    await render();
  } catch (error) {
    show(error.message, true);
  } finally {
    setBusy(form, false);
  }
});

$("logout").addEventListener("click", async () => {
  try {
    await api("/api/logout", "POST");
    currentUser = null;
    allJobs = [];
    show("You have been logged out.");
    await render();
  } catch (error) {
    show(error.message, true);
  }
});

$("profileForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    currentUser = await api("/api/profile", "PATCH", Object.fromEntries(new FormData(form)));
    show("Profile saved.");
    await render();
  } catch (error) {
    show(error.message, true);
  }
});

$("jobForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  try {
    await api("/api/jobs", "POST", Object.fromEntries(new FormData(form)));
    form.reset();
    show("Job published.");
    await Promise.all([loadJobs(), loadApplications()]);
  } catch (error) {
    show(error.message, true);
  }
});

$("resumeForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector("button");
  const data = new FormData(form);

  submit.disabled = true;
  try {
    const response = await fetch("/api/resume", {
      method: "POST",
      body: data,
      credentials: "same-origin",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Resume upload failed.");
    show("Resume uploaded successfully.");
    form.reset();
  } catch (error) {
    show(error.message, true);
  } finally {
    submit.disabled = false;
  }
});

$("jobSearch").addEventListener("input", drawJobs);
$("jobTypeFilter").addEventListener("change", drawJobs);

$("readNotifications").addEventListener("click", async () => {
  try {
    await api("/api/notifications/read", "POST");
    await loadNotifications();
    show("Notifications marked as read.");
  } catch (error) {
    show(error.message, true);
  }
});

async function render() {
  const loggedIn = Boolean(currentUser);
  $("auth").hidden = loggedIn;
  $("dashboard").hidden = !loggedIn;
  $("logout").hidden = !loggedIn;
  $("identity").textContent = loggedIn
    ? `${currentUser.name} (${currentUser.role})`
    : "";

  if (!loggedIn) return;

  $("greeting").textContent = `Hello, ${currentUser.name}!`;
  $("postPanel").hidden = currentUser.role !== "employer";
  $("resumePanel").hidden = currentUser.role !== "student";
  $("adminPanel").hidden = currentUser.role !== "admin";
  $("profileForm").parentElement.hidden = currentUser.role === "admin";

  if (currentUser.role === "student") {
    $("myResume").href = `/api/resume/${encodeURIComponent(currentUser.id)}`;
  }

  const profile = $("profileForm");
  profile.elements.name.value = currentUser.name || "";
  profile.elements.skills.value = currentUser.skills || "";
  profile.elements.company.value = currentUser.company || "";

  const tasks = [loadJobs(), loadApplications(), loadNotifications(), loadInterviews()];
  if (currentUser.role === "admin") tasks.push(loadAdmin());

  try {
    await Promise.all(tasks);
  } catch (error) {
    show(error.message, true);
  }
}

async function loadJobs() {
  allJobs = await api("/api/jobs");
  drawJobs();
}

function drawJobs() {
  const query = $("jobSearch").value.trim().toLowerCase();
  const type = $("jobTypeFilter").value;
  const jobs = allJobs.filter((job) => {
    const searchable = [job.title, job.description, job.skills, job.location, job.company, job.employer_name]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return (!type || job.type === type) && searchable.includes(query);
  });

  const container = $("jobs");
  container.replaceChildren();

  if (!jobs.length) {
    container.append(createNode("p", allJobs.length ? "No jobs match your search." : "No jobs posted yet."));
    return;
  }

  for (const job of jobs) {
    const card = createNode("article", "", "job");
    card.append(
      createNode("h4", job.title),
      createNode("p", `${job.company || job.employer_name || "Employer"} • ${job.location || "Location not specified"}`, "muted"),
      createNode("p", job.description),
      createNode("p", `Required skills: ${job.skills || "Not specified"}`),
      createNode("span", job.type || "Job", "tag"),
    );

    if (currentUser.role === "student") {
      card.append(createNode("p", `Skill match: ${job.match ?? 0}%`, "score"));
      const apply = createButton("Apply", async () => {
        apply.disabled = true;
        try {
          await api(`/api/jobs/${encodeURIComponent(job.id)}/apply`, "POST");
          show("Application submitted.");
          await loadApplications();
        } catch (error) {
          show(error.message, true);
        } finally {
          apply.disabled = false;
        }
      });
      card.append(apply);
    } else if (currentUser.role === "admin") {
      card.append(createButton("Remove Job", async () => {
        if (!confirm("Remove this job and its applications?")) return;
        try {
          await api(`/api/admin/jobs/${encodeURIComponent(job.id)}`, "DELETE");
          show("Job removed.");
          await render();
        } catch (error) {
          show(error.message, true);
        }
      }));
    } else if (Number(job.employer_id) === Number(currentUser.id)) {
      card.append(createButton("Delete Job", async () => {
        if (!confirm("Delete this job and its applications?")) return;
        try {
          await api(`/api/jobs/${encodeURIComponent(job.id)}`, "DELETE");
          show("Job deleted.");
          await render();
        } catch (error) {
          show(error.message, true);
        }
      }));
    }

    container.append(card);
  }
}

async function loadApplications() {
  const applications = await api("/api/applications");
  const container = $("applications");
  container.replaceChildren();
  $("applicationHeading").textContent = currentUser.role === "student"
    ? "My Applications"
    : "Received Applications";

  if (!applications.length) {
    container.append(createNode("p", "No applications yet."));
    return;
  }

  for (const application of applications) {
    const card = createNode("article", "", "application");
    card.append(createNode("h4", application.title));

    if (currentUser.role === "employer") {
      card.append(createNode("p", `${application.student_name} • ${application.student_email} • Skills: ${application.student_skills || "None"}`));
      const resumeLink = createNode("a", "View Resume (if uploaded)");
      resumeLink.href = `/api/resume/${encodeURIComponent(application.student_id)}`;
      resumeLink.target = "_blank";
      resumeLink.rel = "noopener noreferrer";
      card.append(resumeLink);
    }

    card.append(createNode("p", `Status: ${application.status}`, "score"));

    if (currentUser.role === "employer") {
      for (const status of ["Accepted", "Rejected", "Pending"]) {
        card.append(createButton(status, async () => {
          try {
            await api(`/api/applications/${encodeURIComponent(application.id)}`, "PATCH", { status });
            show(`Application marked ${status.toLowerCase()}.`);
            await loadApplications();
          } catch (error) {
            show(error.message, true);
          }
        }));
      }

      card.append(createButton("Schedule Interview", async () => {
        const scheduledAt = prompt("Interview date/time (YYYY-MM-DDTHH:MM), e.g. 2026-12-10T14:00");
        if (!scheduledAt) return;
        const details = prompt("Interview details or meeting location:") || "";
        try {
          await api("/api/interviews", "POST", {
            application_id: application.id,
            scheduled_at: scheduledAt,
            details,
          });
          show("Interview scheduled.");
          await loadInterviews();
        } catch (error) {
          show(error.message, true);
        }
      }));
    }

    container.append(card);
  }
}

async function loadNotifications() {
  const notifications = await api("/api/notifications");
  const container = $("notifications");
  container.replaceChildren();

  for (const notification of notifications) {
    const date = notification.created_at
      ? new Date(`${notification.created_at.replace(" ", "T")}Z`).toLocaleString()
      : "";
    container.append(createNode("article", `${notification.read ? "" : "● "}${notification.message}${date ? ` — ${date}` : ""}`));
  }

  if (!notifications.length) container.append(createNode("p", "No notifications."));
}

async function loadInterviews() {
  const interviews = await api("/api/interviews");
  const container = $("interviews");
  container.replaceChildren();

  for (const interview of interviews) {
    const date = new Date(interview.scheduled_at).toLocaleString();
    container.append(createNode("article", `${interview.title} — ${date} — ${interview.details || "No additional details"}`));
  }

  if (!interviews.length) container.append(createNode("p", "No interviews scheduled."));
}

async function loadAdmin() {
  const data = await api("/api/admin/summary");
  $("adminSummary").textContent = `Students: ${data.students} | Employers: ${data.employers} | Jobs: ${data.jobs} | Applications: ${data.applications}`;
  const container = $("adminUsers");
  container.replaceChildren();

  for (const user of data.users) {
    container.append(createNode("p", `${user.name} — ${user.email} (${user.role})`));
  }
}

(async function initialize() {
  try {
    currentUser = await api("/api/me");
    await render();
  } catch (error) {
    currentUser = null;
    await render();
    show(error.message, true);
  }
})();
