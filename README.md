# Jobflow — Quotes, Job Cards & Invoices

A small app for two companies to each log in, create quotes/invoices, and download them as PDFs. Data is stored in Supabase (Postgres); the site is deployed on Vercel.

## What you need to do (step by step)

### 1. Create a Supabase project
1. Go to https://supabase.com → sign up / log in → **New project**.
2. Pick a name, a database password (save it somewhere), and a region close to you.
3. Wait ~2 minutes for it to finish provisioning.

### 2. Create the database tables
1. In your new project, open **SQL Editor** (left sidebar) → **New query**.
2. Open `supabase-schema.sql` from this project, copy all of it, paste it into the editor.
3. Click **Run**. You should see "Success. No rows returned."

### 3. Get your API keys
1. In Supabase, go to **Project Settings** (gear icon) → **API**.
2. Copy the **Project URL** and the **anon public** key. You'll need both next.

### 4. Put the code on GitHub
All the project files are flat (no subfolders) so this works from a phone browser without needing folder uploads:
1. Go to **github.com**, sign in (or create an account), tap **New repository**.
2. Name it (e.g. `twofold`), leave it empty (no README/gitignore), tap **Create repository**.
3. On the new repo's page, tap **Add file → Upload files**.
4. Select every file from this project folder (all of them, including `.gitignore` and `.env.example` — everything except `node_modules`, which doesn't exist yet anyway).
5. Scroll down, tap **Commit changes**.

### 5. Connect Vercel to that repo
- **If you already deployed this via Vercel Drop:** go to that existing project in your Vercel dashboard → **Settings → Git** → **Connect Git Repository** → pick the repo you just created. Vercel will redeploy from it, keeping your existing project and URL.
- **If this is your first deploy:** go to vercel.com → **Add New… → Project** → import the GitHub repo directly.

Either way, before (or right after) it deploys, go to **Settings → Environment Variables** and add:
- `VITE_SUPABASE_URL` = your Project URL
- `VITE_SUPABASE_ANON_KEY` = your anon public key

Then trigger a deploy (or **Deployments → ⋯ → Redeploy** if it already ran once without the keys).

### From now on
Any time you want to make a change: update the files in the GitHub repo (edit directly on github.com, or upload replacement files the same way as step 4), commit, and Vercel redeploys automatically to the same URL within a minute or two — no need to touch Vercel at all after this initial connection.

## Notes

- **Login is simple, not bulletproof.** See the security note at the top of `supabase-schema.sql` — access separation (companies, and technicians vs admin) is enforced by the app's UI, not by real authentication. Fine for keeping people in their own lane day-to-day; don't store highly sensitive data in it.
- **Adding a logo later:** once logged in as admin, use "Edit logo" in the top bar.
- **Banking details:** set once per company under "Edit logo" (the same settings screen) — separate fields for Account Holder, Bank Name, Account Type, Branch Code, and Account Number, shown automatically on every quote and invoice.
- **Job cards & technicians:** from the admin dashboard, the "Technicians" tab lets you create individual logins for each technician. A technician can only reach job cards — never quotes, invoices, or company settings. On a job card, "Spares needed" becomes a quote's line items and "Spares used" becomes an invoice's line items, with one click from the job card's page (admin only). Photos are stored in Supabase Storage (a `job-photos` bucket, created automatically by the schema SQL) rather than the database.

- **Job card PDF & receipts:** every job card has a "Download PDF" button (admin and technicians) that shows the job details and spares used with quantities only — no prices. Technicians can scan (phone camera) or upload hardware receipts for spares bought in the "Receipts for spares bought" section of the job card form, and admins see and manage them on the job card page. Receipts are not included on the PDF. Run the latest migration block at the bottom of `supabase-schema.sql` once to add the `receipts` column.
- **Users & roles:** the company's main login is the super admin. Super admins get a **Users** tab where they can add users with a password and a role — Technician (job cards only), Admin (full access, can't manage users) or Super admin (full access + manage users) — and can change roles, reset passwords and remove users. Admins and super admins sign in with "Admin" selected on the login page; technicians with "Technician". Run the "User roles" migration at the bottom of `supabase-schema.sql` once.
- **Retainers + AI assistant:** admins get a **Retainers** tab for monthly maintenance agreements. An AI assistant asks about the client, works out the monthly fee and writes the agreement; the agreement downloads as a PDF with signature lines, and "Create monthly invoice" makes the month's invoice. Setup: run the "Retainers" migration in `supabase-schema.sql`, then in Vercel → Settings → Environment Variables add ONE of: `GEMINI_API_KEY` (Google Gemini, free tier — key from aistudio.google.com) or `ANTHROPIC_API_KEY` (Claude, pay-as-you-go — console.anthropic.com), and redeploy. The key is only used by `api/retainer-ai.js` on the server and never reaches the browser. Optional: `GEMINI_MODEL` / `ANTHROPIC_MODEL` to change the model, `AI_PROVIDER` to choose when both keys are set.
- **Install as an app:** Jobflow is a Progressive Web App. The `public/` folder holds the app icons, `manifest.webmanifest` and the service worker `sw.js`. On Android/Chrome/Edge an **Install** button appears in the top bar and sign-in screen; on iPhone it shows how to use Safari → Share → Add to Home Screen.
- **Proposals + AI assistant:** admins get a **Proposals** tab. The assistant asks about the client and your rates, then writes a professional business proposal: what you do, how you charge, the monthly retainer option and how it helps the client. It downloads as a branded PDF with an acceptance section, and "Start a retainer from this" carries the client and fee over to a new retainer. Uses the same AI key as Retainers. Run the "Business proposals" SQL in `supabase-schema.sql` once.
- **Client portal & calls:** on a retainer's Details tab, switch on **Client portal** to get a private link for that client (copy it or send it on WhatsApp). Through the link the client logs calls (where, problem, urgency, photos), follows their status, and downloads their job cards and invoices. New calls show in the **Calls** tab; "Create job card" turns a call into a job card assigned to a technician. Invoices made with "Create this month's invoice" and job cards made from calls are linked to the retainer so the client sees them. Run the "Client portal" SQL in `supabase-schema.sql` once.
