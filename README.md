# my 2027

## Local checks

Use Node 24. Install with `npm ci`, then run `npm test` and `npm run build`.
The tests use mock responses for authentication and the shared limiter. No credentials are required for the tests.

- Development uses `npm run dev -- --hostname 127.0.0.1 --port 3027`.
- A local production build uses `npm run start -- --hostname 127.0.0.1 --port 3028`.
- Both use the existing Nhost journal. Saving and deleting entries changes real data. Visitors can read the dates, scores, notes and photos of recorded days in 2027. The server resolves each photo from its entry.
- Local and hosted sign-ins share Nhost attempt limits and replay protection.

## Pair an authenticator

Editing lasts for the current page only. Reloading, opening another tab or returning to a signed-in page through browser history requires a fresh code. Switching apps while the page remains open keeps the editor available so you can select a photo. Tap the title to sign out before handing over your device.

1. Run `node authenticator.mjs` locally. It creates a random 160-bit key in `.env.local` on first use and reuses it on later runs.
2. Scan `.env.authenticator.png` with an authenticator app. The entry is My 2027 / Journal. Use a fresh six-digit code each time you sign in. Codes change every 30 seconds. A clock difference of one interval is allowed.
3. Save the key in a password manager for recovery and delete the QR image once paired. Anyone with the image or key can generate codes. Neither file belongs in Git or a deployment.
4. To recover on a new phone, restore the saved key as JOURNAL_TOTP_SECRET in `.env.local`, run the script again and scan the regenerated image. If a phone or key is compromised, move the old key out of the file, run the script to create a new one, pair again and update Vercel. Revoke existing sessions and retire old deployments separately. Changing the key only affects new sign-ins.

The server checks TOTP before signing in to Nhost. Public entries still use the existing server account. Enabling Nhost account MFA separately would break that flow.

## Vercel deployment

Use the Next.js preset with the project root as the build directory. Use Production scope for credentials. Leave previews disconnected from private data.

| Setting | Value |
| --- | --- |
| NHOST_SUBDOMAIN, NHOST_REGION | Existing project identifiers, exposed in the client build |
| JOURNAL_EMAIL, JOURNAL_PASSWORD | Existing dedicated account from the local .env |
| JOURNAL_TOTP_SECRET | Copy only the 32-character value from .env.local. Remove the obsolete JOURNAL_PASSCODE variable. |
| JOURNAL_ORIGIN | Optional extra HTTPS origin for a custom domain |
| NHOST_ADMIN_SECRET | Server-only Hasura secret for the shared sign-in limit and replay check |
| JOURNAL_S3_REGION, JOURNAL_S3_BUCKET | AWS region and bucket for journal photos |
| JOURNAL_S3_ACCESS_KEY_ID, JOURNAL_S3_SECRET_ACCESS_KEY | Server-only AWS credentials with GetObject, PutObject and DeleteObject on the bucket's my-2027/* prefix |
| JOURNAL_ASSET_BASE_URL | Optional HTTPS asset origin serving the bucket root. Leave empty for private S3 reads. |

Photos upload only to S3. Nhost holds the journal text, ratings and a UUID in `s3_photo_id`. The server builds `my-2027/<date>/<uuid>.webp` from that reference. Public reads go through the memory route, so the bucket can stay private. Existing Nhost photo references remain readable. For an older database run `node --env-file=.env setup-s3.mjs` once before deploying the new code. The current project already has this change.

The existing project has the updated counter. For a fresh project or an upgrade from fixed PINs, run `node --env-file=.env setup-limiter.mjs` once from the project root. This installs and tests the counter without changing entries. Keep the admin secret strictly server-side. Never prefix it with NEXT_PUBLIC_ or upload .env files.
Do not rerun provisioning against the existing project. Preserve the existing account so the public view continues to reference its ID.

On Vercel the login handler matches the request origin and host against VERCEL_URL, VERCEL_BRANCH_URL, VERCEL_PROJECT_PRODUCTION_URL or JOURNAL_ORIGIN. Enable automatic system environment variables or set JOURNAL_ORIGIN explicitly. The shared limiter uses one budget for the single owner and counts all well-formed attempts, including successful sign-ins. Limits are five in a rolling minute and twenty in a rolling hour. Anonymous users could exhaust this budget. If the Nhost counter is missing or unavailable, login fails closed. Redeploy after changing any project variables.

Before relying on the hosted version, test logged-out access, authenticator sign-in, session refresh, sign-out and a photo round-trip with a disposable entry. Check that guests can see the note and photo but cannot edit the entry.

## Interaction

Tap or click the title to sign in or out. Slide a finger across the grid to preview dates. Tap a saved date to open it. Swipe horizontally through recorded dates, or use left and right arrows. Escape closes the dialog. Signed-in users tap any date to edit. Guests tapping an empty day sign in and continue directly to that date.
