# Security Policy

## Supported versions

The current default branch is the supported development version.

## Reporting a vulnerability

Please do not publish credentials, access tokens, private messages, or exploitable details in a public issue. If GitHub private vulnerability reporting is enabled for this repository, use Security → Report a vulnerability. Otherwise, contact the repository maintainer privately through GitHub.

Include the affected component, impact, and a minimal reproduction. Do not include real user data.

## Current security boundaries

- Supabase Row Level Security restricts conversations and message access to conversation members.
- Chat attachments are stored in a private bucket and signed download URLs expire after 10 minutes.
- The browser uses the Supabase PKCE authentication flow.
- New account passwords are checked in the client for a minimum length of 10 characters; the Supabase Auth password policy must also be configured in the project dashboard.
- End-to-end encryption is not implemented. Messages are protected by transport encryption and database access policies, but the service can access stored message content. Do not describe this as E2EE.
- WebRTC call signaling is access-controlled. A TURN relay and real-world call testing are still required before describing calls as production-ready.

Security checks run through GitHub Actions using npm audit.
