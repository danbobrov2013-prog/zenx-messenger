# ZENX MESSENGER

Dark, responsive messenger by ZENX Technologies. Built with React, TypeScript, Vite, Framer Motion, Lucide and Capacitor for Android.

## Current milestone

- Responsive dark messenger UI and local demo mode.
- Android debug APK built by GitHub Actions.
- Supabase backend foundation: Auth client configuration, database schema, row-level security and realtime publication setup.
- Profile bio support with a 160-character database constraint.

The app remains in local demo mode until a Supabase project is configured and the authentication/chat UI is connected. Do not present local demo messages as messages delivered to another user.

## Stack

- React + TypeScript + Vite
- Capacitor 7 (Android)
- Supabase JS v2 (Auth, Postgres, Realtime)
- Framer Motion and Lucide icons

## Run locally

```bash
npm install
cp .env.example .env.local
npm run dev
```

Fill `.env.local` with the Supabase Project URL and Publishable key from your project settings.

## Supabase setup

1. Create a Supabase project.
2. Open **SQL Editor** and apply every file in `supabase/migrations/` in filename order. The latest migrations include profile photo storage, group creation/invitations, shared pins and group-member moderation (`0024_group_member_moderation.sql`).
3. Copy the Project URL and **publishable** key into `.env.local`.
4. For Android APK builds, add GitHub Actions repository variables named `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, then expose them to the `npm run build` step in the workflow.
5. Never put a Supabase `service_role` or secret key in the Android app, frontend source, or GitHub Actions variables used by Vite.

The migrations create profiles, direct and group conversations, memberships and messages. Row Level Security restricts conversations and messages to their members. Direct and group chats are created through validated RPC functions. Group owners can promote/demote administrators and remove any other member; group admins can remove regular members only. These permissions are enforced by security-definer RPCs in PostgreSQL, not only by hidden UI controls. Messages and membership changes are enabled for Supabase Realtime. Profile photos use a public avatar bucket with authenticated per-user upload and deletion policies.

## Build Android APK

GitHub Actions runs on pushes to `main` and manual dispatches. Download the `ZENX-MESSENGER-APK` artifact from the successful workflow run. This is a debug APK.

## Roadmap

1. Responsive UI prototype and Android packaging
2. Supabase Auth and ZENX ID profiles
3. Realtime direct messaging
4. Groups, attachments and push notifications
5. Release signing and production hardening


## Web Push notifications

ZENX now supports browser/PWA background notifications through the Web Push protocol.

1. Generate one VAPID key pair and keep it stable:
   \`npx --yes web-push@3.6.7 generate-vapid-keys --json\`
2. Add the **public** key as the GitHub Actions repository variable \`VITE_VAPID_PUBLIC_KEY\`. For local builds, put the same value in \`.env.local\`.
3. In Supabase Dashboard → Edge Functions → Secrets, set:
   - \`VAPID_PUBLIC_KEY\` — the same public key.
   - \`VAPID_PRIVATE_KEY\` — the private key; never put it in GitHub, frontend code, or a Vite variable.
   - \`VAPID_SUBJECT\` — a real contact URI such as \`mailto:you@your-domain.example\`.
4. The \`push_subscriptions\` and \`push_notification_deliveries\` tables are created by migration \`0025_web_push_subscriptions.sql\`. The \`send-push-notification\` Edge Function validates the sender and message membership before delivery.

Push payloads contain a generic message notice and conversation ID only; message text and attachments are not sent in the push payload. Subscription records are protected by per-user RLS. Delivery de-duplication is server-only.

**Platform note:** this implementation targets HTTPS browsers and installed PWAs that expose the Web Push API. Native Capacitor Android WebView push requires a separate FCM/Capacitor integration and is not claimed to work from this Web Push implementation.
