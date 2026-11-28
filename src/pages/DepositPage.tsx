import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useApp } from '../context/AppContext.tsx';
import { useAdmin } from '../context/AdminContext.tsx';
import { useAuth } from '../context/AuthContext.tsx';
import { useLanguage } from '../context/LanguageContext.tsx';
import { TelebirrLogo, CBELogo, MpesaLogo } from '../components/wallet/PaymentLogos.tsx';
import { LanguageDropdown } from '../components/common/LanguageDropdown.tsx';
import { apiClient } from '../services/apiClient.ts';
import { socketService } from '../services/socketService.ts';
import {
  CBE_BIRR_RECEIVER,
  TELEBIRR_RECEIVERS,
  PaymentReceiver
} from '../config/paymentReceivers.ts';

interface LiveDepositAccount extends PaymentReceiver {
  maxPerDeposit?: number;
  isPrimary?: boolean;
}

export const DepositPage: React.FC = () => {
  const { switchPage, showToast } = useApp();
  const { addDepositRequest } = useAdmin();
  const { user, updateProfile } = useAuth();
  const { t, lang } = useLanguage();

  const [selectedMethod, setSelectedMethod] = useState<'Telebirr' | 'CBE' | 'M-Pesa'>('Telebirr');
  const [liveAccounts, setLiveAccounts] = useState<LiveDepositAccount[]>(() => [
    ...TELEBIRR_RECEIVERS,
    CBE_BIRR_RECEIVER
  ]);
  const [accountsLoadedFromServer, setAccountsLoadedFromServer] = useState<boolean>(false);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState<boolean>(true);
  const [receiverIndexByProvider, setReceiverIndexByProvider] = useState<Record<string, number>>({
    Telebirr: 0,
    CBE: 0,
    'M-Pesa': 0
  });

  const loadDepositAccounts = useCallback(async () => {
    try {
      const res = await apiClient.wallet.getDepositAccounts();
      if (res && res.success && Array.isArray(res.accounts)) {
        setLiveAccounts(
          res.accounts.map(a => ({
            id: a.id,
            provider: a.provider as any,
            serviceName: a.serviceName || (a.provider === 'CBE' ? 'CBE Birr' : a.provider),
            accountNumber: a.accountNumber,
            formattedNumber: a.formattedNumber || a.accountNumber,
            accountName: a.accountName,
            badge: a.badge,
            isPrimary: a.isPrimary,
            maxPerDeposit: a.maxPerDeposit
          }))
        );
        setAccountsLoadedFromServer(true);
      }
    } catch (err) {
      console.warn('Deposit accounts API unreachable, keeping offline fallback:', err);
    } finally {
      setIsLoadingAccounts(false);
    }
  }, []);

  useEffect(() => {
    loadDepositAccounts();
    const socket = socketService.connect();
    const onUpdated = () => loadDepositAccounts();
    const onVisChange = () => {
      if (document.visibilityState === 'visible') {
        loadDepositAccounts();
      }
    };
    socket.on('official_accounts_updated', onUpdated);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      socket.off('official_accounts_updated', onUpdated);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [loadDepositAccounts]);

  const [amount, setAmount] = useState<number>(100);
  const [playerPhone, setPlayerPhone] = useState<string>(() => {
    const attached = user?.attachedAccounts || [];
    const def = attached.find(a => a.type === 'Telebirr' && a.isDefault) || attached.find(a => a.type === 'Telebirr');
    return def?.accountNumber || user?.nationalPhone || user?.phone || '';
  });
  const [transactionRef, setTransactionRef] = useState<string>('');
  const [receiptImage, setReceiptImage] = useState<string | null>(null);
  const [isSubmitted, setIsSubmitted] = useState<boolean>(false);
  const [submittedRef, setSubmittedRef] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

  // Auto-fill from user's attached accounts or profile when method changes
  useEffect(() => {
    const attached = user?.attachedAccounts || [];
    const matching = attached.find(a => a.type === selectedMethod && a.isDefault) ||
                     attached.find(a => a.type === selectedMethod);
    if (matching) {
      setPlayerPhone(matching.accountNumber);
    } else if ((selectedMethod === 'Telebirr' || selectedMethod === 'M-Pesa') && (user?.nationalPhone || user?.phone)) {
      setPlayerPhone(user.nationalPhone || user.phone);
    }
  }, [selectedMethod, user?.attachedAccounts, user?.nationalPhone, user?.phone]);

  const matchingAttachedAccounts = (user?.attachedAccounts || []).filter(a => a.type === selectedMethod);

  // Providers list: keep Telebirr & CBE cards, plus M-Pesa whenever active M-Pesa rail exists
  const hasMpesaRail = useMemo(
    () => liveAccounts.some(a => a.provider === ('M-Pesa' as any)),
    [liveAccounts]
  );

  const accountsForSelectedMethod = useMemo(
    () => liveAccounts.filter(a => (a.provider as string) === selectedMethod),
    [liveAccounts, selectedMethod]
  );

  // If user selected M-Pesa and Admin pauses all M-Pesa accounts, switch cleanly if another method has active accounts
  useEffect(() => {
    if (accountsLoadedFromServer && selectedMethod === 'M-Pesa' && !hasMpesaRail) {
      setSelectedMethod('Telebirr');
    }
  }, [accountsLoadedFromServer, selectedMethod, hasMpesaRail]);

  const activeIdx = accountsForSelectedMethod.length > 0
    ? (receiverIndexByProvider[selectedMethod] || 0) % accountsForSelectedMethod.length
    : 0;
  const activeReceiver = accountsForSelectedMethod[activeIdx] || null;
  const activeReceiverNumber = activeReceiver?.accountNumber || '';
  const receiverName = activeReceiver?.accountName || '';
  const receiverServiceName = activeReceiver?.serviceName || (selectedMethod === 'CBE' ? 'CBE Birr' : selectedMethod);
  const quickAmounts = [50, 100, 200, 500, 1000, 5000];

  const handleSwapReceiver = () => {
    if (accountsForSelectedMethod.length <= 1) return;
    const nextIdx = (activeIdx + 1) % accountsForSelectedMethod.length;
    setReceiverIndexByProvider(prev => ({ ...prev, [selectedMethod]: nextIdx }));
    const nextAcc = accountsForSelectedMethod[nextIdx];
    if (nextAcc) {
      showToast(lang === 'am' ? `🔄 ወደ ${nextAcc.accountName} ተቀይሯል` : `🔄 Swapped to ${nextAcc.accountName}`);
    }
  };

  const handleCopy = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    showToast(`📋 ${t('common.copied')}: ${label}`);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (event) => {
        const rawResult = event.target?.result as string;
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          const maxDim = 1000;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            const compressed = canvas.toDataURL('image/jpeg', 0.85);
            setReceiptImage(compressed);
            showToast('📸 Screenshot attached!');
          } else {
            setReceiptImage(rawResult);
            showToast('📸 Screenshot attached!');
          }
        };
        img.src = rawResult;
      };
      reader.readAsDataURL(file);
    }
  };

  const handleDepositSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeReceiver) {
      showToast(
        lang === 'am'
          ? '⚠️ ይህ የመክፈያ ዘዴ ለጊዜው ተቋርጧል። እባክዎ ሌላ የመክፈያ ዘዴ ይምረጡ።'
          : `⚠️ ${selectedMethod} deposits are temporarily paused. Please choose another method.`
      );
      return;
    }

    if (amount < 50) {
      showToast(lang === 'am' ? '⚠️ ዝቅተኛ ተቀማጭ 50 ብር ነው።' : '⚠️ Minimum deposit is 50 ETB.');
      return;
    }

    if (!playerPhone || playerPhone.trim().length < 9) {
      showToast(lang === 'am' ? '⚠️ እባክዎ ትክክለኛ ስልክ ቁጥር ያስገቡ።' : '⚠️ Please enter your valid mobile number.');
      return;
    }

    const prefix = selectedMethod === 'Telebirr' ? 'TX-TB-' : selectedMethod === 'M-Pesa' ? 'TX-MP-' : 'TX-CBE-';
    const assignedRef = transactionRef.trim()
      ? transactionRef.trim().toUpperCase()
      : `${prefix}${Math.floor(100000 + Math.random() * 900000)}`;

    setIsSubmitting(true);
    try {
      // Call live Neon DB API with active official receiver ID & number attribution
      const res = await apiClient.wallet.deposit({
        amount,
        paymentMethod: selectedMethod,
        playerPhone,
        transactionRef: assignedRef,
        receiptImage: receiptImage || undefined,
        targetAccountId: activeReceiver.id,
        targetAccountNumber: activeReceiver.accountNumber
      });

      if (!res.success) {
        showToast(`❌ ${(res as any).error || (res as any).message || (lang === 'am' ? 'የተቀማጭ ጥያቄ አልተሳካም' : 'Deposit request failed')}`);
        return;
      }

      addDepositRequest(
        user?.id || 'usr-me',
        user?.fullName || 'Player',
        playerPhone,
        amount,
        selectedMethod,
        activeReceiver.accountNumber || playerPhone,
        receiptImage || undefined,
        assignedRef
      );

      setSubmittedRef(assignedRef);
      setIsSubmitted(true);

      // Auto-save phone to attached payout/deposit accounts if Telebirr or CBE
      if ((selectedMethod === 'Telebirr' || selectedMethod === 'CBE') && playerPhone && playerPhone.trim().length >= 9) {
        const clean = playerPhone.trim();
        const attached = user?.attachedAccounts || [];
        if (!attached.some(a => a.accountNumber === clean)) {
          const newAcc = {
            id: `acc-${Date.now()}`,
            type: selectedMethod as 'Telebirr' | 'CBE',
            name: `${user?.fullName || 'Player'} (${selectedMethod})`,
            accountNumber: clean,
            isDefault: attached.length === 0,
            isVerified: true
          };
          updateProfile({ attachedAccounts: [...attached, newAcc] });
        }
      }

      if (accountsForSelectedMethod.length > 1) {
        setReceiverIndexByProvider(prev => ({
          ...prev,
          [selectedMethod]: (activeIdx + 1) % accountsForSelectedMethod.length
        }));
      }
      showToast(lang === 'am' ? `✅ የ${amount} ብር ተቀማጭ ጥያቄ ተልኳል!` : `✅ Deposit request of ${amount} ETB submitted!`);
    } catch (err: any) {
      console.warn('Backend deposit error:', err);
      showToast(`❌ ${err.message || (lang === 'am' ? 'የተቀማጭ ጥያቄ አልተሳካም' : 'Deposit request failed')}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="page active page-subpage-fresh" id="page-deposit">
      {/* Clean Inline Page Navigation Header */}
      <div className="subpage-inline-nav-row">
        <button
          type="button"
          className="btn-subpage-back-pill"
          onClick={() => switchPage('wallet')}
          title="Back to Wallet"
        >
          <i className="fa-solid fa-arrow-left"></i>
          <span>{lang === 'am' ? 'ወደ ዋሌት' : 'Back to Wallet'}</span>
        </button>

        <h1 className="subpage-main-heading">
          {lang === 'am' ? 'ገንዘብ አስገባ' : 'Deposit Funds'}
        </h1>
      </div>

      <div className="subpage-scroll-content">
        <div className="fresh-cashier-card-shell">
          {isSubmitted ? (
            /* Success Confirmation View */
            <div className="payment-success-content">
              <div className="success-icon-circle green">
                <i className="fa-solid fa-check"></i>
              </div>

              <h3 className="success-main-title">
                {lang === 'am' ? 'የተቀማጭ ጥያቄ ደርሶናል!' : 'Deposit Request Received!'}
              </h3>
              <p className="success-subtext">
                {lang === 'am' ? (
                  <>የ<strong>{amount.toFixed(2)} ብር</strong> በ<strong>{selectedMethod}</strong> ተቀማጭ ጥያቄዎ በካሳችን እየተረጋገጠ ነው።</>
                ) : (
                  <>Your deposit of <strong>{amount.toFixed(2)} ETB</strong> via <strong>{selectedMethod}</strong> is being verified by our automated cashier desk.</>
                )}
              </p>

              <div className="success-ref-box">
                <span className="ref-box-lbl">{lang === 'am' ? 'የግብይት መለያ ቁጥር' : 'TRANSACTION ID'}</span>
                <strong className="ref-box-val">{submittedRef}</strong>
                <button
                  type="button"
                  className="btn-copy-ref-success"
                  onClick={() => handleCopy(submittedRef, 'Transaction ID')}
                >
                  <i className="fa-regular fa-copy"></i> {t('common.copy')}
                </button>
              </div>

              <div className="success-eta-tag">
                <i className="fa-solid fa-bolt gold"></i>
                <span>{lang === 'am' ? 'አማካይ የማረጋገጫ ጊዜ፡ ' : 'Average verification time: '}<strong>~30 {lang === 'am' ? 'ሰከንዶች' : 'seconds'}</strong></span>
              </div>

              <div className="success-actions-row">
                <button
                  type="button"
                  className="btn-payment-action-gold"
                  onClick={() => switchPage('wallet')}
                >
                  <span>{lang === 'am' ? 'በተቀማጭ ታሪክ እይ' : 'View in Deposit History'}</span>
                  <i className="fa-solid fa-arrow-right"></i>
                </button>

                <button
                  type="button"
                  className="btn-payment-action-outline"
                  onClick={() => switchPage('games')}
                >
                  <span>{lang === 'am' ? 'ወደ ጨዋታ ተመለስ' : 'Return to Games'}</span>
                </button>
              </div>
            </div>
          ) : (
            /* Deposit Form */
            <form className="payment-modal-form" onSubmit={handleDepositSubmit}>
              {/* 1. Payment Method Selection */}
              <div className="form-section-block">
                <label className="form-section-label">
                  <span className="step-num">1</span> {lang === 'am' ? 'የመክፈያ መንገድ ይምረጡ' : 'Choose Payment Method'}
                </label>

                <div className="payment-method-selector-grid">
                  <button
                    type="button"
                    className={`btn-payment-method-card ${selectedMethod === 'Telebirr' ? 'active' : ''}`}
                    onClick={() => setSelectedMethod('Telebirr')}
                  >
                    <div className="method-logo-wrap">
                      <TelebirrLogo size={26} />
                    </div>
                    <div className="method-text-col">
                      <strong className="method-name">Telebirr</strong>
                      <span className="method-badge-fast">{lang === 'am' ? '⚡ ፈጣን' : '⚡ Instant'}</span>
                    </div>
                    <div className="method-radio-circ">
                      {selectedMethod === 'Telebirr' && <div className="radio-dot"></div>}
                    </div>
                  </button>

                  <button
                    type="button"
                    className={`btn-payment-method-card ${selectedMethod === 'CBE' ? 'active' : ''}`}
                    onClick={() => setSelectedMethod('CBE')}
                  >
                    <div className="method-logo-wrap">
                      <CBELogo size={26} />
                    </div>
                    <div className="method-text-col">
                      <strong className="method-name">CBE Bank</strong>
                      <span className="method-badge-fast">CBE Birr / Bank</span>
                    </div>
                    <div className="method-radio-circ">
                      {selectedMethod === 'CBE' && <div className="radio-dot"></div>}
                    </div>
                  </button>

                  {hasMpesaRail && (
                    <button
                      type="button"
                      className={`btn-payment-method-card ${selectedMethod === 'M-Pesa' ? 'active' : ''}`}
                      onClick={() => setSelectedMethod('M-Pesa')}
                    >
                      <div className="method-logo-wrap">
                        <MpesaLogo size={26} />
                      </div>
                      <div className="method-text-col">
                        <strong className="method-name">M-Pesa</strong>
                        <span className="method-badge-fast">{lang === 'am' ? '⚡ ፈጣን' : '⚡ Instant'}</span>
                      </div>
                      <div className="method-radio-circ">
                        {selectedMethod === 'M-Pesa' && <div className="radio-dot"></div>}
                      </div>
                    </button>
                  )}
                </div>
              </div>

              {/* 2. Amount Selection */}
              <div className="form-section-block">
                <div className="section-label-row">
                  <label className="form-section-label">
                    <span className="step-num">2</span> {lang === 'am' ? 'የተቀማጭ መጠን' : 'Deposit Amount'}
                  </label>
                  <span className="min-limit-sub">{lang === 'am' ? 'ዝቅተኛ፡ 50 ብር' : 'Min: 50 ETB'}</span>
                </div>

                {/* Preset Chips */}
                <div className="amount-preset-chips-grid">
                  {quickAmounts.map(chip => (
                    <button
                      key={chip}
                      type="button"
                      className={`btn-amount-chip ${amount === chip ? 'active' : ''}`}
                      onClick={() => setAmount(chip)}
                    >
                      {chip} ETB
                    </button>
                  ))}
                </div>

                {/* Numeric Input */}
                <div className="amount-numeric-input-wrap">
                  <span className="currency-tag">ETB</span>
                  <input
                    type="number"
                    min="50"
                    max="100000"
                    value={amount || ''}
                    onChange={e => setAmount(Number(e.target.value))}
                    placeholder={lang === 'am' ? 'መጠን ያስገቡ' : 'Enter amount'}
                    required
                  />
                </div>
              </div>

              {/* 3. Official Receiver Account Details */}
              <div className="form-section-block">
                <label className="form-section-label">
                  <span className="step-num">3</span> {lang === 'am' ? 'ክፍያውን ወደዚህ ይላኩ' : 'Send Payment To'}
                </label>

                {!activeReceiver ? (
                  <div className="deposit-receiver-callout" style={{ borderColor: 'rgba(245, 158, 11, 0.45)', background: 'rgba(245, 158, 11, 0.08)' }}>
                    <div className="receiver-top-row">
                      <span className="receiver-provider-tag" style={{ color: '#fbbf24' }}>
                        {isLoadingAccounts
                          ? (lang === 'am' ? '⏳ አካውንቶችን በመጫን ላይ...' : '⏳ Loading official accounts...')
                          : (lang === 'am' ? `⚠️ ${selectedMethod} ለጊዜው ቆሟል` : `⚠️ ${selectedMethod} Temporarily Paused`)}
                      </span>
                    </div>
                    <p className="receiver-note-sub" style={{ marginTop: '8px' }}>
                      {isLoadingAccounts
                        ? (lang === 'am' ? 'እባክዎ ትንሽ ይጠብቁ...' : 'Fetching active deposit accounts...')
                        : (lang === 'am'
                            ? `በአሁኑ ጊዜ ንቁ የ${selectedMethod} መቀበያ አካውንት የለም። እባክዎ ሌላ የመክፈያ መንገድ ይምረጡ ወይም ከጥቂት ጊዜ በኋላ ይሞክሩ።`
                            : `No active ${selectedMethod} deposit account is available right now. Please choose another payment method or try again shortly.`)}
                    </p>
                  </div>
                ) : (
                  <div className="deposit-receiver-callout">
                    <div className="receiver-top-row">
                      <span className="receiver-provider-tag">
                        {receiverServiceName}{' '}
                        {activeReceiver.badge ? `• ${activeReceiver.badge}` : ''}{' '}
                        {accountsForSelectedMethod.length > 1 ? `(${activeIdx + 1}/${accountsForSelectedMethod.length})` : ''}{' '}
                        {lang === 'am' ? 'ይፋዊ አካውንት' : 'Official Account'}
                      </span>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        {accountsForSelectedMethod.length > 1 && (
                          <button
                            type="button"
                            className="btn-swap-receiver"
                            style={{
                              background: 'rgba(56, 189, 248, 0.15)',
                              border: '1px solid rgba(56, 189, 248, 0.4)',
                              color: '#38bdf8',
                              borderRadius: '6px',
                              padding: '4px 8px',
                              fontSize: '0.75rem',
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontWeight: 700
                            }}
                            onClick={handleSwapReceiver}
                            title={`Swap between active ${selectedMethod} accounts`}
                          >
                            <i className="fa-solid fa-rotate"></i> {lang === 'am' ? 'ቀይር' : 'Swap'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn-copy-receiver"
                          onClick={() => handleCopy(activeReceiverNumber, receiverServiceName)}
                        >
                          <i className="fa-regular fa-copy"></i> {t('common.copy')}
                        </button>
                      </div>
                    </div>

                    <div className="receiver-number-display">
                      <span className="receiver-num-bold">{activeReceiver.formattedNumber}</span>
                    </div>

                    <div className="receiver-name-row">
                      <span className="receiver-name-lbl">{lang === 'am' ? 'የአካውንት ስም፡' : 'Account Name:'}</span>
                      <strong className="receiver-name-val">{receiverName}</strong>
                    </div>

                    <p className="receiver-note-sub">
                      {lang === 'am'
                        ? `ትክክለኛውን መጠን ከ${receiverServiceName} መተግበሪያዎ ይላኩ፣ ከዚያም የግብይት ቁጥሩን ከታች ያስገቡ።`
                        : `Transfer exact amount from your ${receiverServiceName} app, then enter the SMS reference below.`}
                    </p>
                  </div>
                )}
              </div>

              {/* 4. Verification & Submission */}
              <div className="form-section-block">
                <label className="form-section-label">
                  <span className="step-num">4</span> {lang === 'am' ? 'የማረጋገጫ ዝርዝሮች' : 'Verification Details'}
                </label>

                <div className="input-field-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <label className="field-tiny-label">
                      {selectedMethod === 'Telebirr'
                        ? (lang === 'am' ? 'የእርስዎ የቴሌብር ቁጥር' : 'Your Telebirr Phone Number')
                        : selectedMethod === 'M-Pesa'
                        ? (lang === 'am' ? 'የእርስዎ የኤም-ፔሳ ቁጥር' : 'Your M-Pesa Phone Number')
                        : (lang === 'am' ? 'የእርስዎ የሲቢኢ ቁጥር/ስልክ' : 'Your CBE Account / Phone')}
                    </label>
                    {matchingAttachedAccounts.length > 0 && (
                      <span style={{ fontSize: '0.7rem', color: '#10b981', fontWeight: 600 }}>
                        <i className="fa-solid fa-circle-check" style={{ marginRight: '3px' }}></i>
                        {lang === 'am' ? 'የተያያዘ አካውንት' : 'Linked Account'}
                      </span>
                    )}
                  </div>

                  {matchingAttachedAccounts.length > 0 && (
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                      {matchingAttachedAccounts.map(acc => (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => setPlayerPhone(acc.accountNumber)}
                          style={{
                            padding: '4px 8px',
                            borderRadius: '12px',
                            fontSize: '0.72rem',
                            fontWeight: playerPhone === acc.accountNumber ? 700 : 500,
                            background: playerPhone === acc.accountNumber ? 'rgba(5, 150, 105, 0.12)' : '#f8fafc',
                            border: playerPhone === acc.accountNumber ? '1px solid #10b981' : '1px solid #e2e8f0',
                            color: playerPhone === acc.accountNumber ? '#047857' : '#64748b',
                            cursor: 'pointer'
                          }}
                        >
                          {acc.isDefault ? '⭐ ' : ''}{acc.accountNumber}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="field-input-box">
                    <i className="fa-solid fa-phone field-icon"></i>
                    <input
                      type="tel"
                      value={playerPhone}
                      onChange={e => setPlayerPhone(e.target.value)}
                      placeholder={lang === 'am' ? 'ስልክ ቁጥር ያስገቡ (ምሳሌ፡ 09...)' : 'Enter phone number (e.g. 09...)'}
                      required
                    />
                  </div>
                </div>

                <div className="input-field-group" style={{ marginTop: '8px' }}>
                  <label className="field-tiny-label">
                    {lang === 'am' ? 'የኤስኤምኤስ ግብይት መለያ ቁጥር' : 'SMS Transaction ID / Reference (Optional)'}
                  </label>
                  <div className="field-input-box">
                    <i className="fa-solid fa-receipt field-icon"></i>
                    <input
                      type="text"
                      value={transactionRef}
                      onChange={e => setTransactionRef(e.target.value)}
                      placeholder="e.g. TX-TB-123456 or FT24..."
                    />
                  </div>
                </div>

                {/* Optional Screenshot Attachment */}
                <div className="proof-upload-pill" style={{ marginTop: '8px' }}>
                  <input
                    type="file"
                    id="dedicated-deposit-receipt"
                    accept="image/*"
                    onChange={handleImageUpload}
                    style={{ display: 'none' }}
                  />
                  <label htmlFor="dedicated-deposit-receipt" className="btn-upload-label">
                    <i className="fa-solid fa-camera"></i>
                    <span>
                      {receiptImage
                        ? (lang === 'am' ? 'ምስሉን ቀይር' : 'Change Screenshot')
                        : (lang === 'am' ? 'የደረሰኝ ምስል አያይዝ (አስገዳጅ አይደለም)' : 'Attach Receipt Screenshot (Optional)')}
                    </span>
                  </label>

                  {receiptImage && (
                    <div className="attached-preview-thumb">
                      <img src={receiptImage} alt="Receipt Preview" />
                      <button
                        type="button"
                        className="btn-remove-thumb"
                        onClick={() => setReceiptImage(null)}
                      >
                        <i className="fa-solid fa-xmark"></i>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Submit Button */}
              <button type="submit" className="btn-submit-payment-gold" disabled={isSubmitting || !activeReceiver}>
                <i className={`fa-solid ${isSubmitting ? 'fa-spinner fa-spin' : 'fa-bolt'}`}></i>
                <span>
                  {isSubmitting
                    ? (lang === 'am' ? 'እየተላከ ነው...' : 'Submitting...')
                    : (lang === 'am' ? `አሁን ${amount > 0 ? `${amount} ብር` : ''} አስገባ` : `Deposit ${amount > 0 ? `${amount} ETB` : ''} Now`)}
                </span>
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
