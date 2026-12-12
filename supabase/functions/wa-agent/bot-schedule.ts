/**
 * Jadwal bot dari pengaturan samaqu (kartu "Bot WhatsApp" di Beranda panel admin): jam kerja admin (bot diam) dan mode libur
 * (bot aktif 24 jam sampai waktu tertentu). Keputusannya dihitung di samaqu (`GET /api/admin/wa-bot-schedule`); bot hanya membaca:
 *  - `botActive`: boleh memproses/membalas sekarang?
 *  - `adminWindows`: rentang pesan jam admin yang dilewati (urusan admin), sudah memperhitungkan mode libur.
 *
 * Gagal membaca (jaringan, timeout, respons tidak sesuai) = `null`, dan pemanggil memakai jadwal LAMA (`isWaOnline` +
 * `adminHoursWindows` di `_shared/wa/schedule.mjs`), jadi bot tidak pernah berhenti atau salah jadwal karena API jadwal bermasalah.
 * Jadwal hanya berlaku di atas mode bot (`wa_bot_control`) dan handover admin; keduanya tidak disentuh di sini.
 */

export interface BotScheduleDecision {
  botActive: boolean;
  adminWindows: Array<{ from: string; to: string }>;
  /** Kalimat status untuk log, mis. "Bot diam (jam admin) sampai 16.30". */
  label: string;
}

const READ_TIMEOUT_MS = 4000;

type OpsFetch = (pathname: string, init?: RequestInit) => Promise<any>;

/** Pastikan bentuk respons sesuai; kalau tidak, `null` (pakai jadwal lama). */
export function parseBotSchedule(json: any): BotScheduleDecision | null {
  if (!json || typeof json.bot_active !== 'boolean' || !Array.isArray(json.admin_windows)) return null;
  const windows = json.admin_windows;
  const valid = windows.every(
    (w: any) => w && typeof w.from === 'string' && typeof w.to === 'string' && Number.isFinite(Date.parse(w.from)) && Number.isFinite(Date.parse(w.to)),
  );
  if (!valid) return null;
  return {
    botActive: json.bot_active,
    adminWindows: windows.map((w: any) => ({ from: w.from, to: w.to })),
    label: String(json?.status?.label || ''),
  };
}

export async function readBotSchedule(opsFetch: OpsFetch): Promise<BotScheduleDecision | null> {
  try {
    const json = await opsFetch('/api/admin/wa-bot-schedule', { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    return parseBotSchedule(json);
  } catch {
    return null;
  }
}
