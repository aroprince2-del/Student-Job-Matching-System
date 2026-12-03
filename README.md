# StudentMatch — Cloudflare Workers + D1 edition

This version keeps the core project features:
- Student and employer registration/login
- Student profile and skills
- Employer job posting and deletion
- Job search and job-type filtering
- Basic skills-based match percentage
- Student job applications
- Employer application status updates

Removed from this simplified edition: PDF resume upload, interview scheduling, notifications, and admin dashboard.

## Important
This is a Cloudflare Workers adaptation. It is not deployed until you create a D1 database, replace the placeholder database ID in `wrangler.jsonc`, initialize the schema, and deploy. Do not click Deploy in the Cloudflare dashboard using the old configuration.

## 1. Requirements
- Node.js 20 or newer
- A Cloudflare account

## 2. Install dependencies
```bash
npm install
```

## 3. Create the D1 database
```bash
npx wrangler d1 create studentmatch-db
```
Copy the `database_id` from the command output into `wrangler.jsonc`, replacing:
`REPLACE_WITH_YOUR_D1_DATABASE_ID`

Keep the binding name as `DB` and database name as `studentmatch-db`.

## 4. Create the database tables
For local testing:
```bash
npm run db:local
```
For the live Cloudflare database:
```bash
npm run db:remote
```

## 5. Add a session signing secret
Create a `.dev.vars` file for local development:
```text
SESSION_SECRET="replace-this-with-a-long-random-secret"
```
Do not commit `.dev.vars` to GitHub. In Cloudflare Dashboard, open the Worker > Settings > Variables and Secrets, add `SESSION_SECRET` as a secret, and use a long random value.

## 6. Test locally
```bash
npm run dev
```
Open the local URL Wrangler prints.

## 7. Deploy
```bash
npm run deploy
```
Cloudflare will provide a free `*.workers.dev` address once the Worker is deployed and the account subdomain is enabled.

## GitHub / Cloudflare dashboard
Commit and push these updated files to the existing GitHub repository. In Cloudflare Workers Builds, configure the repository root as `/`, build command as `npm install`, and deploy command as `npm run deploy`. Make sure the D1 database exists and `wrangler.jsonc` contains its real ID before the first deployment.

## Security notes
- Passwords are stored as PBKDF2-SHA-256 hashes, not plain text.
- Session IDs are signed and stored in D1; the browser cookie is HttpOnly, Secure, and SameSite=Lax.
- Use HTTPS (the `workers.dev` domain provides HTTPS).
- This is a student project starter, not a substitute for a professional security review before handling real personal data.
