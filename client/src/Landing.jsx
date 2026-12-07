import React, { useEffect, useState } from 'react';
import { Icon } from './ui.jsx';

const FEATURES = [
  {
    icon: 'broadcast',
    title: 'Smart Bulk Broadcasts',
    desc: 'Upload Excel or CSV sheets, map dynamic variables side-by-side, schedule safe batches with anti-overload delays, and track real-time Sent, Delivered & Read analytics.',
  },
  {
    icon: 'send',
    title: 'Instant Single Message Send',
    desc: 'Send approved promotional, utility, or OTP templates directly to any mobile number with Image, Video, or PDF headers and live WhatsApp bubble preview.',
  },
  {
    icon: 'template',
    title: 'Visual Meta Template Builder',
    desc: 'Design Text, Image, Video, PDF, Interactive Button (URL, Call, Quick Reply) & OTP templates right inside your panel with automatic Meta approval status sync.',
  },
  {
    icon: 'chat',
    title: 'Multi-Agent Shared Team Inbox',
    desc: 'Manage all customer replies in real time with team agent assignment, saved quick replies, contact tags, file sharing, and desktop/sound notifications.',
  },
  {
    icon: 'numbers',
    title: 'Multiple WhatsApp Numbers',
    desc: 'Connect and switch between multiple Official Meta Cloud API numbers under one dedicated workspace with live webhook monitoring.',
  },
  {
    icon: 'shield',
    title: 'Prepaid Wallet & Zero-Loss Protection',
    desc: 'Enjoy complete transparency with a live passbook, instant online top-up, downloadable GST tax invoices, and automatic refund on failed deliveries.',
  },
];

const STEPS = [
  {
    no: '01',
    title: 'Submit Your Request',
    desc: 'Fill out the quick onboarding form below with your business details and messaging goals.',
  },
  {
    no: '02',
    title: 'Guided Meta API Approval',
    desc: 'Our onboarding team verifies your KYC documents, approves your Official WhatsApp Business API, and connects your number.',
  },
  {
    no: '03',
    title: 'Go Live & Scale',
    desc: 'Log in to your dedicated workspace, create approved templates, launch broadcasts, and manage customer chats effortlessly.',
  },
];

const INDUSTRIES = [
  'E-Commerce & D2C Brands',
  'Education & Coaching Institutes',
  'Real Estate & Property Advisors',
  'Healthcare & Clinics',
  'Travel & Hospitality',
  'Finance, CA & Agencies',
  'Retail & Local Showrooms',
  'Logistics & Service Centers',
];

export default function Landing({ onGoLogin, onGoOnboarding }) {
  const [brandName, setBrandName] = useState('FSR WhatsApp Sender');

  useEffect(() => {
    fetch('/api/public/brand')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.company_name) setBrandName(d.company_name); })
      .catch(() => {});
  }, []);

  function scrollTo(id) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="lp-wrap">
      {/* Sticky Top Navbar */}
      <header className="lp-nav">
        <div className="lp-container lp-nav-inner">
          <a href="#top" className="lp-brand" onClick={(e) => { e.preventDefault(); scrollTo('top'); }}>
            <span className="lp-brand-orb">{brandName.slice(0, 2).toUpperCase()}</span>
            <span>
              <strong>{brandName}</strong>
              <small>Official WhatsApp API Platform</small>
            </span>
          </a>

          <nav className="lp-nav-links" aria-label="Landing navigation">
            <button type="button" onClick={() => scrollTo('features')}>Features</button>
            <button type="button" onClick={() => scrollTo('how-it-works')}>How It Works</button>
            <button type="button" onClick={() => scrollTo('industries')}>Industries</button>
            <button type="button" onClick={onGoOnboarding}>Request Onboarding</button>
          </nav>

          <div className="lp-nav-actions">
            <button type="button" className="btn small" onClick={onGoLogin}>Login</button>
            <button type="button" className="btn small primary" onClick={onGoOnboarding}>
              Request Onboarding
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section id="top" className="lp-hero">
        <div className="lp-container lp-hero-grid">
          <div className="lp-hero-copy">
            <span className="lp-eyebrow">
              <Icon name="spark" size={14} /> OFFICIAL META WHATSAPP CLOUD API
            </span>
            <h1>
              Grow Your Business on WhatsApp with <span>Official API</span> Automation
            </h1>
            <p className="lp-sub">
              Send high-converting broadcasts with images, videos &amp; PDFs, build Meta-approved templates in minutes, and manage every customer conversation from a shared multi-agent inbox — all in one dedicated workspace.
            </p>

            <div className="lp-hero-ctas">
              <button type="button" className="btn primary lp-cta-lg" onClick={onGoOnboarding}>
                Request Onboarding / Demo <Icon name="chevronRight" size={16} />
              </button>
              <button type="button" className="btn lp-cta-lg" onClick={onGoLogin}>
                Existing Client Login
              </button>
            </div>

            <div className="lp-trust-row">
              <span><Icon name="check" size={14} /> Official Meta Cloud API</span>
              <span><Icon name="check" size={14} /> Guided KYC &amp; Setup</span>
              <span><Icon name="check" size={14} /> Zero-Loss Failed Delivery Refund</span>
              <span><Icon name="check" size={14} /> Dedicated Isolated Workspace</span>
            </div>
          </div>

          {/* Visual Platform Preview Card (No Pricing Shown) */}
          <div className="lp-hero-visual" aria-hidden="true">
            <div className="lp-mock-card">
              <div className="lp-mock-head">
                <div className="row-gap">
                  <span className="lp-dot red" /><span className="lp-dot amber" /><span className="lp-dot green" />
                  <strong>Live Campaign &amp; Inbox Console</strong>
                </div>
                <span className="pill ok">Meta API Connected</span>
              </div>

              <div className="lp-mock-stats">
                <div className="lp-mstat">
                  <small>Broadcast Delivery</small>
                  <strong>98.4%</strong>
                  <span className="ok-txt">Real-time webhook sync</span>
                </div>
                <div className="lp-mstat">
                  <small>Template Approval</small>
                  <strong>1–5 min</strong>
                  <span className="ok-txt">Text · Image · Video · PDF</span>
                </div>
                <div className="lp-mstat">
                  <small>Team Agents</small>
                  <strong>Live Inbox</strong>
                  <span className="ok-txt">Shared multi-agent chat</span>
                </div>
              </div>

              <div className="lp-mock-chat">
                <div className="lp-mock-bubble">
                  <div className="lp-mock-media">PROMOTIONAL BANNER · IMAGE / VIDEO / PDF</div>
                  <p>
                    Hello <strong>Rahul</strong>, your exclusive festive collection is live! Tap below to browse catalog or chat with our support team.
                  </p>
                  <div className="lp-mock-btns">
                    <span>Visit Website</span>
                    <span>Call Support</span>
                  </div>
                </div>
              </div>

              <div className="lp-mock-foot">
                <span><Icon name="shield" size={14} /> End-to-End Official Meta Cloud Infrastructure</span>
                <span className="pill ok">Active</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features Showcase */}
      <section id="features" className="lp-section">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-tag">PLATFORM CAPABILITIES</span>
            <h2>Everything Your Team Needs in One WhatsApp Workspace</h2>
            <p>Built specifically for Indian &amp; global businesses to run official WhatsApp marketing, utility notifications, OTPs, and customer support effortlessly.</p>
          </div>

          <div className="lp-feat-grid">
            {FEATURES.map((f) => (
              <div className="lp-feat-card" key={f.title}>
                <span className="lp-feat-ic"><Icon name={f.icon} size={22} /></span>
                <h3>{f.title}</h3>
                <p>{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="lp-section lp-sec-alt">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-tag">FAST ONBOARDING</span>
            <h2>Go Live on Official WhatsApp API in 3 Simple Steps</h2>
            <p>No technical complexity — our team handles your Meta Business Manager verification and onboarding end-to-end.</p>
          </div>

          <div className="lp-steps-grid">
            {STEPS.map((s) => (
              <div className="lp-step-card" key={s.no}>
                <span className="lp-step-no">{s.no}</span>
                <h3>{s.title}</h3>
                <p>{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Industries */}
      <section id="industries" className="lp-section">
        <div className="lp-container">
          <div className="lp-sec-head">
            <span className="lp-sec-tag">BUILT FOR EVERY BUSINESS</span>
            <h2>Trusted Workflows Across Industries</h2>
            <p>From order alerts and appointment reminders to rich festive promotions and instant customer support.</p>
          </div>

          <div className="lp-ind-grid">
            {INDUSTRIES.map((name) => (
              <div className="lp-ind-pill" key={name}>
                <Icon name="check" size={15} />
                <span>{name}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Dedicated Onboarding CTA Section */}
      <section id="request-demo" className="lp-section lp-form-section">
        <div className="lp-container lp-form-grid">
          <div className="lp-form-info">
            <span className="lp-eyebrow light">GET STARTED TODAY</span>
            <h2>Request Your Dedicated WhatsApp Business Panel</h2>
            <p>
              Start our quick WhatsApp-verified onboarding wizard — verify your mobile number in seconds, enter your business &amp; personal details, and receive instant confirmation on WhatsApp.
            </p>

            <ul className="lp-check-list">
              <li><Icon name="check" size={16} /> Complete Meta WhatsApp API setup assistance</li>
              <li><Icon name="check" size={16} /> Dedicated workspace with your own company logo &amp; branding</li>
              <li><Icon name="check" size={16} /> Excel/CSV broadcasts, Single Quick Send &amp; Visual Template Builder</li>
              <li><Icon name="check" size={16} /> Multi-agent shared inbox &amp; real-time analytics dashboard</li>
              <li><Icon name="check" size={16} /> Transparent GST invoicing &amp; dedicated support team</li>
            </ul>
          </div>

          <div className="lp-form-card">
            <h3>Start Verified Onboarding</h3>
            <p className="muted" style={{ marginTop: 6 }}>
              Takes less than 2 minutes. No credit card required.
            </p>

            <div className="lp-ob-preview">
              <div className="lp-ob-item">
                <span className="lp-ob-num">1</span>
                <div>
                  <strong>Verify WhatsApp Number</strong>
                  <small className="block muted">Instant 6-digit OTP verification on your WhatsApp</small>
                </div>
              </div>
              <div className="lp-ob-item">
                <span className="lp-ob-num">2</span>
                <div>
                  <strong>Business &amp; KYC Details</strong>
                  <small className="block muted">Company name, industry, GSTIN, PAN &amp; volume</small>
                </div>
              </div>
              <div className="lp-ob-item">
                <span className="lp-ob-num">3</span>
                <div>
                  <strong>Personal Details &amp; Confirmation</strong>
                  <small className="block muted">Receive instant WhatsApp confirmation &amp; demo call</small>
                </div>
              </div>
            </div>

            <button type="button" className="btn primary lp-submit-btn mt" onClick={onGoOnboarding}>
              Request Onboarding / Demo <Icon name="chevronRight" size={16} />
            </button>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div>
            <strong>{brandName}</strong>
            <small className="muted block">Official WhatsApp Business Cloud API Platform · © {new Date().getFullYear()}</small>
          </div>
          <div className="row-gap">
            <button type="button" className="btn-link" onClick={() => scrollTo('features')}>Features</button>
            <button type="button" className="btn-link" onClick={() => scrollTo('how-it-works')}>How It Works</button>
            <button type="button" className="btn-link" onClick={onGoOnboarding}>Request Onboarding</button>
            <button type="button" className="btn small" onClick={onGoLogin}>Client Login</button>
          </div>
        </div>
      </footer>
    </div>
  );
}
