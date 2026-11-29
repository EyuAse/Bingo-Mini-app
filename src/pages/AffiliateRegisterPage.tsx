import React from 'react';
import { useApp } from '../context/AppContext.tsx';
import '../styles/affiliate-register.css';

export const AffiliateRegisterPage: React.FC = () => {
  const { switchPage } = useApp();

  return (
    <div className="aff-reg-root">
      <div className="aff-reg-shell">
        <div className="aff-reg-brand">
          <span className="aff-reg-badge">LOMI BINGO · AFFILIATE PARTNERS</span>
          <h1>Affiliate Partner Onboarding</h1>
          <p>Partner accounts are provisioned directly by Lomi Bingo Administration.</p>
        </div>

        <div className="aff-reg-card">
          <div className="aff-reg-card-head">
            <div>
              <h2>Invite Links Disabled</h2>
              <div style={{ fontSize: '13px', color: '#64748b', marginTop: '3px' }}>
                Direct Admin registration required
              </div>
            </div>
            <span className="aff-reg-pill">Admin Only</span>
          </div>

          <div className="aff-reg-alert error" style={{ marginBottom: '16px' }}>
            Public self-registration links are disabled. Please contact Lomi Bingo Admin to register your affiliate account and receive your login credentials.
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="aff-reg-btn-dark"
              style={{ flex: 1 }}
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.location.hash = '/affiliate-portal';
                }
                switchPage('affiliate-portal');
              }}
            >
              Go to Affiliate Sign In →
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
