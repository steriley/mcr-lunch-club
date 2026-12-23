# Database backups

Every Thursday at 02:00 UTC, `.github/workflows/db-backup.yml` copies the production database, restores
the copy into a throwaway database to prove it works, encrypts it and saves it as a GitHub Actions
artifact for 90 days (about 12 copies). It is separate from Neon, so it survives losing the Neon project.

- **Included:** everything in the `public` and `drizzle` schemas.
- **Not included:** venue photos, which are in Vercel Blob (the database holds only their URLs), and
  Neon's own `neon_auth` schema, which the app does not use.
- **To undo a recent mistake**, Neon's point-in-time restore is quicker and loses less. It reaches back
  only as far as the project's restore window.

## Set up

1. **Make the key** on your own computer, with [age](https://github.com/FiloSottile/age) installed
   (`brew install age` on a Mac):

   ```bash
   age-keygen -o mcr-backup-key.txt
   ```

   It prints a public key, `age1…`. Save the whole file in your password manager and keep one offline
   copy, then delete it from the computer. **Without it no backup can be opened.** It never goes into
   GitHub, Vercel or this repository.

2. **Make the read-only login.** In the Neon SQL editor, on the `production` branch and the app's
   database, using a long random password of letters and numbers:

   ```sql
   create role backup_reader login password '<password>';
   grant pg_read_all_data to backup_reader;
   alter role backup_reader set default_transaction_read_only = on;
   ```

3. **Add two repository secrets** in GitHub, under Settings → Secrets and variables → Actions:
   - `BACKUP_DATABASE_URL`: the production **direct** connection string (no `-pooler` in the host), with
     the user and password swapped for `backup_reader` and its password.
   - `BACKUP_AGE_RECIPIENT`: the public key, `age1…`.

4. **Run it once**: Actions → Database backup → Run workflow. Then do the restore test below.

If a run fails, GitHub emails the person who last changed the workflow's schedule, if their
notification settings allow it. GitHub also turns off scheduled workflows after 60 days without activity
in a public repository. Check the Actions page now and then.

## Restore

You need the Postgres 18 client tools (`psql`, `pg_restore`), `age` and the private key file.

1. Download the artifact from the workflow run and unzip it: `mcr-backup-YYYY-MM-DD.dump.age`.
2. Make an **empty** database. Either a new Neon project, or, in a branch, `create database restored;`.
   A new branch's own database is a copy of production, so it is not empty and the script refuses it.
3. Restore, using direct connection strings:

   ```bash
   RESTORE_DATABASE_URL='<the empty database>' \
   LIVE_DATABASE_URL='<the old database, if it can still be read>' \
     bash scripts/db-restore.sh mcr-backup-YYYY-MM-DD.dump.age mcr-backup-key.txt
   ```

   `LIVE_DATABASE_URL` is only read. Members who are no longer in it deleted their account after the
   backup, so they are deleted from the restored copy too. Leave it out if the old database is gone, or
   if accounts were deleted by mistake. The script also signs everyone out.

4. Check the row counts and the list of Chairs it prints. A Chair removed or deactivated since the
   backup is back: deactivate them again.
5. Without `LIVE_DATABASE_URL`, members who deleted their account since the backup are back. Delete any
   you know of before the site uses this database.
6. For a real recovery, set `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct) for Production
   in Vercel and redeploy. The build runs any newer migrations. Then run the backup setup again for the
   new database (steps 2 to 4).
7. Delete the decrypted copies and the key file from the computer.

## Restore test

Do this after setting up, and every few months. Make a branch of production in Neon, run
`create database restored;` in it, and follow steps 1 to 4 with that database and with production as
`LIVE_DATABASE_URL`. Compare the counts with production, then delete the branch.
