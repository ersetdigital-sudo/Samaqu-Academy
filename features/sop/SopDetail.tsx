'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/Icon';
import type { Sop } from '@/lib/types';
import { formatDate } from '@/lib/utils/format';

interface SopDetailProps {
  item: Sop;
  canManage: boolean;
  onEdit: (item: Sop) => void;
  onDelete: (item: Sop) => void;
}

/** Menu titik tiga: Hapus. Menutup lewat klik di luar atau Escape. */
function SopMenu({ onDelete }: { onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="sop-menu" ref={wrapRef}>
      <button
        type="button"
        className="icb"
        aria-label="Menu lainnya"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="sop-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      </button>
      {open ? (
        <div className="sop-menu-pop" role="menu">
          <button
            type="button"
            role="menuitem"
            className="sop-menu-item danger"
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
          >
            <Icon name="trash-2" size={15} />
            Hapus SOP
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** "Kondisi: tindakan" jadi dua kolom; langkah tanpa pola itu tampil utuh. */
function splitStep(step: string): [string, string] {
  const at = step.indexOf(': ');
  return at > 0 && at <= 90 ? [step.slice(0, at), step.slice(at + 2)] : ['', step];
}

/** Kartu detail SOP terpilih, disusun seperti dokumen SOP. Bagian yang datanya kosong disembunyikan. */
export function SopDetail({ item, canManage, onEdit, onDelete }: SopDetailProps) {
  const rows = item.steps.map(splitStep);
  const split = rows.some(([when]) => when);
  const people = [
    ['Pelaksana', item.executor],
    ['Pengawas', item.supervisor],
  ].filter(([, name]) => name);

  const sections: [string, ReactNode][] = [['Tujuan', <p key="p">{item.purpose}</p>]];
  if (item.scope) sections.push(['Ruang Lingkup', <p key="s">{item.scope}</p>]);
  if (people.length) {
    sections.push([
      'Penanggung Jawab',
      <dl className="sop-people" key="o">
        {people.map(([role, name]) => (
          <div key={role}>
            <dt>{role}</dt>
            <dd>{name}</dd>
          </div>
        ))}
      </dl>,
    ]);
  }
  sections.push([
    'Prosedur',
    <table className="sop-table" key="t">
      <thead>
        <tr>
          <th>No</th>
          {split ? <th>Kondisi</th> : null}
          <th>{split ? 'Tindakan' : 'Kegiatan'}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([when, action], index) => (
          <tr key={`${index}-${action}`}>
            <td>{index + 1}</td>
            {split && when ? <td className="when">{when}</td> : null}
            <td colSpan={split && !when ? 2 : 1}>{action}</td>
          </tr>
        ))}
      </tbody>
    </table>,
  ]);
  if (item.notes) sections.push(['Catatan Penting', <p key="n">{item.notes}</p>]);
  if (item.madeBy || item.approvedBy) {
    sections.push([
      'Pengesahan',
      <div className="sop-sign" key="g">
        <div>
          <span>Dibuat oleh</span>
          <b>{item.madeBy || '—'}</b>
        </div>
        <div>
          <span>Disetujui oleh</span>
          <b>{item.approvedBy || '—'}</b>
        </div>
      </div>,
    ]);
  }

  return (
    <article className="card sop-detail" id="sop-detail">
      {canManage ? (
        <div className="sop-tools">
          <button type="button" className="btn sm" onClick={() => onEdit(item)}>
            <Icon name="pencil" />
            Edit
          </button>
          <SopMenu onDelete={() => onDelete(item)} />
        </div>
      ) : null}

      <header className="sop-kop">
        <div className="sop-kop-brand">
          <b>SAMAQU</b>
          <span>Customer Service</span>
        </div>
        <div className="sop-kop-title">
          <span>Standar Operasional Prosedur</span>
          <h2>{item.title}</h2>
        </div>
        <dl className="sop-kop-meta">
          {item.docNo ? (
            <div>
              <dt>No. Dokumen</dt>
              <dd>{item.docNo}</dd>
            </div>
          ) : null}
          {item.updatedAt ? (
            <div>
              <dt>Direvisi</dt>
              <dd>{formatDate(item.updatedAt)}</dd>
            </div>
          ) : null}
        </dl>
      </header>

      {sections.map(([title, body], index) => (
        <section className="sop-sec" key={title}>
          <h3>
            {index + 1}. {title}
          </h3>
          {body}
        </section>
      ))}
    </article>
  );
}
