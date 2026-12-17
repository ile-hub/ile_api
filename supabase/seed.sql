-- LOCAL DEVELOPMENT ONLY. Run by `supabase db reset` / first `supabase start`
-- (see [db.seed] in config.toml). Never run against a hosted project: do not
-- use `supabase db push --include-seed`.
--
-- The app_user migration creates the role with no password so that no
-- credential is ever shipped to hosted environments. This gives the local
-- role the well-known dev password that .env.example's DATABASE_URL uses.
ALTER ROLE app_user WITH PASSWORD 'app_user_local_dev';
