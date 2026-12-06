-- Daftar tunggu restock: customer minta dikabari saat barang ready lagi.
-- Diisi bot (tool daftar_tunggu) atau admin (form manual di panel). Hanya service role yang akses.
create table if not exists public.restock_waitlist (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  nomor text not null,
  nama text,
  product_id text not null,
  produk text not null,
  warna text,
  size text not null,
  sumber text not null default 'bot' check (sumber in ('bot', 'admin')),
  status text not null default 'menunggu' check (status in ('menunggu', 'dikabari', 'batal', 'kedaluwarsa')),
  notified_at timestamptz,
  inbox_id text,
  dibuat_oleh text
);
-- Satu orang tidak didaftarkan dua kali untuk barang + size yang sama selama masih menunggu.
create unique index if not exists restock_waitlist_unik_menunggu
  on public.restock_waitlist (nomor, product_id, size) where status = 'menunggu';
create index if not exists restock_waitlist_status_idx on public.restock_waitlist (status, created_at desc);
alter table public.restock_waitlist enable row level security;
