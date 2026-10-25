# StudentMatch — Student Job Matching System

## Setup
1. Install Node.js 20 or newer.
2. Open this folder in VS Code terminal.
3. Run `npm install`.
4. Set environment variables `SESSION_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` to enable an admin login (password at least 8 characters). Example (PowerShell): `$env:SESSION_SECRET="change-this-to-a-long-random-value"; $env:ADMIN_EMAIL="admin@example.com"; $env:ADMIN_PASSWORD="use-a-strong-password"`.
5. Run `npm start`. Open http://localhost:3000.

Students and employers can register through the website. Admin accounts are created only from the environment variables at server startup. Database `studentmatch.db` and private `uploads/` directory are created automatically.

## Features
- Student/employer registration and login; admin overview and job moderation
- Student skills and skill-match percentage
- Job posting, searching, filtering and applications
- Employer review and application status updates
- Student PDF resume upload (2 MB maximum), employer access for applicants only
- In-app notifications and interview scheduling

## Notes
Classroom demo, not production-ready. Before deployment: use persistent session store, CSRF protection, rate limiting, email verification, employer approval/verification, malware scanning of uploaded PDFs, stricter validation, and HTTPS. Current employer verification is NOT implemented; employers can self-register.
