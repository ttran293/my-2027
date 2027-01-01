# my 2027

## Local checks

Use Node 24. Install with `npm ci`, then run `npm test` and `npm run build`.
The tests use mock responses for authentication and the shared limiter. No credentials are required for the tests.

- Development uses `npm run dev -- --hostname 127.0.0.1 --port 3027` and the PIN in `.env`.
- A local production build uses `npm run start -- --hostname 127.0.0.1 --port 3028` and the PIN in `.env.production.local`.
- Both use the existing Nhost journal. Saving and deleting entries changes real data. Visitors can read the dates, scores, notes and photos of recorded days in 2027. The server resolves each photo from its entry.
- Local login uses an in-memory limit. A server restart resets this counter.

## Future Vercel deployment

Use the Next.js preset with the project root as the build directory. Use Production scope for credentials. Leave previews disconnected from private data.

| Setting | Value |
| --- | --- |
| NHOST_SUBDOMAIN, NHOST_REGION | Existing project identifiers, exposed in the client build |
| JOURNAL_EMAIL, JOURNAL_PASSWORD | Existing dedicated account from the local .env |
| JOURNAL_PASSCODE | Fresh random six-digit PIN, kept as text |
| JOURNAL_ORIGIN | Optional extra HTTPS origin for a custom domain |
| UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN | Private Upstash Redis REST endpoint and read/write token |

Keep the Nhost admin secret local. Never upload .env files. The app needs no admin credential for normal use.
Do not rerun provisioning against the existing project. Preserve the existing account so the public view continues to reference its ID.

On Vercel the login handler matches the request origin and host against VERCEL_URL, VERCEL_BRANCH_URL, VERCEL_PROJECT_PRODUCTION_URL or JOURNAL_ORIGIN. Enable automatic system environment variables or set JOURNAL_ORIGIN explicitly. The shared limiter uses one budget for the single owner and counts all well-formed attempts, including successful sign-ins. Limits are five per calendar minute and twenty per clock hour. Anonymous users could exhaust this budget. If the Redis service is missing or unavailable, login fails closed. Redeploy after changing any project variables.

Before relying on the hosted version, test logged-out access, PIN entry, session refresh, sign-out and a photo round-trip with a disposable entry. Check that guests can see the note and photo but cannot edit the entry. Production credentials and shared limits have only been tested locally with mocks.

## Interaction

Tap or click the title to sign in or out. Slide a finger across the grid to preview dates. Tap a saved date to open it. Swipe horizontally through recorded dates, or use left and right arrows. Escape closes the dialog. Signed-in users tap any date to edit. Guests tapping an empty day sign in and continue directly to that date.
