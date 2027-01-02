import { errorMessage, json, serviceClient } from '../_shared/http.ts';
import {
  apiKeyFor,
  estimateCost,
  loadSettings,
  logUsage,
  priceForModel,
  reasoningEffortFor,
  resolveWaModel,
} from '../_shared/settings.ts';
import { mergeBehavior } from '../_shared/prompts.ts';
import { WA_AGENT_RULES } from '../_shared/prompts.ts';
import {
  mimoChatWithTools,
  type MimoToolCall,
  type ToolChatMessage,
} from '../_shared/mimo-tools.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.118.0';
import { rapikanInvoice } from './invoice-rapi.ts';
import { ADMIN_WA, catatanAktif, decideBonus, executeTool, opsFetch, WA_TOOLS, type ToolContext } from './tools.ts';
import { runClosing } from './closing.ts';
import { adminDariProxy } from './admin-auth.ts';
import { bonusStockContext } from './cover-stock.ts';
import { promoStatusContext, readPromoStatus } from './promo-status.ts';
import { normalizePhone } from '../_shared/wa/closing-core.mjs';
import { pendingWebsiteOrder, websiteOrderNote } from './website-order.ts';
import { normPhone } from './tools.ts';
import { adminHoursWindows, isWaOnline, waktuSekarangWib } from '../_shared/wa/schedule.mjs';
import { readBotSchedule } from './bot-schedule.ts';
import { collectProofs, historyText } from './history.ts';
import { priceRows, priceTable, wrongPrice } from './price-guard.ts';
import { customerTextFrom, iyaSesudahPenutup, mengakuTerimaBukti } from './closing-guard.ts';
import { ATURAN_BUKTI_DULUAN } from './bukti-duluan.ts';
import { ATURAN_UBAH_PESANAN } from './ubah-pesanan.ts';
import { ATURAN_RESTOCK } from './restock.ts';
import { ATURAN_CATATAN, bacaCatatan, catatanSebagaiTeks } from './catatan-pesanan.ts';
import { caseText, findUnclosedProofs, SAFETY_LOOKBACK_MS } from './safety-net.ts';
import { RunTrace } from './trace.ts';
import { mengakuPernahBeli, PESAN_PERNAH_BELI, pesanPilihanKabur, pilihanKabur, pilihanSebagaiTeks, ringkasPilihan } from './pilihan-customer.ts';
import { planRound } from './run-budget.ts';
import type { ToolCallRecord } from './redact.ts';
import { recordRunExtras, type ExtrasClient } from './run-extras.ts';
import { laporanInternal } from './reply-guards.ts';

/**
 * Bot CS WhatsApp versi server.
 *
 *   GET  → health check (tanpa rahasia)
 *   POST → jalankan satu batch:
 *          - WA_AGENT_DRY=1 (default): mode uji, TIDAK kirim WA, TIDAK tulis lead.
 *            Kirim body { pesan, pengirim, nama } untuk mencoba balasan.
 *          - WA_AGENT_DRY=0: klaim `wa_inbox` lewat API SAMAQU, balas lewat Fonnte,
 *            lalu tandai sent/skip. Semua tetap lewat API /api/ops/* (aturan sistem).
 *
 * Auth: header `x-wa-secret` atau query `?key=` harus sama dengan WA_AGENT_SECRET.
 * Persona & memory dibaca dari database Academy (ai_settings.behavior + memory_items).
 */

const MAX_ROUNDS = 8;

const SAMAQU_SUPA_URL = Deno.env.get('SAMAQU_SUPABASE_URL') || '';
const SAMAQU_SERVICE_KEY = Deno.env.get('SAMAQU_SERVICE_ROLE_KEY') || '';

/** Update langsung tabel wa_inbox SAMAQU (service role) untuk melepas pesan macet. */
async function samaquPatch(pathname: string, body: unknown): Promise<void> {
  if (!SAMAQU_SUPA_URL || !SAMAQU_SERVICE_KEY) return;
  try {
    await fetch(`${SAMAQU_SUPA_URL}/rest/v1/${pathname}`, {
      method: 'PATCH',
      headers: {
        apikey: SAMAQU_SERVICE_KEY,
        Authorization: `Bearer ${SAMAQU_SERVICE_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  } catch {
    // pengaman; jangan gagalkan run
  }
}

/**
 * Pesan yang MASUK di jam kerja admin (Senin-Sabtu 07.30-16.40 WIB) bukan urusan bot: admin yang menanganinya, dan balasan
 * admin lewat HP tidak terekam, jadi tanpa ini bot membalas ulang chat yang sudah dijawab saat jam AI buka (kejadian 17 Nov).
 * Ditandai `skipped` (catatan "masuk di jam kerja admin"); tidak dikirim ke model dan tidak membuat eskalasi. Hasilnya sama
 * dengan saat auto-read Fonnte dimatikan di jam kerja admin, tapi auto-read boleh menyala seharian.
 * Satu PATCH massal per rentang (maks. 3 hari ke belakang), jadi tumpukan ratusan pesan tidak memperlambat run.
 * Tidak mengubah jadwal bot (`isWaOnline`). Gagal = diam (pesan tetap seperti semula), tidak pernah menggagalkan run.
 * `windows` = rentang pesan jam admin dari pengaturan jadwal (`bot-schedule.ts`) atau jadwal lama (`adminHoursWindows`).
 */
async function skipAdminHoursMessages(windows: Array<{ from: string; to: string }>): Promise<void> {
  const nowIso = new Date().toISOString();
  for (const win of windows) {
    await samaquPatch(
      `wa_inbox?status=in.(pending,processing)&is_group=eq.false&created_at=gte.${encodeURIComponent(win.from)}&created_at=lt.${encodeURIComponent(win.to)}`,
      { status: 'skipped', error: 'masuk di jam kerja admin', claimed_at: null, updated_at: nowIso },
    );
  }
}

function looksLikeAdLead(text: string): boolean {
  const t = String(text || '').toLowerCase();
  if (t.includes('create your price')) return true;
  return t.includes('info lebih lanjut') && t.includes('cara order');
}

/** Nama tool yang boleh dijalankan dari markup teks (batasi ke daftar resmi). */
const WA_TOOL_NAMES = new Set(WA_TOOLS.map((tool) => tool.function.name));

/**
 * Model kadang menulis panggilan tool sebagai TEKS, bukan `tool_calls` terstruktur:
 *
 *   <tool_call><function=catat_closing><parameter=nomor>628…</parameter></tool_call>
 *
 * Tanpa ini markup tersebut cuma jadi teks yang dibuang sebelum dikirim ke customer
 * (`cleanForCustomer`), sehingga aksinya — mis. mencatat closing — tidak pernah jalan.
 * Dipakai HANYA kalau provider tidak mengirim `tool_calls`; nama tool wajib ada di
 * daftar `WA_TOOLS`, dan hasilnya selalu argumen JSON yang divalidasi `executeTool`.
 */
function parseTextToolCalls(content: string): MimoToolCall[] {
  const text = String(content || '');
  if (!/<tool_call/i.test(text)) return [];

  const calls: MimoToolCall[] = [];
  // Markup ini sering TERPOTONG karena model kehabisan token (proof_url + alamat panjang),
  // jadi blok diambil sampai `</tool_call>` ATAU akhir teks.
  const callRe = /<tool_call>([\s\S]*?)(?:<\/tool_call>|$)/gi;
  for (const block of text.matchAll(callRe)) {
    const inner = block[1] || '';
    const name = (inner.match(/<function[=\s]+([a-z0-9_]+)\s*>/i)?.[1] || '').toLowerCase();
    if (!name || !WA_TOOL_NAMES.has(name)) continue;

    const args: Record<string, string> = {};
    // Parameter juga bisa terpotong: nilainya berhenti di `</parameter>` atau parameter berikut.
    for (const chunk of inner.split(/<parameter[=\s]+/i).slice(1)) {
      const parsed = chunk.match(/^([a-z0-9_]+)\s*>([\s\S]*)$/i);
      if (!parsed) continue;
      // Buang juga sisa tag yang ikut terpotong (mis. nilai berakhir "</param").
      args[parsed[1].toLowerCase()] = parsed[2]
        .split(/<\/parameter>/i)[0]
        .replace(/<\/?[a-z_]*$/i, '')
        .trim();
    }

    calls.push({
      id: `text_${name}_${calls.length}_${Date.now()}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    });
  }
  return calls;
}

/** Buang baris laporan internal dari teks yang akan dikirim ke customer. */
function cleanForCustomer(text: string): string {
  // JANGAN pernah kirim markup tool ke customer. Model kadang menulis
  // <tool_call>/<parameter> sebagai teks biasa; itu internal, bukan balasan.
  if (/<tool_call|<function=|<\/?parameter|<parameter=/i.test(text)) return '';
  // Catatan model untuk dirinya sendiri ("Sudah saya balas: ...", "Sudah dibalas ke ...") bukan balasan customer.
  if (/^\s*sudah\s+(?:saya\s+)?(?:balas|dibalas)\b/i.test(text)) return '';
  if (laporanInternal(text)) return '';
  const lines = String(text || '').split(/\r?\n/);
  const cut = lines.findIndex((line) =>
    /^\s*(\d+\s+nomor ditangani|laporan\s*:)/i.test(line),
  );
  return stripInternalIds((cut >= 0 ? lines.slice(0, cut) : lines).join('\n')).trim();
}

/**
 * Buang penanda internal dari balasan customer.
 *
 * Setiap pesan masuk ditampilkan ke model sebagai `• [<uuid>] Nama · nomor` supaya
 * `kirim_wa` bisa memakai inbox_id yang benar. Model kadang menyalin uuid itu ke
 * balasan, sehingga customer menerima `[inbox_id: 6bffcb0a-...]` — penanda internal
 * yang tidak ada artinya bagi mereka. Pernah terjadi 16 Nov 2026 pada customer yang
 * sama sekali tidak mengirim gambar, jadi ini bukan hanya soal bukti transfer.
 *
 * Hanya membuang penanda; kalimat di sekitarnya tetap utuh. Baris yang jadi kosong
 * karena itu ikut dibuang supaya tidak menyisakan enter menggantung.
 */
function stripInternalIds(text: string): string {
  const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const cleaned = String(text || '')
    // "inbox_id: <uuid>" dengan atau tanpa kurung siku / tanda kutip.
    .replace(new RegExp(`[\\s,;:-]*\\[?\\s*inbox[_ ]?id\\s*[:=]\\s*["'\`]?${UUID}["'\`]?\\s*\\]?`, 'gi'), '')
    .replace(new RegExp(`\\[\\s*${UUID}\\s*\\]`, 'gi'), '')
    .replace(new RegExp(`\\b${UUID}\\b`, 'gi'), '');
  return cleaned
    .split(/\r?\n/)
    // Sisa spasi ganda / spasi sebelum tanda baca / kurung yang jadi kosong.
    .map((line) =>
      line
        .replace(/[ \t]+/g, ' ')
        .replace(/\s+([.,!?])/g, '$1')
        .replace(/\(\s*\)/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/[ \t]+$/g, ''),
    )
    .filter((line, index, all) => {
      // Buang baris yang isinya jadi kosong, kecuali baris kosong pemisah blok
      // (tetap dipertahankan supaya tata letak balasan tidak berubah).
      if (line.trim()) return true;
      const before = all[index - 1];
      const after = all[index + 1];
      return Boolean(before && after);
    })
    .join('\n');
}

/** Baca tabel SAMAQU (service role) tanpa menulis apa pun. */
async function samaquGet(pathname: string): Promise<any> {
  if (!SAMAQU_SUPA_URL || !SAMAQU_SERVICE_KEY) return null;
  try {
    const res = await fetch(`${SAMAQU_SUPA_URL}/rest/v1/${pathname}`, {
      headers: { apikey: SAMAQU_SERVICE_KEY, Authorization: `Bearer ${SAMAQU_SERVICE_KEY}` },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Cek apakah URL lampiran benar-benar gambar yang bisa diambil.
 *
 * URL media Fonnte kedaluwarsa (404 `text/plain`); kalau URL seperti itu dikirim ke
 * provider sebagai `image_url`, seluruh request ditolak 400 dan run mati.
 */
async function isFetchableImage(url: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const res = await fetch(url, { method: 'GET', signal: controller.signal });
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    try {
      await res.body?.cancel();
    } catch {
      // isi tidak dipakai
    }
    return res.ok && type.startsWith('image/');
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Jeda singkat 4 detik, sama seperti worker lokal; pesan beruntun tetap digabung.
 * Hasil `false` = antrean PASTI kosong; gagal dibaca = `true`, supaya antrean tetap dicoba diambil.
 */
async function debounceNewest(): Promise<boolean> {
  const rows = await samaquGet(
    'wa_inbox?select=created_at&status=eq.pending&is_group=eq.false&order=created_at.desc&limit=1',
  );
  if (!Array.isArray(rows)) return true;
  const createdAt = rows[0]?.created_at;
  if (!createdAt) return false;
  const age = Date.now() - new Date(createdAt).getTime();
  const wait = Math.min(Math.max(0, 4_000 - age), 5_000);
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  return true;
}

/** Kunci per nomor WA: satu percakapan hanya diproses satu run. */
async function acquireLock(
  service: SupabaseClient,
  sender: string,
  owner: string,
): Promise<boolean> {
  try {
    const staleBefore = new Date(Date.now() - 3 * 60 * 1000).toISOString();
    const { data: existing } = await service
      .from('wa_agent_locks')
      .select('locked_at')
      .eq('sender', sender)
      .maybeSingle();
    if (existing?.locked_at && new Date(existing.locked_at).toISOString() > staleBefore) {
      return false;
    }
    const { error } = await service
      .from('wa_agent_locks')
      .upsert({ sender, locked_at: new Date().toISOString(), owner }, { onConflict: 'sender' });
    return !error;
  } catch {
    return false;
  }
}

async function releaseLock(service: SupabaseClient, sender: string): Promise<void> {
  try {
    await service.from('wa_agent_locks').delete().eq('sender', sender);
  } catch {
    // lock basi akan diambil alih setelah 3 menit
  }
}

function secretOk(req: Request): boolean {
  const expected = Deno.env.get('WA_AGENT_SECRET') || '';
  const url = new URL(req.url);
  const given = req.headers.get('x-wa-secret') || url.searchParams.get('key') || '';
  if (expected && given === expected) return true;

  // Trigger langsung dari webhook SAMAQU (secret terpisah, cron lama tetap jalan).
  const trigger = Deno.env.get('WA_TRIGGER_SECRET') || '';
  if (trigger && given === trigger) return true;

  // Fallback untuk pemanggilan server-side dengan service role.
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  return Boolean(serviceKey && bearer === serviceKey);
}

function isDry(): boolean {
  return (Deno.env.get('WA_AGENT_DRY') ?? '1') !== '0';
}

function batchSize(): number {
  const value = Number(Deno.env.get('WA_AGENT_BATCH') || 3);
  return Number.isFinite(value) ? Math.min(Math.max(value, 1), 5) : 3;
}

async function memoryContext(service: SupabaseClient): Promise<string> {
  const { data, error } = await service
    .from('memory_items')
    .select('title,category,content')
    .eq('status', 'published')
    .order('category', { ascending: true })
    .order('title', { ascending: true });
  if (error) return '';
  return (data ?? [])
    .map((doc) => `[M] ${doc.title} | Kategori: ${doc.category}\n${doc.content}`)
    .join('\n\n');
}

// `historyText` kini di ./history.ts (murni, diuji): balasan lama tidak lagi dipotong di 180
// karakter pertama (pertanyaan di ujung hilang), dan pesan bergambar memuat inbox_id-nya.

function inboxPrompt(items: any[]): string {
  const rows = items.map((item) => {
    const attachment = item.media_url
      ? `\n  Lampiran gambar: ${item.media_url}${item.filename ? ` (${item.filename})` : ''}`
      : '';
    const instructions = Array.isArray(item.instruksi)
      ? item.instruksi
          .map((entry: any) => `  Instruksi admin${entry.scope === 'global' ? ' (semua)' : ''}: ${entry.instruction}`)
          .join('\n')
      : '';
    return (
      `• [${item.id}] ${item.sender_name ? `${item.sender_name} · ` : ''}${item.sender}\n` +
      historyText(item) +
      `  Pesan sekarang: "${item.message || ''}"` +
      attachment +
      (instructions ? `\n${instructions}` : '')
    );
  });
  return (
    `Ada ${items.length} pesan WhatsApp baru. Balas SETIAP pesan SEKALI lewat tool kirim_wa ` +
    `dengan inbox_id pesan itu. Kalau beberapa pesan dari orang yang sama, balas satu kali gabungan ` +
    `dan tandai sisanya lewati_wa "digabung".\n\n${rows.join('\n')}`
  );
}

async function handoverSenders(service: SupabaseClient): Promise<Set<string>> {
  try {
    const { data } = await service.from('wa_handover').select('sender').eq('active', true);
    return new Set(((data ?? []) as Array<{ sender: string }>).map((row) => String(row.sender)));
  } catch {
    return new Set();
  }
}

/**
 * Jaring pengaman closing: gambar yang diduga bukti transfer sudah masuk ≥ 20 menit tapi tidak ada
 * closing/draft/order/kasus untuk nomor itu → buat kasus di Perlu Review (lewat API yang sama dengan
 * eskalasi biasa; satu kasus per pesan berkat indeks unik). Aturannya di `safety-net.ts` (diuji).
 *
 * Aman: HANYA membaca data dan membuat kasus (tidak mengirim WA, tidak mengubah pesan/order). Kalau
 * salah satu data gagal dibaca, TIDAK ada kasus dibuat (lebih baik terlambat daripada kasus palsu).
 */
async function sweepUnclosedProofs(service: SupabaseClient): Promise<number> {
  if (!SAMAQU_SUPA_URL || !SAMAQU_SERVICE_KEY) return 0;
  const since = new Date(Date.now() - SAFETY_LOOKBACK_MS).toISOString();
  // Hanya nomor yang mengirim gambar dan sudah dibalas yang bisa jadi kasus; percakapan nomor lain tidak perlu ditarik.
  const media = await samaquGet(
    `wa_inbox?select=sender&is_group=eq.false&status=eq.sent&created_at=gte.${since}&or=(media_key.not.is.null,message.ilike.${encodeURIComponent('"*[lampiran]*"')})&limit=1000`,
  );
  if (!Array.isArray(media) || !media.length) return 0;
  const senders = [...new Set(media.map((row: { sender: string }) => String(row.sender)))].map(encodeURIComponent).join(',');
  const [inbox, drafts, orders, escalations, closingsRes, held] = await Promise.all([
    samaquGet(
      `wa_inbox?select=id,sender,sender_name,message,reply_text,media_key,created_at,status&is_group=eq.false&sender=in.(${senders})&created_at=gte.${since}&order=created_at.asc&limit=1000`,
    ),
    samaquGet(`order_drafts?select=customer_whatsapp,source_inbox_id,created_at&created_at=gte.${since}&limit=1000`),
    samaquGet(`orders?select=customer_whatsapp,created_at&created_at=gte.${since}&limit=1000`),
    samaquGet(`wa_escalations?select=inbox_id,sender,created_at&created_at=gte.${since}&limit=1000`),
    service.from('wa_closings').select('sender,created_at').gte('created_at', since).limit(1000),
    handoverSenders(service),
  ]);
  if (![inbox, drafts, orders, escalations].every(Array.isArray) || closingsRes.error) return 0;

  const proofs = findUnclosedProofs({
    now: Date.now(),
    inbox,
    drafts,
    orders,
    escalations,
    closings: (closingsRes.data ?? []) as Array<{ sender: string; created_at: string }>,
    handover: held,
  });

  let raised = 0;
  for (const proof of proofs) {
    const text = caseText(proof);
    try {
      await opsFetch('/api/ops/perlu-review', {
        method: 'POST',
        body: JSON.stringify({
          action: 'escalation_create',
          inbox_id: proof.inboxId,
          sender: proof.sender,
          sender_name: proof.senderName || null,
          customer_message: text.customerMessage,
          summary: text.summary,
          reason: text.reason,
        }),
      });
      raised += 1;
    } catch (error) {
      console.error('jaring pengaman: gagal membuat kasus', proof.inboxId, errorMessage(error));
    }
  }
  return raised;
}

/**
 * Jalankan jaring pengaman paling sering sekali tiap 5 menit (cron memanggil tiap menit), dibatasi
 * 8 detik, dan tidak pernah menggagalkan run. Hasilnya dicatat di Log Bot hanya kalau ada kasus baru.
 */
async function maybeSweep(service: SupabaseClient): Promise<void> {
  if (new Date().getUTCMinutes() % 5 !== 0) return;
  try {
    const raised = await Promise.race([
      sweepUnclosedProofs(service),
      new Promise<number>((resolve) => setTimeout(() => resolve(0), 8_000)),
    ]);
    if (raised > 0) {
      const id = await startRun(service, 'jaring-pengaman');
      await finishRun(service, id, {
        mode: 'live',
        note: `jaring pengaman: ${raised} kasus bukti transfer tanpa closing dibuat di Perlu Review`,
        detail: 'Bukti transfer masuk ≥ 20 menit tanpa closing/draft/order/kasus. Cek di Perlu Review.',
      });
    }
  } catch (error) {
    console.error('jaring pengaman error', errorMessage(error));
  }
}

// Retensi Log Bot (rencana Pelajaran AI, 16 Nov 2026). Dulu semua run dihapus setelah 14 hari; sekarang:
// run kosong 2 hari, data mentah (kolom detail + wa_tool_calls) 90 hari, metadata run 1 tahun.
const IDLE_RUN_KEEP_MS = 2 * 24 * 3600_000; // run kosong (cek cron tanpa pesan baru)
const RAW_KEEP_MS = 90 * 24 * 3600_000; // jejak langkah mentah: kolom detail dan tabel wa_tool_calls
const RUN_KEEP_MS = 365 * 24 * 3600_000; // metadata run (tanpa detail)

/**
 * Hapus log lama. Jalan dua kali per jam (menit 17 dan 47; cron memanggil tiap menit), tidak pernah
 * menggagalkan run. Definisi "kosong" sama dengan filter compact di wa-admin: live, tidak ada pesan masuk,
 * tidak ditahan, tanpa error, dan bukan catatan jaring pengaman.
 */
async function maybePurgeRuns(service: SupabaseClient): Promise<void> {
  const minute = new Date().getUTCMinutes();
  if (minute !== 17 && minute !== 47) return;
  try {
    const idleCutoff = new Date(Date.now() - IDLE_RUN_KEEP_MS).toISOString();
    const rawCutoff = new Date(Date.now() - RAW_KEEP_MS).toISOString();
    const allCutoff = new Date(Date.now() - RUN_KEEP_MS).toISOString();
    const idle = await service
      .from('wa_agent_runs')
      .delete({ count: 'exact' })
      .eq('mode', 'live')
      .eq('handled', 0)
      .eq('held', 0)
      .is('error', null)
      .or('note.is.null,note.not.ilike.jaring pengaman*')
      .lt('created_at', idleCutoff);
    // Data mentah lewat 90 hari: kosongkan detail (barisnya tetap sebagai metadata), hapus catatan tool.
    const raw = await service
      .from('wa_agent_runs')
      .update({ detail: null }, { count: 'exact' })
      .lt('created_at', rawCutoff)
      .not('detail', 'is', null);
    const calls = await service.from('wa_tool_calls').delete({ count: 'exact' }).lt('created_at', rawCutoff);
    const old = await service.from('wa_agent_runs').delete({ count: 'exact' }).lt('created_at', allCutoff);
    const failed = idle.error || raw.error || calls.error || old.error;
    if (failed) console.error('purge log error', failed.message);
    else if ((idle.count ?? 0) + (raw.count ?? 0) + (calls.count ?? 0) + (old.count ?? 0) > 0) {
      console.log(`purge log: ${idle.count ?? 0} kosong, ${raw.count ?? 0} detail dikosongkan, ${calls.count ?? 0} tool call, ${old.count ?? 0} metadata lama`);
    }
  } catch (error) {
    console.error('purge log error', errorMessage(error));
  }
}

async function startRun(service: SupabaseClient, mode: string): Promise<number | null> {
  try {
    // Run yang tidak pernah selesai (timeout/crash) ditandai supaya tidak "berjalan" selamanya.
    const staleBefore = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    await service
      .from('wa_agent_runs')
      .update({ mode: 'error', error: 'run tidak selesai', note: 'timeout / terputus' })
      .eq('mode', 'running')
      .lt('created_at', staleBefore);

    const { data } = await service
      .from('wa_agent_runs')
      .insert({ mode: 'running', note: `berjalan (${mode})…` })
      .select('id')
      .single();
    return data?.id ?? null;
  } catch {
    return null;
  }
}

async function finishRun(
  service: SupabaseClient,
  id: number | null,
  entry: {
    mode: string;
    handled?: number;
    replied?: number;
    held?: number;
    leftover?: number;
    rounds?: number;
    tools?: string[];
    duration_ms?: number;
    error?: string | null;
    note?: string | null;
    detail?: string | null;
    /** id pesan (wa_inbox.id) yang ditangani run ini: kunci penghubung ke eskalasi/draft di SAMAQU. */
    inboxIds?: string[];
    /** catatan tool terstruktur (sudah disamarkan) untuk tabel wa_tool_calls. */
    toolCalls?: ToolCallRecord[];
  },
): Promise<void> {
  const payload = {
    mode: entry.mode,
    handled: entry.handled ?? 0,
    replied: entry.replied ?? 0,
    held: entry.held ?? 0,
    leftover: entry.leftover ?? 0,
    rounds: entry.rounds ?? 0,
    tools: entry.tools ?? [],
    duration_ms: entry.duration_ms ?? null,
    error: entry.error ?? null,
    note: entry.note ?? null,
    detail: entry.detail ?? null,
  };
  try {
    if (id) {
      await service.from('wa_agent_runs').update(payload).eq('id', id);
    } else {
      await service.from('wa_agent_runs').insert(payload);
    }
  } catch (error) {
    console.error('gagal simpan log run', error);
  }
  // Pencatatan tambahan SESUDAH log utama tersimpan, terpisah, dan tidak pernah menggagalkan run.
  await recordRunExtras(service as unknown as ExtrasClient, id, entry.mode, entry.inboxIds, entry.toolCalls);
}

async function closingAdmin(req: Request) {
  const email = adminDariProxy(req.headers, Deno.env.get('WA_ADMIN_PROXY_SECRET') || '');
  if (!email) return json({ ok: false, error: 'Tidak berwenang.' }, 401);
  try {
    const body = await req.json();
    const result = await runClosing(
      body?.args || {},
      { dry: body?.dry === true, service: serviceClient(), dariAdmin: true },
      { opsFetch, adminWa: ADMIN_WA, decideBonus, rupiah: (v) => 'Rp' + Number(v || 0).toLocaleString('id-ID') },
    );
    console.log('[WA-AGENT] closing oleh admin:', email, result.isError ? 'ditolak' : 'ok');
    return json({ ok: !result.isError, text: result.text });
  } catch (error) {
    console.error('[WA-AGENT] closing admin gagal:', error);
    return json({ ok: false, text: 'Closing gagal diproses. Cek Perlu Review sebelum mengulang.' }, 500);
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return json({ ok: true });

  // Closing atas perintah admin dari Asisten panel: prosesnya sama dengan bot (`runClosing`), tanpa teks chat,
  // sehingga pagar kode pos/nama dan pagar nominal dilewati karena admin sudah melihat dan menyetujui isinya.
  if (req.method === 'POST' && req.headers.has('x-samaqu-proxy')) return await closingAdmin(req);

  if (!secretOk(req)) return json({ ok: false, error: 'Tidak berwenang.' }, 401);

  if (req.method === 'GET') {
    return json({
      ok: true,
      dry: isDry(),
      batch: batchSize(),
      base_url: Deno.env.get('SAMAQU_BASE_URL') || 'https://www.samaqu.id',
    });
  }

  const startedAt = Date.now();
  let runId: number | null = null;
  let lockedSender: string | null = null;
  /** Pesan yang diklaim run ini (id + jumlah percobaan), untuk dilepas cepat kalau run error. */
  let claimedForRun: Array<{ id: string; attempts: number }> = [];
  /** Jejak langkah run ini untuk Log Bot (juga tersimpan saat run error). */
  const trace = new RunTrace();

  try {
    const url = new URL(req.url);
    const testMode = url.searchParams.get('test') === '1';

    const service = serviceClient();
    // Jaring pengaman closing (tiap ±5 menit, dibatasi 8 detik, tak pernah menggagalkan run). Jalan di SEMUA
    // mode bot dan di luar jam kerja AI: bukti yang masuk malam hari tetap jadi kasus untuk dilihat admin pagi.
    // Tidak jalan di mode uji (dry/test).
    if (!testMode && !isDry() && url.searchParams.get('dry') !== '1') {
      await maybeSweep(service);
      await maybePurgeRuns(service);
    }
    const row = await loadSettings(service);

    // Mode bot (diatur di Pengaturan admin): "local" = lokal yang balas; "auto" =
    // server minggir selama heartbeat lokal masih segar (< 3 menit).
    const { data: botControlRow } = await service
      .from('wa_bot_control')
      .select('mode,heartbeat')
      .eq('id', 1)
      .maybeSingle();
    const botMode = String((botControlRow as { mode?: string } | null)?.mode || 'auto');
    const heartbeatMs = (botControlRow as { heartbeat?: string } | null)?.heartbeat
      ? Date.parse(String((botControlRow as { heartbeat?: string }).heartbeat))
      : 0;
    const localFresh = Number.isFinite(heartbeatMs) && Date.now() - heartbeatMs < 3 * 60 * 1000;
    // Mode "off": kill switch. Dipakai saat shift admin / bot sengaja dimatikan.
    // Pesan tetap masuk ke inbox, tapi tidak ada yang membalas otomatis.
    if (botMode === 'off') {
      return json({ ok: true, skipped: 'bot dimatikan (mode off)' });
    }
    if (botMode === 'local' || (botMode === 'auto' && localFresh)) {
      return json({ ok: true, skipped: 'local aktif' });
    }
    const behavior = mergeBehavior(row.behavior);
    const apiKey = await apiKeyFor(row);
    if (!apiKey) return json({ ok: false, error: 'API key MiMo belum diisi.' }, 503);

    let body: Record<string, unknown> = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const dry = (isDry() || url.searchParams.get('dry') === '1') && !testMode;
    // Jadwal bot dari pengaturan samaqu (jam admin + mode libur), di ATAS mode bot di atas. Tidak terbaca = null = jadwal lama.
    const schedule = dry || testMode ? null : await readBotSchedule(opsFetch);
    if (!dry && !testMode && !(schedule ? schedule.botActive : isWaOnline())) {
      return json({
        ok: true,
        off: true,
        message: schedule ? `${schedule.label || 'Di luar jam aktif bot'} (jadwal bot).` : 'Di luar jam kerja AI (16.30-07.30; Minggu full).',
      });
    }
    const ctx: ToolContext = { dry, senders: new Map(), handled: new Set(), outbox: [], service };
    const runIdLocal = await startRun(service, testMode ? 'test' : dry ? 'dry' : 'live');
    runId = runIdLocal;
    let items: any[] = [];

    if (dry || testMode) {
      const pesanRaw = String(body.pesan || '').trim();
      if (dry && !pesanRaw) {
        await finishRun(service, runId, {
          mode: 'dry',
          note: 'tanpa pesan uji',
          duration_ms: Date.now() - startedAt,
        });
        return json({
          ok: true,
          dry: true,
          note: 'Mode uji. Kirim body {pesan, pengirim} untuk mencoba balasan.',
        });
      }
      const pesan = (pesanRaw || 'Halo, saya mau tanya harga thobe dong').slice(0, 2000);
      const pengirim = String(body.pengirim || '6281234567890').replace(/\D/g, '');
      const nama = String(body.nama || 'Customer Uji');
      const mediaUrl = String(body.media_url || body.mediaUrl || '').trim();
      const id = testMode ? 'TEST' : 'DRY-TEST';
      items = [{
        id,
        sender: pengirim,
        sender_name: nama,
        message: pesan,
        media_url: mediaUrl || null,
        // Hanya mode uji: percakapan sebelumnya, supaya chat panjang bisa disimulasikan.
        riwayat: dry && Array.isArray(body.riwayat) ? body.riwayat.slice(-13) : [],
      }];
      if (dry && body.catatan && typeof body.catatan === 'object') {
        ctx.catatan = { data: body.catatan as any, updated_at: new Date().toISOString(), closed_at: null };
      }
      // Di mode tes, inbox_id tidak didaftarkan supaya model mengirim tanpa inbox_id.
      if (dry) ctx.senders.set(id, pengirim);
    } else {
      // Lepas pesan yang tertahan "processing" lebih dari 3 menit (run sebelumnya putus). Cukup tiap 5 menit.
      if (new Date().getUTCMinutes() % 5 === 0) {
        const staleBefore = new Date(Date.now() - 3 * 60 * 1000).toISOString();
        await samaquPatch(
          `wa_inbox?status=eq.processing&claimed_at=lt.${encodeURIComponent(staleBefore)}`,
          { status: 'pending', claimed_at: null, updated_at: new Date().toISOString() },
        );
      }

      // Jeda singkat; cron tetap menjadi fallback kalau trigger langsung gagal. Antrean kosong (kasus paling sering)
      // berhenti di sini: tidak ada yang perlu dilewati maupun diklaim.
      const adaPesan = await debounceNewest();

      // Pesan jam kerja admin dilewati sebelum antrean diambil: urusan admin, bukan bot. Rentangnya dari pengaturan jadwal
      // (sudah memperhitungkan mode libur); tidak terbaca = jadwal lama (Sen-Sab 07.30-16.40).
      if (adaPesan) await skipAdminHoursMessages(schedule ? schedule.adminWindows : adminHoursWindows(Date.now(), 3));

      const inbox = adaPesan ? await opsFetch(`/api/ops/wa-inbox?limit=${batchSize()}`) : null;
      items = Array.isArray(inbox?.items) ? inbox.items : [];
      if (items.length) {
        // Trace: id pesan (`wa_inbox.id`) yang sama dipakai sampai balasan terkirim.
        console.log(
          `[WA-TRACE] server-claim ${items.map((item: any) => String(item.id)).join(',')}`,
        );
      }
      if (!items.length) {
        await finishRun(service, runId, {
          mode: 'live',
          note: 'tidak ada pesan baru',
          duration_ms: Date.now() - startedAt,
        });
        return json({ ok: true, dry, handled: 0, note: 'Tidak ada pesan baru.' });
      }

      // Percakapan yang sudah diambil alih admin tidak dibalas bot.
      const held = await handoverSenders(service);
      const heldItems = items.filter((item) => held.has(String(item.sender || '')));
      for (const item of heldItems) {
        try {
          await opsFetch('/api/ops/wa-inbox', {
            method: 'PATCH',
            body: JSON.stringify({ id: item.id, action: 'skip', note: 'diambil alih admin' }),
          });
        } catch {
          // biarkan; run berikutnya mencoba lagi
        }
      }
      items = items.filter((item) => !held.has(String(item.sender || '')));
      if (!items.length) {
        await finishRun(service, runId, {
          mode: 'live',
          held: heldItems.length,
          note: 'semua pesan diambil alih admin',
          duration_ms: Date.now() - startedAt,
        });
        return json({
          ok: true,
          dry,
          handled: 0,
          held: heldItems.length,
          note: 'Semua pesan diambil alih admin.',
        });
      }

      // "Oke / ditunggu" sesudah ucapan penutup dilewati tanpa memanggil model, supaya tidak ada ucapan dobel.
      const iya = items.filter(iyaSesudahPenutup);
      for (const item of iya) {
        try {
          await opsFetch('/api/ops/wa-inbox', {
            method: 'PATCH',
            body: JSON.stringify({ id: item.id, action: 'skip', note: 'iya sesudah penutup' }),
          });
        } catch {
          // biarkan; run berikutnya mencoba lagi
        }
      }
      items = items.filter((item) => !iya.includes(item));
      if (!items.length) {
        await finishRun(service, runId, {
          mode: 'live',
          note: 'iya sesudah penutup: tidak dibalas',
          duration_ms: Date.now() - startedAt,
        });
        return json({ ok: true, dry, handled: 0, note: 'Tidak perlu dibalas.' });
      }

      // Satu run = satu percakapan. Pesan dari nomor lain dikembalikan ke antrean,
      // supaya pesan beruntun dari orang yang sama dibalas SEKALI (tidak "Siap Ka" berulang).
      const bySender = new Map<string, any[]>();
      for (const item of items) {
        const key = String(item.sender || '');
        if (!bySender.has(key)) bySender.set(key, []);
        bySender.get(key)!.push(item);
      }
      if (bySender.size > 1) {
        const ordered = [...bySender.entries()].sort((a, b) =>
          String(b[1][b[1].length - 1]?.created_at || '').localeCompare(
            String(a[1][a[1].length - 1]?.created_at || ''),
          ),
        );
        const keepSender = ordered[0][0];
        const dropIds = items
          .filter((item) => String(item.sender || '') !== keepSender)
          .map((item) => String(item.id));
        await samaquPatch(`wa_inbox?id=in.(${dropIds.join(',')})&status=eq.processing`, {
          status: 'pending',
          claimed_at: null,
          updated_at: new Date().toISOString(),
        });
        items = items.filter((item) => String(item.sender || '') === keepSender);
      }

      // Kunci per nomor: cegah chat yang sama diproses dua run bersamaan.
      const groupSender = String(items[0]?.sender || '');
      if (groupSender) {
        const locked = await acquireLock(service, groupSender, String(runId ?? ''));
        if (!locked) {
          const ids = items.map((item) => String(item.id));
          await samaquPatch(`wa_inbox?id=in.(${ids.join(',')})&status=eq.processing`, {
            status: 'pending',
            claimed_at: null,
            updated_at: new Date().toISOString(),
          });
          await finishRun(service, runId, {
            mode: 'live',
            note: 'percakapan sedang diproses run lain',
            duration_ms: Date.now() - startedAt,
          });
          return json({
            ok: true,
            dry,
            handled: 0,
            locked: true,
            note: 'Percakapan sedang diproses run lain.',
          });
        }
        lockedSender = groupSender;
      }

      for (const item of items) ctx.senders.set(String(item.id), String(item.sender || ''));
      claimedForRun = items.map((item) => ({ id: String(item.id), attempts: Number(item.attempts) || 0 }));
    }

    // Pesan bergambar (bukti transfer) dari batch ini + riwayatnya: dipakai catat_closing supaya
    // bukti yang dikirim SEBELUM data alamat lengkap tetap bisa dirujuk.
    ctx.proofs = collectProofs(items);
    // Tulisan customer untuk pagar closing: kode pos/nama yang tidak pernah ia tulis ditolak catat_closing.
    ctx.customerText = customerTextFrom(items);

    // Pengaman harga: daftar resmi dibaca ulang tiap run; gagal baca = run tetap jalan tanpa pengaman.
    try {
      ctx.priceRows = priceRows((await opsFetch('/api/ops/products'))?.items || []);
    } catch (error) {
      console.error('daftar harga tidak terbaca', error);
    }
    ctx.chatLines = items.flatMap((item: any) =>
      [...(item.riwayat || []).flatMap((h: any) => [h.message, h.reply_text]), item.message].filter(Boolean).map(String),
    );

    // Pilihan customer (warna/kain/series) dibaca kode dari tulisan customer, supaya tidak hilang saat ia menjawab singkat.
    const tulisanCustomer = items.flatMap((item: any) => [...(item.riwayat || []).map((h: any) => h.message), item.message]).filter(Boolean).map(String).slice(-25);
    ctx.pilihan = ringkasPilihan(tulisanCustomer);
    ctx.pernahBeli = mengakuPernahBeli(tulisanCustomer);
    const balasanKami = items
      .flatMap((item: any) => item.riwayat || [])
      .filter((h: any) => h.reply_text)
      .sort((a: any, b: any) => String(a.created_at).localeCompare(String(b.created_at)))
      .map((h: any) => ({ teks: String(h.reply_text), foto: Boolean(h.reply_media_url) }));
    ctx.pilihanKabur = pilihanKabur(items.map((item: any) => String(item.message || '')).join(' '), balasanKami);
    // Caption foto/video terakhir yang kami kirim (dari riwayat), untuk guard series foto.
    ctx.fotoTerakhir = items
      .flatMap((item: any) => item.riwayat || [])
      .filter((h: any) => h.reply_media_url && h.reply_text)
      .sort((a: any, b: any) => String(a.created_at).localeCompare(String(b.created_at)))
      .map((h: any) => String(h.reply_text))
      .pop();

    const question = items.map((item) => String(item.message || '')).join('\n').slice(0, 2000);
    ctx.adLead = looksLikeAdLead(question);
    const memory = await memoryContext(service);
    // Stok bonus dibaca ulang tiap run dari produk (bukan kuota promo), supaya bot
    // tidak pernah menawarkan cover yang sudah habis walau memory/persona tidak dibaca.
    // Status promo hari ini (saklar + tanggal dari menu Promo): dibaca ulang tiap run, bukan ditulis di persona.
    const promoStatus = await readPromoStatus(opsFetch);
    const bonusStock = await bonusStockContext(promoStatus ? promoStatus.fchBot : true);

    const system = [
      behavior.systemInstructions,
      memory ? `MEMORI ORGANISASI (sudah disetujui):\n${memory}` : '',
      promoStatusContext(promoStatus),
      bonusStock,
      priceTable(ctx.priceRows || []),
      pilihanSebagaiTeks(ctx.pilihan),
      ctx.pilihanKabur.length ? pesanPilihanKabur(ctx.pilihanKabur) : '',
      ctx.pernahBeli ? PESAN_PERNAH_BELI : '',
      // proof_url tidak perlu dikirim model: server mengisinya dari pesan bukti, dan
      // URL bertanda tangan yang panjang membuat markup kepotong.
      'ATURAN TEKNIS: closing cukup SATU panggilan catat_closing (sekaligus membuat draft Perlu Review dan mengabari admin; tool buat_draft_transaksi sudah tidak ada). Isi nomor, nominal, inbox_id pesan bukti, items (product_id dari cari_produk, color, size, quantity), nama, alamat lengkap, kecamatan, kota, provinsi, kode_pos, pesanan, kurir, ongkir (dan ongkir_asli kalau rekap_pesanan menyebutnya). Jangan sertakan proof_url atau free_cover_hanger — server yang mengisi. KODE POS (mengalahkan contoh di aturan lain): kalau customer tidak menulisnya, JANGAN ditanya dulu; langsung panggil catat_closing dengan kode_pos "tidak tahu" karena server mencarikannya dari kecamatan atau kelurahan. Tanya hanya kalau tool menolak, dan tanyakan persis yang diminta tool.',
      'ATURAN PRIVASI PESANAN: cek_pesanan hanya boleh dipanggil dengan nomor HP customer ini, nomor pesanan, atau nomor resi. Jangan pernah menyebut pesanan/resi yang bukan hasil pencarian nomor customer ini. Kalau belum ada nomor HP/nomor pesanan, tanya dulu — jangan menebak.',
      'ATURAN ONGKIR: saat memanggil cek_ongkir atau rekap_pesanan, kirim `items` (product_id dari cari_produk, size, quantity) untuk SEMUA barang yang JADI dibeli, dan hanya itu. Form atau invoice lama yang dikirim ulang customer (mis. untuk memberi alamat) bukan pesanan baru: ambil alamatnya saja, barangnya tetap yang sedang dibahas. Berat dihitung server dari database, jangan menebak. Total ke customer pakai angka "Total dengan ..." dari hasil cek_ongkir atau rekap_pesanan, jangan menjumlah sendiri.',
      'ALUR REKENING: sebelum menagih pembayaran, WAJIB panggil rekap_pesanan (inbox_id, items, kota, kecamatan, nama, alamat, layanan kalau sudah dipilih). Tool itu sudah memutuskan baris Bonus dan menyusun teks lengkap: kirim TEKS UNTUK CUSTOMER persis lewat kirim_wa, jangan menambah baris bonus, mengubah angka, atau membuat "invoice" kedua. Teks itu SUDAH memuat rekening dan permintaan bukti transfer: jangan kirim rekening atau rincian terpisah; boleh diawali SATU blok respons singkat di atasnya. Kalau rekap berbeda dari hitungan customer, jelaskan dan tunggu persetujuan.',
      'ATURAN KONTEKS & CLOSING LANJUTAN: baca "Konteks sebelumnya" dulu. Jawaban singkat customer (angka seperti "10230", atau "Iya", "yg ini") hampir selalu menjawab pertanyaan TERAKHIR kami di konteks itu: jangan tanya balik "maksudnya apa". Kalau customer sudah mengirim bukti transfer SEBELUMNYA (baris "lampiran gambar, inbox_id: …") dan data pesanan + alamat sekarang sudah lengkap, panggil catat_closing dengan inbox_id lampiran itu; nominal ambil dari balasan kami sebelumnya (mis. "Bukti transfer Rp408.000"). JANGAN menulis "langsung kami proses", "langsung saya proses", "pembayarannya sudah masuk" atau "data sudah lengkap" sebelum catat_closing berhasil.',
      ATURAN_BUKTI_DULUAN,
      ATURAN_UBAH_PESANAN,
      ATURAN_RESTOCK,
      catatanAktif() ? ATURAN_CATATAN : '',
      WA_AGENT_RULES,
      // Waktu SENGAJA di paling akhir: cache prompt mencocokkan dari depan, jadi bagian
      // yang berubah tiap menit harus ditaruh paling belakang. Dulu baris ini paling atas,
      // dan setiap perubahan menit membatalkan cache untuk persona + memori (~59.000
      // karakter) yang seharusnya dibaca ulang seharga cache, bukan harga input penuh.
      waktuSekarangWib(),
    ]
      .filter(Boolean)
      .join('\n\n---\n\n');

    const prefix = dry
      ? 'MODE UJI (DRY RUN): jangan kirim WhatsApp, jangan tulis lead.\n\n'
      : testMode
        ? 'MODE TES KIRIM NYATA: panggil kirim_wa TANPA inbox_id.\n\n'
        : '';

    // Lampiran Fonnte (media_url) ikut dikirim sebagai image_url — bukan cuma teks.
    // URL Fonnte KEDALUWARSA (404 text/plain); mengirimnya membuat provider menolak
    // seluruh request dengan 400. Jadi periksa dulu, hanya kirim yang benar-benar gambar.
    // Sumber gambar: ARSIP R2 (`media_key` → endpoint wa-media, berlaku 7 hari) lebih dulu,
    // baru link Fonnte. Link Fonnte hanya sementara — setelah kedaluwarsa jadi 404 dan
    // provider menolak request (400). Arsip sudah dibuat webhook saat pesan masuk.
    const candidateImages: string[] = [];
    for (const item of items) {
      const hasMedia = Boolean(item.media_key) || Boolean(item.media_url);
      if (!hasMedia) continue;
      const inboxId = String(item.id || '').trim();
      if (inboxId) {
        try {
          const signed = await opsFetch(`/api/ops/wa-media?inbox_id=${encodeURIComponent(inboxId)}`);
          const signedUrl = String(signed?.url || '').trim();
          if (signedUrl) {
            candidateImages.push(signedUrl);
            continue;
          }
        } catch {
          // arsip belum ada → jatuh ke link Fonnte
        }
      }
      const direct = String(item.media_url || '').trim();
      if (direct) candidateImages.push(direct);
    }
    const uniqueImages = [...new Set(candidateImages.filter((url) => /^https?:\/\//i.test(url)))].slice(0, 3);
    const checkedImages = await Promise.all(
      uniqueImages.map(async (url) => ({ url, ok: await isFetchableImage(url) })),
    );
    const imageParts = checkedImages
      .filter((entry) => entry.ok)
      .map((entry) => ({ type: 'image_url' as const, image_url: { url: entry.url } }));
    const droppedImages = checkedImages.length - imageParts.length;
    const imageNote = droppedImages > 0
      ? 'CATATAN SISTEM: ada lampiran gambar yang gagal diunduh (mungkin kedaluwarsa). Jangan mengaku sudah melihatnya; minta customer kirim ulang kalau gambarnya perlu dibaca.\n'
      : '';

    // Rem foto/salam dobel. Gagal baca = tanpa rem, balasan tetap jalan.
    ctx.recent = new Map();
    for (const sender of new Set(items.map((item: any) => String(item.sender || '')).filter(Boolean))) {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      const rows = await samaquGet(
        `wa_inbox?select=reply_text,reply_media_url,created_at&sender=eq.${encodeURIComponent(sender)}&created_at=gte.${since}&order=created_at.desc&limit=100`,
      ).catch(() => null);
      ctx.recent.set(normPhone(sender), {
        incoming: items.filter((item: any) => String(item.sender) === sender).map((item: any) => String(item.message || '')).join('\n'),
        replies: (Array.isArray(rows) ? rows : []).map((r: any) => ({ text: String(r.reply_text || ''), media: String(r.reply_media_url || ''), at: r.created_at })),
      });
    }
    // Bukti transfer pesanan website: datanya sudah di sistem, jangan ditanya ulang. Gagal baca = jalan seperti biasa.
    let websiteNote = '';
    if (imageParts.length) {
      try {
        const phone = normalizePhone(String(items.at(-1)?.sender || ''));
        const json = phone ? await opsFetch(`/api/ops/orders?search=${encodeURIComponent(phone)}&limit=20`) : null;
        ctx.websiteOrder = pendingWebsiteOrder((json?.orders || []).filter((o: any) => normalizePhone(o.customer_whatsapp) === phone));
        if (ctx.websiteOrder) websiteNote = `${websiteOrderNote(ctx.websiteOrder)}
`;
      } catch (error) {
        console.error('pesanan website tidak terbaca', error);
      }
    }
    // Catatan pesanan di pesan user (bukan system) supaya cache prompt tidak batal. Gagal baca = jalan seperti biasa.
    let dilepasAdmin: string | null = null;
    const catatanSender = normPhone(items[0]?.sender);
    if (!dry && !testMode && catatanAktif()) {
      try {
        ctx.catatan = await bacaCatatan(service, catatanSender);
        if (ctx.catatan) {
          const { data } = await service.from('wa_handover').select('released_at').eq('sender', String(items[0]?.sender || '')).maybeSingle();
          dilepasAdmin = (data as { released_at?: string } | null)?.released_at || null;
        }
      } catch (error) {
        console.error('[CATATAN] tidak terbaca:', errorMessage(error));
      }
    }
    const catatanTeks = catatanAktif() ? catatanSebagaiTeks(ctx.catatan, dilepasAdmin) : '';
    const userText = `${prefix}${imageNote}${websiteNote}${catatanTeks}${inboxPrompt(items)}`;
    trace.context(userText);
    if (droppedImages > 0) trace.event(`${droppedImages} lampiran gambar tidak bisa diunduh (kedaluwarsa), tidak dikirim ke model`);
    const messages: ToolChatMessage[] = [
      { role: 'system', content: system },
      {
        role: 'user',
        content: imageParts.length
          ? [{ type: 'text' as const, text: userText }, ...imageParts]
          : userText,
      },
    ];

    // Model bot WA: feature_models.wa bila diisi, kalau tidak default_model (perilaku lama).
    const waModel = resolveWaModel(row);
    const waReasoningEffort = reasoningEffortFor(waModel);

    const usedTools: string[] = [];
    let answer = '';
    let rounds = 0;
    /** Berapa kali panggilan tool dibaca dari markup teks (dibatasi supaya tidak loop). */
    let textFallbackRounds = 0;
    /** Berapa kali ronde kosong karena terpotong `length` sudah diulang (maks 1 per run). */
    let emptyLengthRetries = 0;
    /** Waktu mulai run (variabel `startedAt` di dalam loop menimpa yang di luar, jadi disalin dulu). */
    const runStartedAt = startedAt;

    for (; rounds < MAX_ROUNDS; rounds++) {
      // Anggaran waktu run: Supabase (paket Free) mematikan run yang melewati ~150 detik di tengah jalan, sehingga
      // balasan bisa terkirim sebagian lalu dobel saat pesan diproses ulang. Ronde baru tidak dimulai kalau
      // sisa anggaran tipis; run selesai rapi lewat jalur yang sama seperti batas MAX_ROUNDS (sisa pesan kembali ke antrean).
      const plan = planRound(Date.now() - runStartedAt, rounds);
      if (!plan.go) {
        trace.event(
          `berhenti: batas waktu run tercapai (${Math.round((Date.now() - runStartedAt) / 1000)} detik), ronde ${rounds + 1} tidak dimulai`,
        );
        break;
      }
      const startedAt = Date.now();
      const result = await mimoChatWithTools({
        apiKey,
        baseUrl: row.base_url,
        model: waModel,
        messages,
        tools: WA_TOOLS,
        temperature: behavior.temperature,
        // Jangan potong di 500: markup tool-call (alamat + nominal) bisa lebih panjang
        // dan dulu terpotong tepat sebelum `</tool_call>` sehingga tidak pernah dieksekusi.
        maxTokens: Math.min(behavior.maxTokens || 900, 1500),
        thinking: 'disabled',
        reasoningEffort: waReasoningEffort,
        // Batas waktu panggilan AI: maksimal 90 detik (sama dengan default di _shared/mimo.ts), tapi dipotong
        // oleh sisa anggaran run (lihat run-budget.ts) supaya satu panggilan lambat tidak membawa run melewati
        // batas Supabase. Dulu 45 detik di-hardcode dan memotong run yang wajar; angka 90 tetap batas atasnya.
        timeoutMs: plan.timeoutMs,
        // Kalau provider tetap menolak karena gambar, ulangi sekali tanpa gambar.
        retryWithoutImages: true,
      });

      // Catat token & perkiraan biaya supaya halaman AI Performance bisa menghitung
      // biaya bulan ini dan biaya per closing.
      await logUsage(service, {
        userId: null,
        userEmail: null,
        feature: 'wa',
        model: waModel,
        usage: result.usage,
        status: 'success',
        latencyMs: Date.now() - startedAt,
        estimatedCost: estimateCost(result.usage, priceForModel(waModel) || row.pricing),
      });

      // Provider kadang mengirim panggilan tool sebagai TEKS di `content`. Jalankan
      // lewat jalur yang sama seperti tool_calls terstruktur, supaya aksinya tidak hilang.
      const viaText = result.toolCalls.length === 0;
      const calls = viaText ? parseTextToolCalls(result.content) : result.toolCalls;

      trace.round({
        ms: Date.now() - startedAt,
        usage: result.usage,
        content: result.content,
        viaText: viaText && calls.length > 0,
        calls: calls.length,
        finish: result.finishReason,
      });

      // Model kadang menghabiskan seluruh jatah token tanpa menghasilkan teks maupun tool
      // (selesai: length, mis. 15 Nov 2026 run 7529). Ulangi ronde itu SEKALI saat itu juga
      // daripada menunggu cron menit berikutnya; percobaan ulang biasanya langsung berhasil.
      if (!calls.length && !String(result.content || '').trim() && result.finishReason === 'length' && emptyLengthRetries < 1) {
        emptyLengthRetries += 1;
        trace.event('AI terpotong batas panjang tanpa hasil (selesai: length): ronde diulang sekali');
        continue;
      }

      if (!calls.length) {
        // Tidak ada tool sama sekali -> ini balasan final. Teks yang berisi markup
        // tetap dibuang oleh cleanForCustomer sebelum dikirim ke customer.
        answer = result.content;
        break;
      }

      if (viaText) {
        if (textFallbackRounds >= 2) {
          // Model terus menulis markup walau sudah dieksekusi: berhenti, jangan loop.
          answer = '';
          break;
        }
        textFallbackRounds += 1;
      }

      messages.push({
        role: 'assistant',
        // Markup teks tidak diumpan balik ke model supaya tidak meniru formatnya.
        content: viaText ? null : result.content || null,
        tool_calls: calls,
      });

      for (const call of calls) {
        usedTools.push(call.function.name);
        const toolStartedAt = Date.now();
        const executed = await executeTool(call.function.name, call.function.arguments, ctx);
        trace.tool(call.function.name, call.function.arguments, executed.text, Date.now() - toolStartedAt, executed.isError === true);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: executed.text,
        });
      }
    }

    // Pesan lain dari pengirim yang sama (sudah dibalas satu kali) ditandai digabung,
    // supaya tidak dibalas lagi di run berikutnya.
    const handledSenders = new Set(
      items
        .filter((item) => ctx.handled.has(String(item.id)))
        .map((item) => String(item.sender || '')),
    );
    const extras = items.filter(
      (item) => !ctx.handled.has(String(item.id)) && handledSenders.has(String(item.sender || '')),
    );
    for (const item of extras) {
      try {
        await opsFetch('/api/ops/wa-inbox', {
          method: 'PATCH',
          body: JSON.stringify({ id: item.id, action: 'skip', note: 'digabung' }),
        });
        ctx.handled.add(String(item.id));
      } catch {
        // coba lagi run berikutnya
      }
    }

    // Pengaman: model sudah menyusun balasan tapi TIDAK memanggil kirim_wa sama sekali.
    // Hanya jalan kalau belum ada satu pun balasan terkirim di run ini.
    const outgoing = rapikanInvoice(cleanForCustomer(answer));
    if (outgoing && ctx.outbox.length === 0 && !(!ctx.proofs?.mediaIds.size && mengakuTerimaBukti(outgoing)) && !wrongPrice(outgoing, ctx.chatLines || [], ctx.priceRows || [])) {
      trace.event('model menyusun balasan tapi tidak memanggil kirim_wa: balasan teksnya dikirim otomatis oleh pengaman');
      const unanswered = items.filter((item) => !ctx.handled.has(String(item.id)));
      if (unanswered.length >= 1) {
        const item = unanswered[0];
        if (ctx.dry) {
          ctx.outbox.push({ nomor: String(item.sender || ''), pesan: outgoing, inbox_id: String(item.id) });
          ctx.handled.add(String(item.id));
        } else {
          try {
            await opsFetch('/api/ops/wa-inbox', {
              method: 'POST',
              body: JSON.stringify({
                target: String(item.sender || ''),
                message: outgoing,
                inbox_id: String(item.id),
              }),
            });
            ctx.handled.add(String(item.id));
            ctx.outbox.push({ nomor: String(item.sender || ''), pesan: outgoing, inbox_id: String(item.id) });
          } catch (error) {
            console.error('gagal kirim otomatis', error);
          }
        }

        for (const rest of unanswered.slice(1)) {
          if (ctx.dry) {
            ctx.handled.add(String(rest.id));
            continue;
          }
          try {
            await opsFetch('/api/ops/wa-inbox', {
              method: 'PATCH',
              body: JSON.stringify({ id: rest.id, action: 'skip', note: 'digabung' }),
            });
            ctx.handled.add(String(rest.id));
          } catch {
            // biarkan; run berikutnya
          }
        }
      }
    }

    const replied = [...ctx.handled].length;
    const leftover = items.filter((item) => !ctx.handled.has(String(item.id))).map((item) => item.id);

    // Kembalikan pesan yang belum sempat dibalas ke antrean (jangan biarkan "processing").
    if (leftover.length && !dry) {
      await samaquPatch(`wa_inbox?id=in.(${leftover.join(',')})&status=eq.processing`, {
        status: 'pending',
        claimed_at: null,
        updated_at: new Date().toISOString(),
      });
    }
    const toolNames = [...new Set(usedTools)];

    const detailParts: string[] = [];
    if (ctx.outbox.length) {
      detailParts.push(
        'BALASAN TERKIRIM:\n' +
          ctx.outbox
            .map((item) => `• ke ${item.nomor}${item.inbox_id ? ` [${item.inbox_id}]` : ''}\n${item.pesan}`)
            .join('\n\n'),
      );
    }
    if (answer) detailParts.push(`CATATAN MODEL:\n${answer}`);
    if (toolNames.length) detailParts.push(`TOOL: ${toolNames.join(', ')}`);
    if (leftover.length) detailParts.push(`BELUM TERJAWAB: ${leftover.join(', ')}`);
    if (rounds >= MAX_ROUNDS) trace.event(`berhenti: batas ${MAX_ROUNDS} ronde tercapai`);
    // Ringkasan hasil di atas (maks 6000), lalu langkah lengkap (konteks, ronde, tool + hasilnya).
    const detail = [detailParts.join('\n\n').slice(0, 6000), trace.render()].filter(Boolean).join('\n\n');

    await finishRun(service, runId, {
      mode: testMode ? 'test' : dry ? 'dry' : 'live',
      handled: items.length,
      replied,
      leftover: leftover.length,
      rounds,
      tools: toolNames,
      duration_ms: Date.now() - startedAt,
      note: answer ? answer.slice(0, 500) : null,
      detail,
      inboxIds: items.map((item) => String(item.id)),
      toolCalls: trace.toolCallRecords(),
    });

    if (lockedSender) {
      await releaseLock(service, lockedSender);
      lockedSender = null;
    }

    return json({
      ok: true,
      dry,
      test: testMode,
      adLead: ctx.adLead ?? false,
      handled: items.length,
      replied,
      rounds,
      tools: toolNames,
      outbox: ctx.outbox,
      answer: dry ? answer : undefined,
      ...(dry ? { catatan: ctx.catatan?.data ?? null, banding: ctx.banding ?? null } : {}),
      leftover,
    });
  } catch (error) {
    const message = errorMessage(error);
    console.error('wa-agent error', message);
    try {
      if (lockedSender) await releaseLock(serviceClient(), lockedSender);
    } catch {
      // abaikan
    }
    // Lepas pesan yang sedang diproses run ini SEKARANG, bukan menunggu pembersih 3 menit: satu
    // panggilan AI yang terputus (batas 45 detik) tidak boleh membuat customer menunggu lama.
    // Maksimal 3 percobaan per pesan; sesudah itu dibiarkan ke pembersih biasa supaya pesan
    // bermasalah tidak berputar tiap menit.
    try {
      const releasable = claimedForRun.filter((entry) => entry.attempts < 3).map((entry) => entry.id);
      if (releasable.length) {
        await samaquPatch(`wa_inbox?id=in.(${releasable.join(',')})&status=eq.processing`, {
          status: 'pending',
          claimed_at: null,
          updated_at: new Date().toISOString(),
        });
      }
    } catch {
      // pembersih 3 menit tetap jadi cadangan
    }
    try {
      // Langkah yang SUDAH terjadi sebelum error tetap tersimpan, supaya terlihat di Log Bot kenapa gagal.
      trace.event(`RUN GAGAL: ${message}`);
      await finishRun(serviceClient(), runId, {
        mode: 'error',
        error: message.slice(0, 500),
        duration_ms: Date.now() - startedAt,
        detail: trace.render(),
        inboxIds: claimedForRun.map((entry) => entry.id),
        toolCalls: trace.toolCallRecords(),
      });
    } catch {
      // jangan sampai logging menggagalkan respons
    }
    return json({ ok: false, error: message }, 500);
  }
});
