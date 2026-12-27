-- Bruma fora do Muse: colunas que a galeria web usa.
-- Rode uma vez no SQL Editor do Supabase. É seguro rodar de novo.
-- Não apaga nada e não muda as policies de RLS existentes.

alter table public.assets add column if not exists path text;
alter table public.assets add column if not exists mime_type text;
alter table public.assets add column if not exists size_bytes bigint;
alter table public.assets add column if not exists md5_checksum text;
alter table public.assets add column if not exists modified_at timestamptz;

alter table public.annotations add column if not exists rating int default 0;
alter table public.annotations add column if not exists favorite boolean default false;
alter table public.annotations add column if not exists status text default 'none';

-- Uma avaliação do dono por arquivo (viewer_id nulo = dono solo).
create unique index if not exists annotations_owner_asset_unique
  on public.annotations (asset_id)
  where viewer_id is null;
