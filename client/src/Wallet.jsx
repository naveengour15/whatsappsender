import React, { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { Icon } from './ui.jsx';

const fmtInr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

function printGstInvoice(inv, tenant, platform) {
  const w = window.open('', '_blank', 'width=760,height=680');
  if (!w) return;
  const invNo = `INV-${String(inv.id).padStart(4, '0')}`;
  w.document.write(`<!doctype html><html><head><title>Tax Invoice ${invNo}</title>
    <style>
      body{font-family:system-ui,sans-serif;padding:38px;color:#181434;max-width:680px;margin:auto}
      .top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #6246e5;padding-bottom:18px;margin-bottom:22px}
      h1{margin:0;color:#6246e5;font-size:22px} .muted{color:#666;font-size:13px;line-height:1.5}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-bottom:22px}
      .box{background:#f7f6fc;border-radius:10px;padding:12px 14px;font-size:13px}
      table{width:100%;border-collapse:collapse;margin:16px 0}
      th,td{text-align:left;padding:11px 12px;border-bottom:1px solid #e5e7eb;font-size:13.5px}
      th{background:#f6f5fc;font-size:11.5px;text-transform:uppercase}
      .r{text-align:right}
      .summary{width:280px;margin-left:auto;margin-top:14px;font-size:14px}
      .summary div{display:flex;justify-content:space-between;padding:5px 0}
      .summary .grand{border-top:2px solid #181434;margin-top:6px;padding-top:8px;font-weight:800;font-size:16px}
      .badge{display:inline-block;padding:3px 10px;border-radius:99px;background:#e3f9f0;color:#0f9d6e;font-weight:700;font-size:11.5px;margin-top:6px}
    </style></head><body>
    <div class="top">
      <div><h1>TAX INVOICE</h1><div class="muted">${platform?.company_name || 'FSR WhatsApp Sender'}${platform?.company_gstin ? `<br/>GSTIN: <strong>${platform.company_gstin}</strong>` : ''}</div></div>
      <div style="text-align:right"><strong>#${invNo}</strong><div class="muted">${fmtDate(inv.paid_at || inv.created_at)}</div><span class="badge">PAID</span></div>
    </div>
    <div class="grid">
      <div class="box"><strong>Billed To</strong><br/>${tenant?.name || 'Client Workspace'}${tenant?.gstin ? `<br/>GSTIN: <strong>${tenant.gstin}</strong>` : ''}</div>
      <div class="box"><strong>Payment Details</strong><br/>Method: ${inv.method === 'razorpay' ? 'Razorpay Online' : 'Manual UPI / Bank'}<br/>Ref: ${inv.razorpay_payment_id || inv.notes || invNo}</div>
    </div>
    <table>
      <thead><tr><th>Description</th><th class="r">Wallet Credit</th><th class="r">GST (${inv.gst_percent}%)</th><th class="r">Total</th></tr></thead>
      <tbody>
        ${inv.purpose === 'onboarding' ? `
        <tr>
          <td>Prepaid WhatsApp Message Wallet Recharge (Onboarding)</td>
          <td class="r">${fmtInr(inv.base_amount)}</td>
          <td class="r">${fmtInr(0)}</td>
          <td class="r"><strong>${fmtInr(inv.base_amount)}</strong></td>
        </tr>
        <tr>
          <td>WhatsApp Business API Setup &amp; Platform Charges</td>
          <td class="r">${fmtInr(Math.max(0, Number(inv.total_amount) - Number(inv.base_amount)))}</td>
          <td class="r">${fmtInr(0)}</td>
          <td class="r"><strong>${fmtInr(Math.max(0, Number(inv.total_amount) - Number(inv.base_amount)))}</strong></td>
        </tr>` : `
        <tr>
          <td>${inv.purpose === 'wallet' ? 'Prepaid WhatsApp Message Wallet Recharge' : `${inv.plan_name || 'Subscription'} Plan`}</td>
          <td class="r">${fmtInr(inv.base_amount)}</td>
          <td class="r">${fmtInr(inv.gst_amount)}</td>
          <td class="r"><strong>${fmtInr(inv.total_amount)}</strong></td>
        </tr>`}
      </tbody>
    </table>
    <div class="summary">
      <div><span>Wallet Credit (Taxable)</span><span>${fmtInr(inv.base_amount)}</span></div>
      <div><span>GST (${inv.gst_percent}%)</span><span>${fmtInr(inv.gst_amount)}</span></div>
      <div class="grand"><span>Total Paid</span><span>${fmtInr(inv.total_amount)}</span></div>
    </div>
    <p class="muted" style="margin-top:32px">This is a computer-generated GST tax invoice. Wallet balance is credited for base amount (${fmtInr(inv.base_amount)}) and failed WhatsApp deliveries are automatically refunded to your wallet.</p>
    <script>window.print();</script></body></html>`);
  w.document.close();
}

export default function Wallet({ me, isAdmin, socket, onBalanceChange, onOpenSettings }) {
  const [data, setData] = useState(null);
  const [txFilter, setTxFilter] = useState('');
  const [amount, setAmount] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    try {
      const q = txFilter ? `?type=${txFilter}` : '';
      const r = await api(`/billing/wallet${q}`);
      setData(r);
      const packs = Array.isArray(r.recharge_amounts) ? r.recharge_amounts : [];
      setAmount((cur) => (cur && packs.includes(cur) ? cur : (packs[0] ?? null)));
      if (onBalanceChange) onBalanceChange(r.wallet_balance, r.rates);
    } catch { /* ignore */ }
  }, [txFilter, onBalanceChange]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!socket) return undefined;
    const onW = () => load();
    socket.on('wallet:update', onW);
    return () => socket.off('wallet:update', onW);
  }, [socket, load]);

  const packs = Array.isArray(data?.recharge_amounts) ? data.recharge_amounts : [];
  const baseAmt = packs.includes(Number(amount)) ? Number(amount) : (packs[0] || 0);
  const gstPct = Number(data?.platform?.gst_percent ?? 18);
  const gstAmt = Number(((baseAmt * gstPct) / 100).toFixed(2));
  const totalPay = Number((baseAmt + gstAmt).toFixed(2));

  async function handleRecharge(e) {
    e.preventDefault();
    if (!packs.includes(baseAmt)) {
      setMsg({ ok: false, text: 'Please select an allowed recharge pack.' });
      return;
    }
    setBusy(true); setMsg(null);
    try {
      const ok = await loadRazorpayScript();
      if (!ok) throw new Error('Could not load Razorpay Checkout script.');
      const order = await api('/billing/wallet/razorpay/order', {
        method: 'POST',
        body: { amount: baseAmt },
      });
      const rzp = new window.Razorpay({
        key: order.key_id,
        amount: order.amount,
        currency: order.currency,
        name: data?.platform?.company_name || 'FSR WhatsApp Sender',
        description: `Wallet Credit ${fmtInr(order.base_amount)} + ${order.gst_percent}% GST`,
        order_id: order.order_id,
        prefill: { name: me.name, email: me.email },
        theme: { color: me.tenant?.branding?.brand_color || '#6246e5' },
        handler: async (resp) => {
          try {
            const v = await api('/billing/wallet/razorpay/verify', { method: 'POST', body: resp });
            setMsg({ ok: true, text: `Recharge successful! ${fmtInr(v.credited)} credited to your message wallet.` });
            load();
          } catch (e2) { setMsg({ ok: false, text: e2.message }); }
        },
      });
      rzp.open();
    } catch (e2) {
      setMsg({ ok: false, text: e2.message });
    }
    setBusy(false);
  }

  if (!data) return <div className="page wide-page"><div className="empty panel">Loading wallet & billing…</div></div>;
  const r = data.rates || {};
  const bal = Number(data.wallet_balance || 0);

  return (
    <div className="page wide-page">
      <div className="page-head">
        <div>
          <h2>Message Wallet & Billing</h2>
          <p className="muted">Prepaid pay-per-message balance · Deducted by template category · Failed deliveries are automatically refunded.</p>
        </div>
      </div>

      {/* Top 4 Wallet KPIs */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Available Wallet Balance</span>
            <strong className="kpi-val" style={{ color: bal < 100 ? 'var(--danger)' : 'var(--text)' }}>{fmtInr(bal)}</strong>
            <small className={`kpi-sub ${bal < 100 ? 'bad-text' : 'ok-txt'}`}>{bal < 100 ? 'Low balance — recharge now' : 'Ready for messages & broadcasts'}</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="wallet" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Net Spend (This Month)</span>
            <strong className="kpi-val">{fmtInr(data.month_stats.spent)}</strong>
            <small className="kpi-sub">After auto-refunds</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="broadcast" size={20} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Auto-Refunded (Month)</span>
            <strong className="kpi-val">{fmtInr(data.month_stats.refunded)}</strong>
            <small className="kpi-sub ok-txt">100% refund on failed msgs</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="refresh" size={19} /></span>
        </div>
        <div className="kpi-card">
          <div>
            <span className="kpi-label">Recharged (Month)</span>
            <strong className="kpi-val">{fmtInr(data.month_stats.recharged)}</strong>
            <small className="kpi-sub">GST ({gstPct}%) billed separately</small>
          </div>
          <span className="kpi-badge-ic"><Icon name="spark" size={19} /></span>
        </div>
      </div>

      {msg && <div className={msg.ok ? 'notice ok' : 'notice bad'}>{msg.text}</div>}

      {/* Recharge + Rate Card 2-Column Grid */}
      <div className="wallet-grid">
        {/* Left: Recharge Wallet with GST Calculator */}
        <form className="panel" style={{ marginTop: 0 }} onSubmit={handleRecharge}>
          <h3>Recharge Message Wallet</h3>
          <p className="muted">Choose a recharge pack below. {gstPct}% GST is billed on your tax invoice and the full pack value is added to your wallet.</p>

          <div className="pack-grid mt">
            {packs.map((v) => {
              const active = baseAmt === v;
              const payTotal = Number((v + (v * gstPct) / 100).toFixed(2));
              return (
                <button key={v} type="button" className={`pack-tile ${active ? 'on' : ''}`} onClick={() => setAmount(v)}>
                  <strong>₹{v.toLocaleString('en-IN')}</strong>
                  <small>Pay {fmtInr(payTotal)}</small>
                </button>
              );
            })}
          </div>

          <div className="gst-box mt">
            <div><span>Wallet Credit (Added to Balance)</span><strong>{fmtInr(baseAmt)}</strong></div>
            <div><span>GST ({gstPct}%)</span><strong>{fmtInr(gstAmt)}</strong></div>
            <div className="gst-total"><span>Total Payable</span><strong>{fmtInr(totalPay)}</strong></div>
          </div>

          <div className="row-between mt" style={{ fontSize: 12.5 }}>
            <span className="muted">
              {data.gstin ? <>Billing GSTIN: <strong>{data.gstin}</strong></> : 'No GSTIN saved on profile yet.'}
            </span>
            {isAdmin && onOpenSettings && (
              <button type="button" className="btn-link" onClick={onOpenSettings}>
                {data.gstin ? 'Edit in Profile' : 'Add GSTIN in Profile'}
              </button>
            )}
          </div>

          {isAdmin ? (
            data.razorpay_enabled ? (
              <div className="row-between mt" style={{ flexWrap: 'wrap', gap: 10 }}>
                <small className="muted">
                  Secured by <strong>Razorpay</strong> (UPI / Cards / NetBanking){data.razorpay_mode === 'test' ? ' · TEST MODE' : ''}
                </small>
                <button className="btn primary" disabled={busy || !baseAmt}>
                  {busy ? 'Opening Razorpay…' : `Pay ${fmtInr(totalPay)} via Razorpay`}
                </button>
              </div>
            ) : (
              <div className="notice ok mt">
                <strong>Manual UPI / Bank Recharge:</strong> Pay <strong>{fmtInr(totalPay)}</strong> (incl. {gstPct}% GST) to <strong>{data.platform.company_name}</strong> and share the UTR reference with your provider — <strong>{fmtInr(baseAmt)}</strong> will be credited instantly to your wallet.
              </div>
            )
          ) : (
            <p className="muted mt">Only workspace admins can recharge the wallet.</p>
          )}
        </form>

        {/* Right: Active Per-Message Rate Card */}
        <div className="panel" style={{ marginTop: 0 }}>
          <h3>Your Message Rate Card</h3>
          <p className="muted">Per-message charges deducted from your wallet based on template category &amp; media format.</p>
          <div className="rate-list mt">
            <div className="rate-row">
              <div><strong>Marketing — Only Text</strong><small className="muted block">Text-only promotional templates</small></div>
              <span className="rate-val">{fmtInr(r.MARKETING_TEXT ?? r.MARKETING)}<small>/msg</small></span>
            </div>
            <div className="rate-row">
              <div><strong>Marketing — With Image</strong><small className="muted block">Promotional templates with image header</small></div>
              <span className="rate-val">{fmtInr(r.MARKETING_IMAGE ?? r.MARKETING)}<small>/msg</small></span>
            </div>
            <div className="rate-row">
              <div><strong>Marketing — With Video</strong><small className="muted block">Promotional templates with video header</small></div>
              <span className="rate-val">{fmtInr(r.MARKETING_VIDEO ?? r.MARKETING)}<small>/msg</small></span>
            </div>
            <div className="rate-row">
              <div><strong>Marketing — With PDF / Doc</strong><small className="muted block">Promotional templates with document header</small></div>
              <span className="rate-val">{fmtInr(r.MARKETING_DOCUMENT ?? r.MARKETING)}<small>/msg</small></span>
            </div>
            <div className="rate-row">
              <div><strong>Utility Templates</strong><small className="muted block">Order updates, alerts, reminders</small></div>
              <span className="rate-val">{fmtInr(r.UTILITY)}<small>/msg</small></span>
            </div>
            <div className="rate-row">
              <div><strong>Authentication (OTP)</strong><small className="muted block">One-time verification codes</small></div>
              <span className="rate-val">{fmtInr(r.AUTHENTICATION)}<small>/msg</small></span>
            </div>
            <div className="rate-row">
              <div><strong>Service Replies (24h Window)</strong><small className="muted block">Free-form inbox replies to clients</small></div>
              <span className="rate-val ok-txt">{Number(r.SERVICE || 0) === 0 ? 'FREE' : `${fmtInr(r.SERVICE)}/msg`}</span>
            </div>
          </div>
          <div className="notice ok mt" style={{ marginBottom: 0 }}>
            <strong>Zero-Loss Guarantee:</strong> If Meta fails to deliver any message (e.g. error <code>131049</code> or invalid number), the exact deducted amount is automatically refunded back to your wallet.
          </div>
        </div>
      </div>

      {/* Wallet Passbook / Transaction Ledger */}
      <div className="table-wrap mt">
        <div className="card-head">
          <div>
            <h3>Wallet Passbook</h3>
            <small className="muted">Every credit, per-message debit, and failed delivery auto-refund</small>
          </div>
          <select value={txFilter} onChange={(e) => setTxFilter(e.target.value)} aria-label="Filter transactions">
            <option value="">All Transactions</option>
            <option value="credit">Recharges (Credit)</option>
            <option value="debit">Message Deductions (Debit)</option>
            <option value="refund">Failed Auto-Refunds</option>
            <option value="adjust">Manual Adjustments</option>
          </select>
        </div>
        <table>
          <thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Details</th><th>Amount</th><th>Balance After</th></tr></thead>
          <tbody>
            {data.transactions.map((t) => {
              const isPlus = t.type === 'credit' || t.type === 'refund' || t.type === 'adjust';
              return (
                <tr key={t.id}>
                  <td className="muted">{fmtDate(t.created_at)}</td>
                  <td>
                    <span className={`pill ${t.type === 'credit' || t.type === 'refund' ? 'ok' : t.type === 'debit' ? 'warn' : 'ok'}`}>
                      {t.type === 'credit' ? 'Recharge' : t.type === 'refund' ? 'Auto-Refund' : t.type === 'debit' ? 'Debit' : 'Adjustment'}
                    </span>
                  </td>
                  <td>{t.category ? <span className="tagchip">{t.category}</span> : '—'}</td>
                  <td>{t.note || '—'}</td>
                  <td><strong className={isPlus ? 'ok-txt' : 'bad-text'}>{isPlus ? '+' : '-'}{fmtInr(t.amount)}</strong></td>
                  <td><strong>{fmtInr(t.balance_after)}</strong></td>
                </tr>
              );
            })}
            {!data.transactions.length && <tr><td colSpan="6" className="empty">No wallet transactions yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {/* GST Invoices Table */}
      {data.invoices.length > 0 && (
        <div className="table-wrap mt">
          <div className="card-head">
            <div>
              <h3>GST Recharge Invoices</h3>
              <small className="muted">Download or print GST tax invoices for your accounting</small>
            </div>
          </div>
          <table>
            <thead><tr><th>Invoice #</th><th>Date</th><th>Wallet Credit</th><th>GST</th><th>Total Paid</th><th>Method</th><th className="acts">Tax Invoice</th></tr></thead>
            <tbody>
              {data.invoices.map((inv) => {
                const isOb = inv.purpose === 'onboarding';
                const setupAmt = isOb ? Math.max(0, Number(inv.total_amount || 0) - Number(inv.base_amount || 0)) : 0;
                return (
                <tr key={inv.id}>
                  <td>
                    <strong>#INV-{String(inv.id).padStart(4, '0')}</strong>
                    {isOb && <small className="muted block">Onboarding Recharge</small>}
                  </td>
                  <td className="muted">{fmtDate(inv.paid_at || inv.created_at)}</td>
                  <td>
                    <strong className="ok-txt">{fmtInr(inv.base_amount)}</strong>
                    {isOb && <small className="muted block">Credited to wallet</small>}
                  </td>
                  <td className="muted">
                    {isOb ? `Setup: ${fmtInr(setupAmt)}` : `${fmtInr(inv.gst_amount)} (${inv.gst_percent}%)`}
                  </td>
                  <td><strong>{fmtInr(inv.total_amount)}</strong></td>
                  <td><span className={`pill ${inv.method === 'razorpay' ? 'ok' : 'warn'}`}>{inv.method === 'razorpay' ? 'Razorpay' : 'Manual'}</span></td>
                  <td className="acts">
                    <button className="btn small" onClick={() => printGstInvoice(inv, { name: me.tenant?.name, gstin: data.gstin }, data.platform)}>
                      <Icon name="file" size={13} /> Print Invoice
                    </button>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
