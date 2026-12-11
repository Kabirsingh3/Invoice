-- Twofold: Supabase schema
-- Run this once in your Supabase project's SQL Editor (Database > SQL Editor > New query)

create extension if not exists pgcrypto;

create table if not exists companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  address text default '',
  email text default '',
  phone text default '',
  logo text,
  username text not null unique,
  password text not null,
  quote_counter integer not null default 1,
  invoice_counter integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  type text not null check (type in ('quote','invoice')),
  number text not null,
  status text not null default 'draft',
  client_name text not null,
  client_address text default '',
  client_email text default '',
  issue_date date not null,
  due_date date,
  items jsonb not null default '[]',
  tax_rate numeric not null default 0,
  notes text default '',
  terms text default '',
  converted_from_id uuid references documents(id),
  created_at timestamptz not null default now()
);

alter table companies enable row level security;
alter table documents enable row level security;

-- IMPORTANT SECURITY NOTE
-- This app does its own simple username/password check in the browser rather
-- than using Supabase Auth. That means the anon API key (which is public,
-- baked into the deployed site) needs permission to read/write these tables
-- directly. The policies below grant that.
--
-- Practical effect: the login screen stops casual/accidental cross-access
-- between the two companies, but it is NOT true security. Anyone who
-- extracts your anon key from the deployed site's network requests could
-- query these tables directly, bypassing the login screen entirely.
-- Don't store sensitive data (bank account numbers, ID numbers, etc.) in
-- here. If you outgrow this later, migrating to Supabase Auth is the fix.

create policy "public read companies" on companies for select using (true);
create policy "public insert companies" on companies for insert with check (true);
create policy "public update companies" on companies for update using (true);

create policy "public read documents" on documents for select using (true);
create policy "public insert documents" on documents for insert with check (true);
create policy "public update documents" on documents for update using (true);
create policy "public delete documents" on documents for delete using (true);

-- Supabase now defaults new projects to NOT exposing new tables to the
-- Data API (the REST layer supabase-js talks to) unless explicitly granted.
-- These grants make sure the app can actually reach the tables above.
-- (Harmless to run even if your project still uses the older default.)
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on companies to anon, authenticated;
grant select, insert, update, delete on documents to anon, authenticated;

-- ---------------------------------------------------------------------
-- MIGRATION (run this block if you already created the tables earlier)
-- Adds: a company-level banking details field, and a per-document
-- toggle for whether tax applies at all. Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table companies add column if not exists bank_details text default '';
alter table documents add column if not exists tax_enabled boolean not null default true;

-- Structured banking detail fields (replaces the single bank_details textbox
-- with separate labeled fields, matching a typical SA invoice layout).
alter table companies add column if not exists bank_account_holder text default '';
alter table companies add column if not exists bank_name text default '';
alter table companies add column if not exists bank_account_type text default '';
alter table companies add column if not exists bank_branch_code text default '';
alter table companies add column if not exists bank_account_number text default '';

-- ---------------------------------------------------------------------
-- MIGRATION: Job card system
-- Technicians get their own login, scoped to one company, and can only
-- reach job cards — never the quotes/invoices screens (that's enforced
-- in the app's code, not the database, same as the rest of this app's
-- login model).
-- ---------------------------------------------------------------------
create table if not exists technicians (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  name text not null,
  username text not null unique,
  password text not null,
  created_at timestamptz not null default now()
);

create table if not exists job_cards (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  technician_id uuid references technicians(id) on delete set null,
  technician_name text default '',
  client_name text not null,
  site_address text default '',
  description text default '',
  status text not null default 'open', -- open, quoted, invoiced, closed
  spares_needed jsonb not null default '[]',
  spares_used jsonb not null default '[]',
  photos jsonb not null default '[]',
  quote_id uuid references documents(id) on delete set null,
  invoice_id uuid references documents(id) on delete set null,
  notes text default '',
  created_at timestamptz not null default now()
);

alter table technicians enable row level security;
alter table job_cards enable row level security;

create policy "public read technicians" on technicians for select using (true);
create policy "public insert technicians" on technicians for insert with check (true);
create policy "public update technicians" on technicians for update using (true);
create policy "public delete technicians" on technicians for delete using (true);

create policy "public read job_cards" on job_cards for select using (true);
create policy "public insert job_cards" on job_cards for insert with check (true);
create policy "public update job_cards" on job_cards for update using (true);
create policy "public delete job_cards" on job_cards for delete using (true);

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on technicians to anon, authenticated;
grant select, insert, update, delete on job_cards to anon, authenticated;

-- Storage bucket for job card photos (public read, so photos display
-- directly by URL; anyone with the anon key can upload/read, matching
-- this app's existing "simple, not bulletproof" security model).
insert into storage.buckets (id, name, public)
values ('job-photos', 'job-photos', true)
on conflict (id) do nothing;

create policy "public upload job photos" on storage.objects
  for insert with check (bucket_id = 'job-photos');
create policy "public read job photos" on storage.objects
  for select using (bucket_id = 'job-photos');
create policy "public delete job photos" on storage.objects
  for delete using (bucket_id = 'job-photos');

-- ---------------------------------------------------------------------
-- MIGRATION: Receipts for spares bought (admin only in the app)
-- Stores scanned receipt files (in the job-photos bucket, under a
-- receipts/ subfolder) against each job card. Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table job_cards add column if not exists receipts jsonb not null default '[]';

-- ---------------------------------------------------------------------
-- MIGRATION: Record when job card photos were deleted from storage after
-- the PDF was downloaded (admin option). Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table job_cards add column if not exists photos_removed_at timestamptz, add column if not exists photos_removed_count integer not null default 0;

-- ---------------------------------------------------------------------
-- MIGRATION: User roles. Every login in the technicians table gets a role:
-- technician (job cards only), admin (full access, can't manage users) or
-- super_admin (full access + manage users). Existing logins stay technicians.
-- The company's main login is always a super admin. Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table technicians add column if not exists role text not null default 'technician' check (role in ('technician', 'admin', 'super_admin'));

-- ---------------------------------------------------------------------
-- MIGRATION: Retainers (monthly maintenance agreements, admin only in the
-- app) with the AI assistant's conversation. Safe to run multiple times.
-- ---------------------------------------------------------------------
create table if not exists retainers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  title text default '',
  client_name text default '',
  client_address text default '',
  client_email text default '',
  status text not null default 'draft', -- draft, active, ended
  monthly_fee numeric not null default 0,
  start_date date,
  term_months integer default 12,
  agreement_text text default '',
  chat jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table retainers enable row level security;
drop policy if exists "public read retainers" on retainers;
drop policy if exists "public insert retainers" on retainers;
drop policy if exists "public update retainers" on retainers;
drop policy if exists "public delete retainers" on retainers;
create policy "public read retainers" on retainers for select using (true);
create policy "public insert retainers" on retainers for insert with check (true);
create policy "public update retainers" on retainers for update using (true);
create policy "public delete retainers" on retainers for delete using (true);
grant select, insert, update, delete on retainers to anon, authenticated;

-- ---------------------------------------------------------------------
-- MIGRATION: Company registration number, with an on/off switch in
-- Settings for showing it on quotes & invoices. Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table companies add column if not exists reg_number text default '', add column if not exists show_reg_number boolean not null default false;

-- ---------------------------------------------------------------------
-- MIGRATION: Company tagline shown under the name on the PDF header.
-- ---------------------------------------------------------------------
alter table companies add column if not exists tagline text default '';

-- ---------------------------------------------------------------------
-- MIGRATION: Company website, with an on/off switch for showing it on
-- quotes, invoices and job cards. Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table companies add column if not exists website text default '', add column if not exists show_website boolean not null default false;

-- ---------------------------------------------------------------------
-- MIGRATION: Business proposals (admin only in the app), written with the
-- AI assistant. Same shape as retainers. Safe to run multiple times.
-- ---------------------------------------------------------------------
create table if not exists proposals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  title text default '',
  client_name text default '',
  client_address text default '',
  client_email text default '',
  status text not null default 'draft', -- draft, sent, accepted, declined
  monthly_fee numeric not null default 0,
  start_date date,
  term_months integer default 12,
  agreement_text text default '',
  chat jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table proposals enable row level security;
drop policy if exists "public read proposals" on proposals;
drop policy if exists "public insert proposals" on proposals;
drop policy if exists "public update proposals" on proposals;
drop policy if exists "public delete proposals" on proposals;
create policy "public read proposals" on proposals for select using (true);
create policy "public insert proposals" on proposals for insert with check (true);
create policy "public update proposals" on proposals for update using (true);
create policy "public delete proposals" on proposals for delete using (true);
grant select, insert, update, delete on proposals to anon, authenticated;

-- ---------------------------------------------------------------------
-- MIGRATION: Client portal for retainer clients. Each retainer can have a
-- private portal link; clients log service calls, follow their status and
-- download their job cards and invoices. Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table retainers add column if not exists client_phone text default '';
alter table retainers add column if not exists portal_token text;
alter table retainers add column if not exists portal_enabled boolean not null default false;
create unique index if not exists retainers_portal_token_key on retainers(portal_token);
alter table documents add column if not exists retainer_id uuid references retainers(id) on delete set null;
alter table job_cards add column if not exists retainer_id uuid references retainers(id) on delete set null;
alter table job_cards add column if not exists service_call_id uuid;

create table if not exists service_calls (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references companies(id) on delete cascade,
  retainer_id uuid references retainers(id) on delete cascade,
  client_name text default '',
  location text default '',
  description text default '',
  urgency text not null default 'normal',   -- normal, urgent, emergency
  contact_name text default '',
  contact_phone text default '',
  photos jsonb not null default '[]',
  status text not null default 'logged',    -- logged, assigned, in_progress, done, cancelled
  job_card_id uuid references job_cards(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table service_calls enable row level security;
drop policy if exists "public read service_calls" on service_calls;
drop policy if exists "public insert service_calls" on service_calls;
drop policy if exists "public update service_calls" on service_calls;
drop policy if exists "public delete service_calls" on service_calls;
create policy "public read service_calls" on service_calls for select using (true);
create policy "public insert service_calls" on service_calls for insert with check (true);
create policy "public update service_calls" on service_calls for update using (true);
create policy "public delete service_calls" on service_calls for delete using (true);
grant select, insert, update, delete on service_calls to anon, authenticated;

-- ---------------------------------------------------------------------
-- MIGRATION: Job progress — technician taps "On site" (time + optional GPS),
-- then completes the job with work done, spares used and signatures.
-- Safe to run multiple times.
-- ---------------------------------------------------------------------
alter table job_cards add column if not exists arrived_at timestamptz;
alter table job_cards add column if not exists arrived_lat double precision;
alter table job_cards add column if not exists arrived_lng double precision;
alter table job_cards add column if not exists completed_at timestamptz;
alter table job_cards add column if not exists work_done text default '';
alter table job_cards add column if not exists tech_signature text;
alter table job_cards add column if not exists signed_by text default '';
alter table job_cards add column if not exists client_signature text;
alter table job_cards add column if not exists client_sign_name text default '';

-- ---------------------------------------------------------------------
-- MIGRATION: Job time stamps on/off per company, and admin time corrections.
-- ---------------------------------------------------------------------
alter table companies add column if not exists use_job_progress boolean not null default true;
alter table job_cards add column if not exists times_edited boolean not null default false;
alter table job_cards add column if not exists times_edited_by text default '';
