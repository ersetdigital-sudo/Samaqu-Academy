-- Catatan pesanan per customer: barang yang sudah disepakati, supaya tidak hilang dari invoice di chat panjang.
-- Diisi bot lewat kirim_wa, diperiksa server. Tidak menyimpan nama atau alamat. Hanya service role yang akses.
create table if not exists public.wa_order_notes (
  sender text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  closed_at timestamptz
);
alter table public.wa_order_notes enable row level security;

-- Hasil banding invoice dengan catatan (mode mengamati: hanya dicatat, invoice tidak ditolak).
create table if not exists public.wa_order_note_checks (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  sender text not null,
  inbox_id text,
  hasil text not null check (hasil in ('cocok', 'beda', 'tanpa_catatan')),
  masalah text[] not null default '{}',
  catatan jsonb,
  items jsonb not null
);
create index if not exists wa_order_note_checks_created_idx on public.wa_order_note_checks (created_at desc);
alter table public.wa_order_note_checks enable row level security;
