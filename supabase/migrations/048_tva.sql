-- ═══════════════════════════════════════════════════════════════
-- Migration 048 — Logiciel TVA (/tva) : enregistrement CHIFFRÉ en base
-- ═══════════════════════════════════════════════════════════════
-- Pour retrouver ses données sur un autre ordinateur sans qu'elles soient lisibles sur un
-- serveur : tout est chiffré dans le navigateur (AES-GCM, clé tirée d'un mot de passe que seule la
-- personne connaît, src/lib/tva-chiffrement.js) avant d'arriver ici. Ces tables ne contiennent que
-- du texte chiffré illisible : ni Supabase, ni l'hébergeur, ni un administrateur de la base ne
-- peuvent lire les chiffres du client. Seuls restent en clair l'identifiant du dossier, le mois
-- (« 2026-03 ») et les dates d'enregistrement.
--
-- Accès (en plus du chiffrement) : l'ADMIN, la personne qui a créé le dossier et, une fois le
-- dossier rattaché à un client, ce CLIENT et son CABINET (même schéma que les autres tables).

create table if not exists public.tva_dossiers (
  id         uuid primary key default gen_random_uuid(),
  client_id  integer references public.clients(id) on delete set null,
  cree_par   uuid default auth.uid() references auth.users(id) on delete set null,
  sel        text not null,                 -- sel aléatoire de la dérivation du mot de passe
  temoin     text not null,                 -- valeur connue chiffrée : vérifie le mot de passe
  contenu    text not null,                 -- chiffré : { nom, config, regles }
  cree_le    timestamptz not null default now(),
  maj_le     timestamptz not null default now()
);

create table if not exists public.tva_mois (
  dossier_id uuid not null references public.tva_dossiers(id) on delete cascade,
  mois       text not null check (mois ~ '^[0-9]{4}-[0-9]{2}$'),
  contenu    text not null,                 -- chiffré : fichiers lus, saisies, notes du mois
  maj_le     timestamptz not null default now(),
  maj_par    uuid default auth.uid(),
  primary key (dossier_id, mois)
);

alter table public.tva_dossiers enable row level security;
alter table public.tva_mois enable row level security;

-- Dossier visible par la personne connectée (sert à la politique des mois).
create or replace function public.tva_dossier_visible(d uuid) returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.tva_dossiers t
    left join public.clients c on c.id = t.client_id
    where t.id = d and (
      public.my_role() = 'ADMIN'
      or t.cree_par = auth.uid()
      or (public.my_role() = 'CLIENT' and t.client_id = public.my_client_id())
      or (public.my_role() = 'CABINET' and c.cabinet_id = public.my_cabinet_id())
    )
  )
$$;

drop policy if exists "tva_dossiers: admin all" on public.tva_dossiers;
create policy "tva_dossiers: admin all" on public.tva_dossiers
for all
using (public.my_role() = 'ADMIN')
with check (public.my_role() = 'ADMIN');

drop policy if exists "tva_dossiers: createur" on public.tva_dossiers;
create policy "tva_dossiers: createur" on public.tva_dossiers
for all
using (cree_par = auth.uid())
with check (cree_par = auth.uid());

drop policy if exists "tva_dossiers: client own" on public.tva_dossiers;
create policy "tva_dossiers: client own" on public.tva_dossiers
for all
using (public.my_role() = 'CLIENT' and client_id = public.my_client_id())
with check (public.my_role() = 'CLIENT' and client_id = public.my_client_id());

drop policy if exists "tva_dossiers: cabinet own" on public.tva_dossiers;
create policy "tva_dossiers: cabinet own" on public.tva_dossiers
for all
using (
  public.my_role() = 'CABINET' and exists (
    select 1 from public.clients c
    where c.id = tva_dossiers.client_id and c.cabinet_id = public.my_cabinet_id()
  )
)
with check (
  public.my_role() = 'CABINET' and exists (
    select 1 from public.clients c
    where c.id = tva_dossiers.client_id and c.cabinet_id = public.my_cabinet_id()
  )
);

drop policy if exists "tva_mois: dossier visible" on public.tva_mois;
create policy "tva_mois: dossier visible" on public.tva_mois
for all
using (public.tva_dossier_visible(dossier_id))
with check (public.tva_dossier_visible(dossier_id));

create index if not exists tva_dossiers_client on public.tva_dossiers (client_id);
