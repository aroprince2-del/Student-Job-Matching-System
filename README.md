# StudentMatch — Student Job Matching System

StudentMatch is a small classroom demonstration app for students looking for opportunities and employers posting student-friendly jobs. It uses Node.js, Express, SQLite, and plain HTML/CSS/JavaScript.

## Requirements

- Node.js 20 or newer
- npm

## Setup

1. Open the project folder in a terminal.
2. Install dependencies:

   ```powershell
   npm install
   ```

3. (Optional) Configure an administrator account before the first launch. PowerShell example:

   ```powershell
   $env:SESSION_SECRET = "replace-with-a-long-random-secret"
   $env:ADMIN_EMAIL = "admin@example.com"
   $env:ADMIN_PASSWORD = "use-a-strong-password"
   ```

   The admin account is created only if that email does not already exist. Set `SESSION_SECRET` to a long, random value for deployments. The app refuses to start in production mode without it.

4. Start the server:

   ```powershell
   npm start
   ```

5. Open <http://localhost:3000>.

The SQLite database (`studentmatch.db`) and private resume directory (`uploads/`) are created automatically. Both are excluded from Git.

## Features

- Student and employer registration/login
- Admin overview and job moderation
- Student profiles and comma-separated skill matching
- Job posting, searching, filtering, and applications
- Employer application review and status updates
- PDF resume uploads (2 MB maximum) with applicant-only employer access
- In-app notifications and interview scheduling

## Development checks

Run JavaScript syntax checks with:

```powershell
npm run check
```

## Important limitations

This remains a classroom/demo application, not a production-ready hiring platform. The default `express-session` MemoryStore is suitable only for local development and is not designed for production. A deployment should add a persistent session store, CSRF protection, login rate limiting, email verification, employer verification, malware scanning and deeper PDF validation, database backups, HTTPS, and operational monitoring. Employer accounts can currently self-register.

The resume check verifies the PDF signature, not whether the document is safe or well-formed. Do not upload sensitive real-world resumes to an untrusted deployment.
