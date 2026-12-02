# Repair notes

- Reformatted the frontend and backend into readable, consistently indented source files.
- Fixed registration validation feedback and made the login/register mode easier to follow.
- Improved frontend request errors, loading states, filtering, and empty-state messages.
- Added session regeneration on login and registration to reduce session-fixation risk.
- Added server-side validation for profile, job, application, interview, and identifier inputs.
- Made duplicate job applications return a clear HTTP 409 response.
- Made job deletion transactional and return 404 when an administrator targets a missing job.
- Restricted resume access to the owning student and employers with an application relationship; administrators do not receive resume access by default.
- Added upload count/field limits and PDF signature checking, plus cleanup of replaced/rejected uploads.
- Upgraded Multer from the legacy 1.x line to 2.5.0 to address the current 2026 security advisories.
- Added production enforcement for `SESSION_SECRET`, safer response headers, and generic API error responses.
- Updated documentation and synchronized both package manifests.

This is a source-level repair based on the uploaded Repomix export. The original export did not include a lockfile, database, uploaded resumes, or runtime test fixtures, so a full integration test against the original environment was not possible.
