# Affiliate Chat Box: web frontend

Next.js (App Router) frontend for affiliatechatbox.com: public post feed, member
directory, partners, and 1:1 chat. It talks to a separate Express backend (REST +
Socket.IO) and to Firebase (Firestore chat, Storage, Auth for chat and phone OTP,
Cloud Messaging for web push). There are no API routes in this repository.

## Read this first

**`AGENTS.md`: this is not the Next.js you may know.** The pinned Next.js version has
breaking changes (for example `src/proxy.ts` instead of `middleware.ts`, and route
`params` are Promises). Read the matching guide in `node_modules/next/dist/docs/`
before changing framework-level code.

## Requirements

- Node.js 20.9 or newer, npm
- A running backend and a Firebase web app (same Firebase project as the mobile app)

## Setup

```bash
npm ci
cp .env.example .env.local   # then fill in the values
npm run dev                  # http://localhost:3000
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Generates the messaging service worker, then `next dev` |
| `npm run build` | CSP sync check + service worker generation (`prebuild`), then `next build --webpack` |
| `npm run start` | Serves the production build |
| `npm run lint` | ESLint |
| `npm run check:csp` | Fails if the CSP in `netlify.toml` differs from `src/lib/security-headers.ts` |

The build is pinned to webpack (`next build --webpack`); do not switch bundler
without testing.

## Environment variables (names only)

Set these in `.env.local` for development and in the Netlify site settings for
deploys. Never commit values. All `NEXT_PUBLIC_*` values are compiled into the client
bundle at build time, so changing one needs a new deploy.

| Name | Purpose |
|---|---|
| `NEXT_PUBLIC_API_URL` | Backend base URL (a production default is built in) |
| `NEXT_PUBLIC_WEB_APP_ORIGIN` | Public site origin for sitemap, robots and share previews |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Google sign-in |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID`, `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID`, `NEXT_PUBLIC_FIREBASE_APP_ID` | Firebase web config. **All six are required: the build fails without them** |
| `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` | Optional |
| `NEXT_PUBLIC_FIREBASE_VAPID_KEY` | Web push |
| `NEXT_PUBLIC_FIREBASE_PHONE_TEST_MODE` | Firebase test phone numbers only. Must stay unset in production |
| `NEXT_PUBLIC_PHONE_DEFAULT_DIAL` | Optional default dial code |
| `NEXT_PUBLIC_ANDROID_APP_URL`, `NEXT_PUBLIC_IOS_APP_URL` | Optional store links |
| `NEXT_PUBLIC_LINKEDIN_COMMUNITY_URL` | Optional header link |

## Build and deploy (Netlify)

- The site deploys to Netlify from the GitHub repository. `netlify.toml` holds the
  security headers and the http to https redirects; `netlify/edge-functions/waf.ts`
  blocks scanner traffic. The build command and Node version are set in the Netlify
  UI, not in this repository.
- The Netlify build command must be `npm run build` so that `prebuild` runs. It
  generates `public/firebase-messaging-sw.js` (git-ignored, needed for web push) from
  the `NEXT_PUBLIC_FIREBASE_*` variables.
- The build prerenders `sitemap.xml`, which calls the backend. If the backend is
  unreachable during the build, the build fails.

## Things that are easy to break

- **Content-Security-Policy exists twice** and both copies are enforced in
  production: `netlify.toml` and `src/lib/security-headers.ts`. Adding any external
  host (script, image, API, iframe) means editing both. `npm run check:csp` prints
  the exact line to paste into `netlify.toml`.
- Use the RTK Query endpoints in `src/store/endpoints/` for backend calls so the
  JWT, input validation, and session handling (401 / suspension) apply.
- Chat data lives in Firestore (`src/lib/firebase-chat.ts`). Security rules and
  indexes are managed in the Firebase console, not here.
- `/admin` is the "Contact Admin" support chat for users, not an admin panel.
