# Deploying ile-api to Render

The API runs on Render as a Node web service. Postgres, Auth and Storage
stay on a hosted Supabase project. `render.yaml` at the repo root is the
Render Blueprint.

## What the API needs

These are the only environment variables `src/` reads at runtime:

| Variable | Value on Render | Notes |
|---|---|---|
| `DATABASE_URL` | secret, set in dashboard | Supavisor pooler, session mode, as `app_user` (see below) |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` | Also the JWKS source for JWT verification |
| `SUPABASE_ANON_KEY` | secret, set in dashboard | Used for Storage requests made with the user's JWT |
| `CORS_ORIGINS` | e.g. `https://app.example.com` | Comma-separated. Unset means no CORS headers. |
| `REQUIRE_VERIFICATION` | `false` | Landlord verification isn't built yet |
| `NODE_ENV` | `production` | |
| `HOST` | `0.0.0.0` | |
| `PORT` | (set by Render) | Don't set it yourself |

Never set these on the deployed API:

- `SUPABASE_SERVICE_ROLE_KEY`: it bypasses RLS, and the API never reads it.
- `SUPABASE_JWT_SECRET`: the API never reads it.
- `E2E_*` and `LERI_*`: they are for tests and the local demo only.

Demo preview stays off while `LERI_DEMO_PREVIEW` is unset. Even if it were
set, it refuses to start against anything except the isolated local stack
on `127.0.0.1:55322`.

## 1. Supabase project

1. Create a project at supabase.com and note its **project ref** and
   **region**.
2. From this repo, link the project and apply the migrations:

   ```sh
   supabase link --project-ref <project-ref>
   supabase db push
   ```

   **Don't use `--include-seed`.** `supabase/seed.sql` sets the well-known
   *local* `app_user` password and must never run against a hosted
   database.

3. Set the `app_user` password by hand. The migration creates the role
   with no password, so it cannot log in until you do this. Run it in the
   Supabase SQL editor, using a long random password that you store only in
   Render and your password manager:

   ```sql
   ALTER ROLE app_user WITH PASSWORD '<long-random-password>';
   ```

   If this project ran the migrations before the password was removed
   from them, `app_user` currently has the public dev password
   `app_user_local_dev`. Running the step above replaces it.

4. Check that the role is still restricted. Both columns must be `false`:

   ```sql
   SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'app_user';
   ```

## 2. Database URL (Supavisor, session mode)

Render's outbound network is IPv4-only, and Supabase's direct host
(`db.<ref>.supabase.co`) is IPv6-only. Use the **pooler** connection
string, in **session mode** on port **5432**:

```
postgresql://app_user.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres?sslmode=require&sslrootcert=./certs/supabase-ca.crt
```

- The username is `app_user.<project-ref>`. The pooler uses the suffix to
  route to your project.
- Use session mode, not transaction mode (6543). The RLS interceptor sets
  `app.current_user_id` per request with `set_config`, and session mode
  gives each pooled client a real Postgres session.
- If the password contains `@ : / ? #`, percent-encode it.
- **SSL:** in this `pg` version, `sslmode=require` means full certificate
  verification, including the hostname. Supabase's certificates chain to
  its own root CA, "Supabase Root 2021 CA", which Node doesn't trust by
  default. Without the CA file the connection fails with
  `SELF_SIGNED_CERT_IN_CHAIN`. The CA is committed at
  `certs/supabase-ca.crt`; it's a public certificate, valid until 2031-04-26.
  `sslrootcert=./certs/supabase-ca.crt` points `pg` at it. The path is
  relative to the working directory, which is the repo root on Render.
  SHA-256 fingerprint:
  `80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA`.
  It matches both Supabase's download (dashboard → Project Settings →
  Database → SSL Configuration) and the root the pooler presents.

  Don't switch to `sslmode=no-verify`: that turns certificate checking off.
- Startup logs a `pg` "SECURITY WARNING" about SSL mode aliases. It's
  informational: `require` is being treated as the stricter `verify-full`.

## 3. Render service

1. Push the branch to GitHub.
2. In Render, go to **New → Blueprint**, pick the repo, and Render reads
   `render.yaml`.
3. Fill in the `sync: false` variables when prompted: `DATABASE_URL`,
   `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `CORS_ORIGINS`.
4. Deploy. Render builds with `npm ci && npm run build`, starts with
   `npm run start:prod` (Node 24, from `engines` in `package.json`), and
   waits for `GET /health` to return 200. `/health` runs `SELECT 1`, so a
   wrong `DATABASE_URL` fails the deploy instead of going live broken.

`autoDeploy` is off, so pushes don't deploy on their own. Deploy from the
dashboard, or set `autoDeploy: true` when you're ready.

### Shared types dependency

`@ile-hub/shared-types` installs from git, pinned to the `v0.1.0` tag
(`git+https://github.com/ile-hub/ile_shared_types.git#v0.1.0`).
`package-lock.json` locks it to that tag's commit. The repo is public and the tag ships a prebuilt `dist/`,
so Render's `npm ci` needs no GitHub token. If the repo is ever made
private, the build will fail at `npm ci` until Render is given read access.

The lockfile must say `git+https`, not `git+ssh`, or `npm ci` needs SSH keys
that Render doesn't have. npm writes `git+ssh` back every time it
regenerates the lockfile (`npm install`, adding or updating a package), even
though `package.json` says `git+https`. `npm run check:lockfile` catches
this, and the pre-commit hook runs it. If it fails, run:

```sh
sed -i.bak 's#git+ssh://git@github.com/#git+https://github.com/#g' package-lock.json && rm package-lock.json.bak
```

(`-i.bak` works with both macOS and GNU `sed`.)

## 4. After deploying

```sh
curl https://<service>.onrender.com/health
# {"status":"ok","db":"ok"}
```

In Supabase → Authentication → URL Configuration, set the Site URL and
redirect URLs to your frontend's origin, to match `CORS_ORIGINS`.

## Free-tier caveats

- **Render free web services sleep after about 15 minutes without
  traffic.** The next request waits for a cold start, which often takes
  30–60 s and can be longer. Free instances also share a monthly
  instance-hour allowance. For a live demo, use the Starter plan (change
  `plan:` in `render.yaml`), or open `/health` a minute before you
  present.
- **Supabase free projects pause after 7 days without activity.** While
  paused, `/health` returns 503 and every request that touches the
  database fails. Restore the project from the Supabase dashboard; this
  takes a few minutes. Don't rely on a sleeping Render service to keep
  Supabase awake, because neither sends traffic while idle.
- Free Supabase projects have small connection limits on the pooler. The
  API's `pg` Pool uses the default of up to 10 connections, which fits.

## Local development is unchanged

- `supabase db reset` applies the migrations and then `supabase/seed.sql`,
  which gives `app_user` the local password used in `.env.example`.
- The isolated e2e stacks (`npm run test:e2e:isolated`,
  `npm run start:isolated`) are built with `supabase migration up`, which
  never runs seed.sql. Before they start,
  `scripts/isolated-supabase-env.mjs` checks whether `app_user` can log in.
  Only if it gets a password-authentication failure does it set the local
  password.
