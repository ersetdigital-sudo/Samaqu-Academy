/** Label chat customer — satu sumber kebenaran untuk halaman /labels. */
export interface LabelStage {
  id: string;
  name: string;
  /** Keterangan pendek di bawah nama label pada alur. */
  step: string;
  definition: string;
  criteria: string[];
  actions: string[];
  mistakes: string[];
}

export const LABEL_STAGES: LabelStage[] = [
  {
    id: 'leads-baru',
    name: 'Leads Baru',
    step: 'Chat baru masuk',
    definition: 'Customer baru chat.',
    criteria: [
      'Chat baru masuk',
    ],
    actions: [
      'Catat leads ke sistem',
      'Pasang label Leads Baru',
    ],
    mistakes: [
      'Chat belum dicatat sebagai leads',
      'Chat dibiarkan tanpa label',
    ],
  },
  {
    id: 'menunggu-pembayaran',
    name: 'Menunggu Pembayaran',
    step: 'Alamat lengkap, belum transfer',
    definition: 'Customer sudah kirim alamat lengkap, tapi belum transfer.',
    criteria: [
      'Alamat lengkap sudah dikirim customer',
      'Belum transfer',
    ],
    actions: [
      'Ganti label jadi Menunggu Pembayaran',
    ],
    mistakes: [
      'Label masih Menunggu Pembayaran padahal customer sudah transfer',
    ],
  },
  {
    id: 'closing',
    name: 'Closing',
    step: 'Sudah transfer',
    definition: 'Customer sudah transfer.',
    criteria: [
      'Customer sudah transfer',
      'Mutasi sudah dicek',
    ],
    actions: [
      'Cek mutasi dulu',
      'Ganti label jadi Closing',
    ],
    mistakes: [
      'Label Closing dipasang sebelum mutasi dicek',
    ],
  },
  {
    id: 'tukar-size-warna',
    name: 'Tuker Size & Warna',
    step: 'Minta tukar',
    definition: 'Customer minta tukar size atau warna.',
    criteria: [
      'Customer minta tukar size atau warna',
    ],
    actions: [
      'Pasang label Tuker Size & Warna',
    ],
    mistakes: [
      'Permintaan tukar tidak diberi label sehingga terlewat',
    ],
  },
  {
    id: 'repeat',
    name: 'Repeat',
    step: 'Beli lagi atau lebih dari 1',
    definition: 'Beli lebih dari 1 barang, atau customer lama order lagi.',
    criteria: [
      'Beli lebih dari 1 barang, atau customer lama order lagi',
      'Sudah transfer',
    ],
    actions: [
      'Pasang 2 label: Closing dan Repeat',
    ],
    mistakes: [
      'Hanya pasang Closing, label Repeat lupa',
    ],
  },
  {
    id: 'gosend',
    name: 'GoSend',
    step: 'Minta kirim GoSend',
    definition: 'Customer minta kirim pakai GoSend.',
    criteria: [
      'Customer minta kirim pakai GoSend',
    ],
    actions: [
      'Pasang 2 label: Closing dan GoSend',
      'Kalau juga Repeat, pasang ketiganya',
    ],
    mistakes: [
      'Label GoSend lupa dipasang sehingga dikirim pakai kurir lain',
    ],
  },
];

export const LABEL_RULES: string[] = [
  'Ganti label sebelum pindah ke chat lain.',
  'Nama label baku: Leads Baru, Menunggu Pembayaran, Closing, Tuker Size & Warna, Repeat, GoSend. Jangan buat varian nama.',
  'Label yang sudah tidak berlaku dilepas, mis. Menunggu Pembayaran diganti Closing.',
  'Satu chat boleh punya lebih dari satu label: Closing + Repeat, Closing + GoSend, atau ketiganya.',
  'Label menempel di chat, bukan di nama kontak atau di grup.',
  'Akhir shift: tidak boleh ada chat tanpa label.',
];

export const WHATSAPP_STEPS: string[] = [
  'Buka WhatsApp Business → Setelan → Label → Tambah label.',
  'Buat 6 label dengan nama persis seperti daftar di halaman ini, di setiap HP admin.',
  'Pasang label dari daftar chat: tekan lama chat atau buka menu chat → Label.',
];

export const PLACEMENT = [
  {
    title: 'SOP — aturan dan langkahnya',
    detail: 'Kapan tiap label dipasang dan dilepas.',
    href: '/sop',
  },
  {
    title: 'Job Desk — kewajiban hariannya',
    detail: 'Siapa yang wajib mengisi label dan siapa yang mengecek label tiap akhir shift.',
    href: '/jobdesk',
  },
] as const;
