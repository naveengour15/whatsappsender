import React from 'react';

const P = {
  chat: 'M4 5h16v11H9l-5 4V5z',
  numbers: 'M7 3h10v18H7zM11 18h2',
  out: 'M10 4H5v16h5M14 8l4 4-4 4M18 12H9',
  send: 'M4 12l16-8-6 16-3-7-7-1z',
  clip: 'M20 11l-8 8a5 5 0 01-7-7l9-9a3.5 3.5 0 015 5l-9 9a2 2 0 01-3-3l8-8',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM21 21l-5-5',
  down: 'M6 9l6 6 6-6',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6L6 18',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  reply: 'M10 8V4L3 11l7 7v-4c6 0 9 2 11 6-1-6-4-11-11-12z',
  template: 'M5 4h14v16H5zM8 9h8M8 13h8M8 17h5',
  contacts: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 4a4 4 0 010 7M22 21c0-3-2-5-4-5.5',
  broadcast: 'M3 11v2l13 5V6zM16 9a4 4 0 010 6M6 14l1 6h3l-1-5',
  settings: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19 12a7 7 0 00-.1-1.3l2-1.5-2-3.4-2.3 1a7 7 0 00-2.3-1.3L14 3h-4l-.4 2.5A7 7 0 007.3 6.8l-2.3-1-2 3.4 2 1.5A7 7 0 005 12c0 .4 0 .9.1 1.3l-2 1.5 2 3.4 2.3-1a7 7 0 002.3 1.3L10 21h4l.4-2.5a7 7 0 002.3-1.3l2.3 1 2-3.4-2-1.5c.1-.4.1-.9.1-1.3z',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  upload: 'M12 16V4M7 9l5-5 5 5M4 20h16',
  refresh: 'M20 5v5h-5M4 19v-5h5M6 9a7 7 0 0111-2l3 3M18 15a7 7 0 01-11 2l-3-3',
  menu: 'M4 7h16M4 12h16M4 17h16',
  spark: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2L12 3z',
  check: 'M5 12l5 5L20 7',
  chevronRight: 'M9 6l6 6-6 6',
  dashboard: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  bell: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
  volume: 'M11 5L6 9H2v6h4l5 4V5zM15.5 8.5a5 5 0 010 7M19 5a9.5 9.5 0 010 14',
  volumeOff: 'M11 5L6 9H2v6h4l5 4V5zM22 9l-6 6M16 9l6 6',
  copy: 'M9 9h10v11H9zM5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1',
  shield: 'M12 3l7 4v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V7l7-4z',
  layers: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5M3 17l9 5 9-5',
  key: 'M15 7a4 4 0 10-3.5 6l-7 7v-3h3v-3h3l1.5-1.5A4 4 0 0015 7z',
  external: 'M14 4h6v6M10 14L20 4M18 13v6a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h6',
  wallet: 'M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm13 5a1.5 1.5 0 103 0 1.5 1.5 0 00-3 0z',
};

export function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name]} />
    </svg>
  );
}

const COLORS = [
  'linear-gradient(135deg, #6d54e8, #4c35bd)',
  'linear-gradient(135deg, #8b5cf6, #6366f1)',
  'linear-gradient(135deg, #ec4899, #8b5cf6)',
  'linear-gradient(135deg, #3b82f6, #6366f1)',
  'linear-gradient(135deg, #0ea5e9, #4f46e5)',
  'linear-gradient(135deg, #10b981, #0d9488)',
  'linear-gradient(135deg, #f59e0b, #ea580c)',
];

export function Avatar({ name, size = 40 }) {
  const s = (name || '?').trim();
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const initial = /[a-z0-9]/i.test(s[0] || '') ? s[0].toUpperCase() : '#';
  return (
    <span className="avatar" style={{ width: size, height: size, background: COLORS[h % COLORS.length], fontSize: size * 0.4 }}>
      {initial}
    </span>
  );
}

export function RingGauge({ percent = 0, label, size = 54 }) {
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = 21;
  const c = 2 * Math.PI * r;
  const offset = c - (p / 100) * c;
  return (
    <div className="ring-gauge" style={{ width: size, height: size }}>
      <svg viewBox="0 0 52 52" width={size} height={size}>
        <defs>
          <linearGradient id="ringGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#8b6ef6" />
            <stop offset="100%" stopColor="#5638d4" />
          </linearGradient>
        </defs>
        <circle className="ring-track" cx="26" cy="26" r={r} />
        <circle className="ring-fill" cx="26" cy="26" r={r} strokeDasharray={c} strokeDashoffset={offset} />
      </svg>
      <span>{label ?? `${p}%`}</span>
    </div>
  );
}

export function Ticks({ status }) {
  if (status === 'sending') return <span className="tick tick-wait" title="Sending">…</span>;
  if (status === 'failed') return <span className="tick tick-fail" title="Failed">!</span>;
  const double = status === 'delivered' || status === 'read';
  return (
    <svg className={`tick ${status === 'read' ? 'tick-read' : ''}`} width="18" height="12" viewBox="0 0 18 12" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-label={status}>
      <path d="M1.5 6.5L5 10l7-8" />
      {double && <path d="M7.5 9.5L9 10l7-8" />}
    </svg>
  );
}

const pad = (n) => String(n).padStart(2, '0');
export const timeShort = (d) => { const x = new Date(d); return `${pad(x.getHours())}:${pad(x.getMinutes())}`; };
const sameDay = (a, b) => a.toDateString() === b.toDateString();
export function listTime(d) {
  if (!d) return '';
  const x = new Date(d), now = new Date();
  if (sameDay(x, now)) return timeShort(x);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(x, y)) return 'Yesterday';
  return `${pad(x.getDate())}/${pad(x.getMonth() + 1)}/${String(x.getFullYear()).slice(2)}`;
}
export function dayLabel(d) {
  const x = new Date(d), now = new Date();
  if (sameDay(x, now)) return 'Today';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(x, y)) return 'Yesterday';
  return x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
export const contactTitle = (c) => c.name || (c.wa_id ? `+${c.wa_id}` : 'Unknown');
