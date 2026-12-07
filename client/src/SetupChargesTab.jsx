import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

function exportCsv(records) {
  const headers = [
    'Invoice No', 'Date', 'Business Name', 'Owner Name', 'Phone Number', 'Email',
    'GSTIN', 'PAN', 'Address', 'Total Paid (INR)', 'Wallet Credited (INR)',
    'WhatsApp Setup Charge (INR)', 'Method', 'Razorpay Payment ID',
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    headers.map(esc).join(','),
    ...records.map((r) => [
      r.invoice_no, fmtDate(r.paid_at), r.business_name, r.owner_name, r.phone, r.email,
      r.gstin, r.pan_number, r.business_address, r.total_paid, r.wallet_credited,
      r.setup_charge, r.method, r.razorpay_payment_id,
    ].map(esc).join(',')),
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `whatsapp-setup-charges-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export default function SetupChargesTab({ onOpenClient, onGoSettings }) {
  const [data, setData] = useState({
    totals: {
      total_setup_charges: 0,
      month_setup_charges: 0,
      total_gross: 0,
      total_wallet_credited: 0,
      total_clients: 0,
      month_clients: 0,
    },
    records: [],
  });
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(() => {
    const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    return api(`/super/setup-charges${qs}`)
      .then(setData)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [q]);

  useEffect(() => {
    const t = setTimeout(load, 180);
    return () => clearTimeout(t);
  }, [load]);

  const { totals, records } = data;

  return (
    <>
      <div className="page-head">
        <div>
          <h2>WhatsApp Setup &amp; Platform Charges</h2>
          <p className="muted">
            Dedicated ledger of WhatsApp Setup / Platform Charges collected during client onboarding (separated from client wallet recharge credits).
          </p>
        </div>
        <div className="row-gap">
          <button type="button" className="btn small" onClick={load}>
            <Icon name="refresh" size={14} /> Refresh
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!records.length}
            onClick={() => exportCsv(records)}
          >
            <Icon name="file" size={14} /> Export CSV
          </button>
          <button type="button" className="btn small primary" onClick={onGoSettings}>
            <Icon name="settings" size={14} /> Configure Charges
          </button>
        </div>
      </div>

      {/* Top Total Amount KPI Cards */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Total Setup Charges Collected</span>
            <strong className="kpi-val ok-txt">{fmtInr(totals.total_setup_charges)}</strong>
            <small className="kpi-sub">{totals.total_clients} onboarded client{totals.total_clients === 1 ? '' : 's'}</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="spark" size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <span className="kpi-label">Setup Charges (This Month)</span>
            <strong className="kpi-val">{fmtInr(totals.month_setup_charges)}</strong>
            <small className="kpi-sub ok-txt">{totals.month_clients} client{totals.month_clients === 1 ? '' : 's'} this month</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="layers" size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <span className="kpi-label">Credited to Client Wallets</span>
            <strong className="kpi-val">{fmtInr(totals.total_wallet_credited)}</strong>
            <small className="kpi-sub">Added to client recharge history</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="wallet" size={20} /></span>
        </div>

        <div className="kpi-card">
          <div>
            <span className="kpi-label">Total Onboarding Gross Paid</span>
            <strong className="kpi-val">{fmtInr(totals.total_gross)}</strong>
            <small className="kpi-sub">Setup Charges + Wallet Credit</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="file" size={20} /></span>
        </div>
      </div>

      {/* Search Bar */}
      <div className="toolbar">
        <div className="search grow">
          <Icon name="search" size={16} />
          <input
            placeholder="Search by business name, owner name, phone number, email, GSTIN, or Razorpay payment ID…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {/* Setup Charges History Table */}
      <div className="table-wrap">
        <div className="card-head">
          <div>
            <h3>Setup Charges Collection History ({records.length})</h3>
            <small className="muted">Client details, phone numbers, KYC info, wallet recharge credit &amp; retained WhatsApp setup charge per onboarding</small>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Invoice &amp; Date</th>
              <th>Business &amp; Owner Name</th>
              <th>Phone &amp; Email</th>
              <th>KYC &amp; Address</th>
              <th>Total Paid</th>
              <th>Wallet Recharge</th>
              <th>Setup Charge</th>
              <th>Payment Ref</th>
              <th className="acts">Action</th>
            </tr>
          </thead>
          <tbody>
            {records.map((r) => (
              <tr key={r.id}>
                <td>
                  <strong>#{r.invoice_no}</strong>
                  <small className="muted block">{fmtDate(r.paid_at)}</small>
                </td>
                <td>
                  <strong
                    style={{ cursor: 'pointer', color: 'var(--accent)' }}
                    onClick={() => onOpenClient && onOpenClient(r.tenant_id)}
                    title="Open Client Management Hub"
                  >
                    {r.business_name}
                  </strong>
                  <small className="muted block">{r.owner_name}</small>
                </td>
                <td>
                  <strong>{r.phone}</strong>
                  <small className="muted block">{r.email}</small>
                </td>
                <td style={{ maxWidth: 210 }}>
                  {(r.gstin || r.pan_number) ? (
                    <small className="block">
                      {r.gstin ? `GST: ${r.gstin}` : ''}{r.gstin && r.pan_number ? ' · ' : ''}{r.pan_number ? `PAN: ${r.pan_number}` : ''}
                    </small>
                  ) : (
                    <small className="muted block">—</small>
                  )}
                  {r.business_address && <small className="muted block">{r.business_address}</small>}
                </td>
                <td><strong>{fmtInr(r.total_paid)}</strong></td>
                <td>
                  <strong className="ok-txt">+{fmtInr(r.wallet_credited)}</strong>
                  <small className="muted block">In client wallet</small>
                </td>
                <td>
                  <span className="pill ok" style={{ fontWeight: 800, fontSize: 12.5 }}>
                    {fmtInr(r.setup_charge)}
                  </span>
                </td>
                <td>
                  <span className={`pill ${r.method === 'razorpay' ? 'ok' : 'warn'}`}>
                    {r.method === 'razorpay' ? 'Razorpay' : 'Manual'}
                  </span>
                  {r.razorpay_payment_id && <small className="muted block">{r.razorpay_payment_id}</small>}
                </td>
                <td className="acts">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => onOpenClient && onOpenClient(r.tenant_id)}
                  >
                    <Icon name="external" size={13} /> Client
                  </button>
                </td>
              </tr>
            ))}
            {!loading && !records.length && (
              <tr>
                <td colSpan="9" className="empty">
                  No onboarding setup charges recorded yet. Once a client completes onboarding payment via Razorpay, it will appear here automatically.
                </td>
              </tr>
            )}
            {loading && (
              <tr>
                <td colSpan="9" className="empty">Loading setup charges history…</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
