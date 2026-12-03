// TAO Gateway: wallet creation and proxy add for Bittensor.
//
// Security model
// - Keys are generated in this browser (polkadot.js, sr25519, 12-word BIP39
//   phrase: the same derivation btcli and Substrate wallets use).
// - Only the password-encrypted key file (scrypt + xsalsa20-poly1305, the
//   polkadot.js JSON format) is stored, in this browser's localStorage.
// - The recovery phrase is shown once, masked, with a Copy button. It is
//   never stored and never sent anywhere.
// - The page talks only to the Bittensor RPC nodes and the price API listed
//   in config.js (enforced by the Content-Security-Policy in index.html).
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // ---------- Refuse to run inside another site's frame ----------
  if (window.top !== window.self) {
    $('framed-warning').hidden = false;
    return;
  }

  const CFG = window.TAO_GATEWAY_CONFIG;
  const libsOk = window.polkadotApi && window.polkadotKeyring && window.polkadotUtilCrypto && window.polkadotUtil && CFG;
  if (!libsOk) {
    $('net-text').textContent = 'Page failed to load, please refresh';
    $('net-pill').dataset.state = 'down';
    return;
  }

  const { ApiPromise, WsProvider } = window.polkadotApi;
  const { Keyring } = window.polkadotKeyring;
  const { cryptoWaitReady, mnemonicGenerate, checkAddress, decodeAddress, blake2AsU8a } = window.polkadotUtilCrypto;
  const { u8aEq } = window.polkadotUtil;

  const STORE_KEY = 'taoGateway.wallets.v1';
  const RAO = 1000000000n;
  const BLOCK_MS = 12000;
  const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,31}$/;

  // ---------- Formatting ----------
  const toBig = (v) => BigInt(v.toString());
  const maxBig = (a, b) => (a > b ? a : b);

  function fmtTao(rao, maxDp = 4) {
    const neg = rao < 0n;
    const abs = neg ? -rao : rao;
    const whole = abs / RAO;
    const frac = (abs % RAO).toString().padStart(9, '0').slice(0, maxDp).replace(/0+$/, '');
    return (neg ? '-' : '') + whole.toLocaleString('en-US') + (frac ? '.' + frac : '');
  }
  // Round up, for amounts the user must send or pay.
  function fmtTaoUp(rao, dp = 4) {
    const unit = 10n ** BigInt(9 - dp);
    return fmtTao(((rao + unit - 1n) / unit) * unit, dp);
  }
  const taoNumber = (rao) => Number(rao / 1000n) / 1e6;
  const fmtCompact = (n) => new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
  const fmtUsd = (n, compact) => new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD',
    notation: compact ? 'compact' : 'standard',
    maximumFractionDigits: 2, minimumFractionDigits: compact ? 0 : 2
  }).format(n);
  const shortAddr = (a) => (a.length > 16 ? a.slice(0, 6) + '…' + a.slice(-6) : a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextPaint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  // ---------- Addresses ----------
  function parseAddress(raw) {
    const s = String(raw || '').trim();
    if (!s) return { error: 'empty' };
    const [ok] = checkAddress(s, CFG.ss58Format);
    if (ok) return { address: s };
    try {
      decodeAddress(s);
      return { error: 'This is an address from another network. Bittensor addresses start with 5.' };
    } catch (_) {
      return { error: 'This is not a valid Bittensor address. Check it and try again.' };
    }
  }
  function sameAccount(a, b) {
    try { return u8aEq(decodeAddress(a), decodeAddress(b)); } catch (_) { return false; }
  }
  function avatarGradient(address) {
    const h = blake2AsU8a(address, 64);
    const hue = (i) => Math.round((h[i] * 360) / 256);
    return `linear-gradient(135deg, hsl(${hue(0)} 85% 62%), hsl(${hue(1)} 80% 48%) 55%, hsl(${hue(2)} 85% 32%))`;
  }

  // ---------- Wallet storage (encrypted key files only) ----------
  function loadWallets() {
    try {
      const v = JSON.parse(localStorage.getItem(STORE_KEY) || '[]');
      return Array.isArray(v) ? v.filter((w) => w && w.name && w.address && w.json) : [];
    } catch (_) {
      return [];
    }
  }
  function saveWallets(list) {
    localStorage.setItem(STORE_KEY, JSON.stringify(list));
  }
  function storageWorks() {
    try {
      const k = STORE_KEY + '.probe';
      localStorage.setItem(k, '1');
      localStorage.removeItem(k);
      return true;
    } catch (_) {
      return false;
    }
  }
  const findWallet = (address) => loadWallets().find((w) => sameAccount(w.address, address));
  const newKeyring = () => new Keyring({ type: 'sr25519', ss58Format: CFG.ss58Format });

  async function createWallet(name, password) {
    await cryptoWaitReady();
    const mnemonic = mnemonicGenerate(12);
    const pair = newKeyring().addFromMnemonic(mnemonic, { name }, 'sr25519');
    const json = pair.toJson(password);

    // The stored file must open with this password and give the same address.
    const check = newKeyring().addFromJson(json);
    check.unlock(password);
    if (check.address !== pair.address) throw new Error('Wallet self-check failed');
    check.lock();

    const list = loadWallets();
    if (list.some((w) => w.name.toLowerCase() === name.toLowerCase())) {
      throw new Error(`You already have a wallet named “${name}” in this browser.`);
    }
    list.push({ name, address: pair.address, json, createdAt: new Date().toISOString() });
    saveWallets(list);
    return { mnemonic, address: pair.address };
  }

  // ---------- Small UI helpers ----------
  const toastEl = $('toast');
  const hasPopover = typeof toastEl.showPopover === 'function';
  if (!hasPopover) toastEl.hidden = true;
  let toastTimer = 0;
  function toast(message, isError = false) {
    toastEl.textContent = message;
    toastEl.classList.toggle('is-error', isError);
    if (hasPopover) {
      if (toastEl.matches(':popover-open')) toastEl.hidePopover();
      toastEl.showPopover();
    } else {
      toastEl.hidden = false;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (hasPopover) { if (toastEl.matches(':popover-open')) toastEl.hidePopover(); } else toastEl.hidden = true;
    }, 2800);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      // Fallback for pages served over plain http.
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.className = 'clip-helper';
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      (document.querySelector('dialog[open]') || document.body).appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
      ta.remove();
      return ok;
    }
  }
  function flashCopied(btn) {
    const old = btn.dataset.label || btn.textContent;
    btn.dataset.label = old;
    btn.textContent = 'Copied ✓';
    btn.classList.add('is-done');
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = old; btn.classList.remove('is-done'); }, 1800);
  }
  async function copyWithFeedback(btn, text, message) {
    if (await copyText(text)) {
      flashCopied(btn);
      if (message) toast(message);
    } else {
      toast('Copy failed. Your browser blocked the clipboard.', true);
    }
  }

  function setFieldError(inputId, message) {
    const input = $(inputId);
    const err = $(inputId + '-error');
    if (err) err.textContent = message || '';
    input.classList.toggle('is-invalid', !!message);
    if (message) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }
  function setLoading(btn, loading, label) {
    const lbl = btn.querySelector('.btn__label');
    if (loading) {
      if (lbl && !btn.dataset.idle) btn.dataset.idle = lbl.textContent;
      if (lbl && label) lbl.textContent = label;
      btn.classList.add('is-loading');
      btn.disabled = true;
    } else {
      if (lbl && btn.dataset.idle) lbl.textContent = btn.dataset.idle;
      delete btn.dataset.idle;
      btn.classList.remove('is-loading');
      btn.disabled = false;
    }
  }
  function openDialog(id) {
    const d = $(id);
    if (!d.open) d.showModal();
  }
  function resetEyes(scope) {
    scope.querySelectorAll('[data-eye]').forEach((btn) => {
      $(btn.dataset.eye).type = 'password';
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', 'Show password');
    });
  }

  document.querySelectorAll('[data-eye]').forEach((btn) => {
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      const input = $(btn.dataset.eye);
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', String(show));
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
      input.focus();
    });
  });
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => btn.closest('dialog').close());
  });

  // ---------- Chain connection ----------
  let api = null;
  let apiReadyOnce = false;
  let headBlock = 0;
  let headAt = 0;
  const stats = { price: null, change: null, staked: null, subnets: null };
  const balances = new Map();

  function setNet(state, text) {
    $('net-pill').dataset.state = state;
    $('net-text').textContent = text;
  }

  function connectChain() {
    const provider = new WsProvider(CFG.endpoints, 2500);
    api = new ApiPromise({ provider, noInitWarn: true, throwOnConnect: false });
    // A failed first connection rejects this promise; the provider keeps retrying.
    api.isReadyOrError.catch(() => {});
    api.on('disconnected', () => setNet('down', 'Reconnecting to Bittensor…'));
    api.on('connected', () => { if (apiReadyOnce) setNet('connecting', 'Back online, syncing…'); });
    api.on('error', (e) => console.warn('chain error', e && e.message ? e.message : e));
    api.on('ready', onApiReady);
  }

  async function waitForChain(ms = 20000) {
    const until = Date.now() + ms;
    while (!(api && apiReadyOnce && api.isConnected)) {
      if (Date.now() > until) { const e = new Error('NETWORK'); e.code = 'network'; throw e; }
      await sleep(250);
    }
    return api;
  }

  async function onApiReady() {
    if (apiReadyOnce) return;
    apiReadyOnce = true;
    api.rpc.chain.subscribeNewHeads(onNewHead).catch((e) => console.warn('heads', e));
    refreshNetworkStats();
    setInterval(refreshNetworkStats, 60000);
  }

  function onNewHead(header) {
    const n = header.number.toNumber();
    if (n <= headBlock) return;
    headBlock = n;
    headAt = performance.now();
    const label = '#' + n.toLocaleString('en-US');
    setNet('live', `Live · block ${label}`);
    $('st-block').textContent = label;
    $('chip-block').textContent = label;
    const chip = document.querySelector('.float-chip--c');
    chip.classList.add('is-tick');
    setTimeout(() => chip.classList.remove('is-tick'), 900);
    if (window.TG_BG) window.TG_BG.burst();
    refreshBalances();
  }

  function blockBarLoop() {
    const bar = $('st-block-bar');
    if (headAt) {
      const p = Math.min(1, (performance.now() - headAt) / BLOCK_MS);
      bar.style.transform = `scaleX(${p.toFixed(4)})`;
    }
    requestAnimationFrame(blockBarLoop);
  }

  async function refreshNetworkStats() {
    if (!api || !api.isConnected) return;
    try {
      const sm = api.query.subtensorModule;
      const [stake, nets] = await Promise.all([sm.totalStake(), sm.networksAdded.entries()]);
      stats.staked = toBig(stake);
      stats.subnets = nets.filter(([k, v]) => v.isTrue && k.args[0].toNumber() !== 0).length;
      renderStats();
    } catch (e) {
      console.warn('stats', e);
    }
  }

  async function refreshPrice() {
    if (!CFG.priceUrl) { $('price-source').hidden = true; return; }
    try {
      const r = await fetch(CFG.priceUrl, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) return;
      const j = await r.json();
      const usd = Number(j && j.bittensor && j.bittensor.usd);
      const ch = Number(j && j.bittensor && j.bittensor.usd_24h_change);
      if (Number.isFinite(usd) && usd > 0) {
        stats.price = usd;
        stats.change = Number.isFinite(ch) ? ch : null;
        renderStats();
        updateBalancesUI();
      }
    } catch (_) { /* price is optional */ }
  }

  // Count-up on first appearance, then plain updates.
  function setNumber(el, value, format) {
    const from = Number(el.dataset.v || 0);
    el.dataset.v = String(value);
    if (from || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = format(value);
      return;
    }
    const t0 = performance.now();
    const dur = 1200;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      el.textContent = format(value * eased);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function renderStats() {
    if (stats.price != null) {
      setNumber($('st-price'), stats.price, (v) => fmtUsd(v));
      $('chip-price').textContent = fmtUsd(stats.price);
      const ch = $('st-change');
      if (stats.change != null) {
        const up = stats.change >= 0;
        ch.textContent = `${up ? '▲' : '▼'} ${Math.abs(stats.change).toFixed(2)}% in 24 h`;
        ch.classList.toggle('is-up', up);
        ch.classList.toggle('is-down', !up);
      }
    }
    if (stats.staked != null) {
      const tao = taoNumber(stats.staked);
      setNumber($('st-staked'), tao, (v) => fmtCompact(v) + ' τ');
      $('chip-staked').textContent = fmtCompact(tao) + ' τ';
      if (stats.price != null) $('st-staked-usd').textContent = `worth about ${fmtUsd(tao * stats.price, true)}`;
    }
    if (stats.subnets != null) {
      setNumber($('st-subnets'), stats.subnets, (v) => String(Math.round(v)));
    }
  }

  // ---------- My wallets ----------
  function renderWallets() {
    const list = loadWallets();
    const ul = $('wallet-list');
    ul.textContent = '';
    $('wallets-empty').hidden = list.length > 0;
    $('wallets-total').hidden = list.length === 0;

    const dl = $('my-wallet-options');
    dl.textContent = '';
    for (const w of list) {
      const opt = document.createElement('option');
      opt.value = w.address;
      opt.label = w.name;
      dl.appendChild(opt);

      const li = document.createElement('li');
      li.className = 'wallet';
      li.dataset.address = w.address;

      const av = document.createElement('span');
      av.className = 'wallet__avatar';
      av.style.background = avatarGradient(w.address);

      const main = document.createElement('div');
      main.className = 'wallet__main';
      const nm = document.createElement('span');
      nm.className = 'wallet__name';
      nm.textContent = w.name;
      const ad = document.createElement('span');
      ad.className = 'wallet__addr';
      ad.textContent = w.address;
      ad.title = w.address;
      main.append(nm, ad);

      const bal = document.createElement('div');
      bal.className = 'wallet__bal';
      const tao = document.createElement('span');
      tao.className = 'wallet__tao';
      tao.textContent = '— TAO';
      const usd = document.createElement('span');
      usd.className = 'wallet__usd';
      usd.textContent = ' ';
      bal.append(tao, usd);

      const actions = document.createElement('div');
      actions.className = 'wallet__actions';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'btn btn--small';
      copyBtn.textContent = 'Copy address';
      copyBtn.addEventListener('click', () => copyWithFeedback(copyBtn, w.address, 'Address copied'));
      const proxyBtn = document.createElement('button');
      proxyBtn.type = 'button';
      proxyBtn.className = 'btn btn--small btn--gold-soft';
      proxyBtn.textContent = 'Add proxy';
      proxyBtn.addEventListener('click', () => {
        $('real-address').value = w.address;
        updateRealHint();
        $('proxy').scrollIntoView({ behavior: 'smooth', block: 'center' });
        setTimeout(() => $('proxy-address').focus({ preventScroll: true }), 450);
      });
      actions.append(copyBtn, proxyBtn);

      li.append(av, main, bal, actions);
      ul.appendChild(li);
    }
    updateBalancesUI();
    refreshBalances();
  }

  let balancesBusy = false;
  async function refreshBalances() {
    const list = loadWallets();
    if (!list.length || !api || !apiReadyOnce || !api.isConnected || balancesBusy) return;
    balancesBusy = true;
    try {
      const accounts = await api.query.system.account.multi(list.map((w) => w.address));
      accounts.forEach((a, i) => {
        balances.set(list[i].address, { free: toBig(a.data.free), reserved: toBig(a.data.reserved) });
      });
      updateBalancesUI();
    } catch (e) {
      console.warn('balances', e);
    } finally {
      balancesBusy = false;
    }
  }

  function updateBalancesUI() {
    let total = 0n;
    let known = false;
    document.querySelectorAll('.wallet').forEach((li) => {
      const b = balances.get(li.dataset.address);
      if (!b) return;
      known = true;
      const own = b.free + b.reserved;
      total += own;
      li.querySelector('.wallet__tao').textContent = `${fmtTao(own)} TAO`;
      const parts = [];
      if (stats.price != null) parts.push(fmtUsd(taoNumber(own) * stats.price));
      if (b.reserved > 0n) parts.push(`${fmtTao(b.reserved)} locked as deposit`);
      li.querySelector('.wallet__usd').textContent = parts.join(' · ') || ' ';
    });
    if (known) {
      $('wallets-total-tao').textContent = `${fmtTao(total)} TAO`;
      $('wallets-total-usd').textContent = stats.price != null ? `≈ ${fmtUsd(taoNumber(total) * stats.price)}` : '';
    }
    updateRealHint();
  }

  // ---------- Create wallet ----------
  let pendingName = null;
  let shownSecret = null;

  function validateName(raw) {
    const name = String(raw || '').trim();
    if (!name) return 'Give your wallet a name.';
    if (!NAME_RE.test(name)) return 'Use letters, numbers, spaces, dots, dashes or underscores (up to 32).';
    if (loadWallets().some((w) => w.name.toLowerCase() === name.toLowerCase())) {
      return `You already have a wallet named “${name}” in this browser.`;
    }
    return '';
  }

  $('wallet-name').addEventListener('input', () => setFieldError('wallet-name', ''));
  $('create-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const err = validateName($('wallet-name').value);
    setFieldError('wallet-name', err);
    if (err) { $('wallet-name').focus(); return; }
    if (!storageWorks()) {
      setFieldError('wallet-name', 'This browser blocks site storage (private mode?), so the wallet cannot be saved here.');
      return;
    }
    pendingName = $('wallet-name').value.trim();
    $('pw-wallet-name').textContent = `“${pendingName}”`;
    $('pw-1').value = '';
    $('pw-2').value = '';
    $('pw-error').textContent = '';
    $('pw-1').classList.remove('is-invalid');
    $('pw-2').classList.remove('is-invalid');
    updateStrength();
    resetEyes($('dlg-password'));
    openDialog('dlg-password');
    $('pw-1').focus();
  });

  function scorePassword(p) {
    if (!p) return 0;
    if (p.length < 8) return 1;
    let s = 2;
    if (p.length >= 12) s++;
    const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
    if (classes >= 3) s++;
    return Math.min(4, s);
  }
  function updateStrength() {
    const p = $('pw-1').value;
    const s = scorePassword(p);
    document.querySelector('#dlg-password .meter').dataset.score = String(s);
    const labels = [' ', 'Too short: use at least 8 characters', 'Okay. Longer is safer', 'Good password', 'Strong password'];
    $('pw-strength').textContent = labels[s];
  }
  $('pw-1').addEventListener('input', () => { updateStrength(); $('pw-error').textContent = ''; $('pw-1').classList.remove('is-invalid'); });
  $('pw-2').addEventListener('input', () => { $('pw-error').textContent = ''; $('pw-2').classList.remove('is-invalid'); });

  $('password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const p1 = $('pw-1').value;
    const p2 = $('pw-2').value;
    if (p1.length < 8) {
      $('pw-error').textContent = 'Use at least 8 characters.';
      $('pw-1').classList.add('is-invalid');
      $('pw-1').focus();
      return;
    }
    if (p1 !== p2) {
      $('pw-error').textContent = 'The two passwords do not match.';
      $('pw-2').classList.add('is-invalid');
      $('pw-2').focus();
      return;
    }
    const btn = $('pw-submit');
    setLoading(btn, true, 'Creating…');
    await nextPaint();
    try {
      const { mnemonic, address } = await createWallet(pendingName, p1);
      $('pw-1').value = '';
      $('pw-2').value = '';
      $('dlg-password').close();
      showCreated(pendingName, address, mnemonic);
      $('wallet-name').value = '';
      renderWallets();
    } catch (err) {
      $('pw-error').textContent = err && err.message ? err.message : 'Could not create the wallet.';
    } finally {
      setLoading(btn, false);
    }
  });
  $('dlg-password').addEventListener('close', () => {
    $('pw-1').value = '';
    $('pw-2').value = '';
  });

  function showCreated(name, address, mnemonic) {
    shownSecret = mnemonic;
    $('created-name').textContent = `“${name}”`;
    $('created-address').textContent = address;
    $('created-mnemonic').value = mnemonic;
    $('saved-check').checked = false;
    $('created-done').disabled = true;
    $('created-done').dataset.address = address;
    openDialog('dlg-created');
    $('copy-mnemonic').focus();
  }
  $('copy-address').addEventListener('click', (e) => copyWithFeedback(e.currentTarget, $('created-address').textContent));
  $('copy-mnemonic').addEventListener('click', (e) => {
    if (shownSecret) copyWithFeedback(e.currentTarget, shownSecret);
  });
  // The phrase field shows dots only; block every other way of reading it.
  ['copy', 'cut', 'contextmenu', 'dragstart', 'selectstart'].forEach((ev) => {
    $('created-mnemonic').addEventListener(ev, (e) => e.preventDefault());
  });
  $('saved-check').addEventListener('change', () => {
    $('created-done').disabled = !$('saved-check').checked;
  });
  $('dlg-created').addEventListener('cancel', (e) => {
    if (!$('saved-check').checked) e.preventDefault();
  });
  $('created-done').addEventListener('click', () => $('dlg-created').close());
  $('dlg-created').addEventListener('close', () => {
    $('created-mnemonic').value = '';
    shownSecret = null;
    const address = $('created-done').dataset.address;
    if (address && !$('real-address').value.trim()) {
      $('real-address').value = address;
      updateRealHint();
    }
    toast('Wallet saved in this browser');
    $('wallets').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // ---------- Add proxy ----------
  let proxyCtx = null;
  let proxyBusy = false;

  function updateRealHint() {
    const hint = $('real-address-hint');
    const p = parseAddress($('real-address').value);
    hint.className = 'field__hint';
    if (p.error) { hint.textContent = ''; return; }
    const w = findWallet(p.address);
    if (!w) {
      hint.classList.add('is-warn');
      hint.textContent = 'This wallet was not created in this browser, so it cannot approve a proxy here.';
      return;
    }
    const b = balances.get(w.address);
    hint.classList.add('is-ok');
    hint.textContent = `✓ ${w.name}` + (b ? ` · ${fmtTao(b.free)} TAO available` : '');
  }
  $('real-address').addEventListener('input', () => { setFieldError('real-address', ''); $('proxy-form-note').textContent = ''; updateRealHint(); });
  $('proxy-address').addEventListener('input', () => { setFieldError('proxy-address', ''); $('proxy-form-note').textContent = ''; });

  function setFormNote(message, info = false) {
    const n = $('proxy-form-note');
    n.textContent = message || '';
    n.classList.toggle('is-info', info);
  }

  // Reads everything needed before asking for the password.
  async function preflight(wallet, delegate) {
    await waitForChain();
    const tx = api.tx.proxy.addProxy(delegate, CFG.proxyType, CFG.proxyDelay);
    const [proxies, account, info] = await Promise.all([
      api.query.proxy.proxies(wallet.address),
      api.query.system.account(wallet.address),
      tx.paymentInfo(wallet.address)
    ]);
    const defs = proxies[0];
    const already = defs.some((d) => sameAccount(d.delegate.toString(), delegate) && d.proxyType.toString() === CFG.proxyType);
    const count = defs.length;
    const max = api.consts.proxy.maxProxies.toNumber();
    const base = toBig(api.consts.proxy.proxyDepositBase);
    const factor = toBig(api.consts.proxy.proxyDepositFactor);
    // The chain keeps base + factor x (number of proxies) locked.
    const deposit = count === 0 ? base + factor : factor;
    const fee = toBig(info.partialFee);
    const ed = toBig(api.consts.balances.existentialDeposit);
    const free = toBig(account.data.free);
    const need = deposit + fee + ed;
    return {
      wallet, delegate, already, count, max, deposit, fee, free,
      need, short: maxBig(0n, need - free)
    };
  }

  function showProxyView(view) {
    $('dlg-proxy').querySelectorAll('[data-view]').forEach((el) => { el.hidden = el.dataset.view !== view; });
  }
  function setProgress(step, state) {
    const li = $('progress-list').querySelector(`[data-step="${step}"]`);
    if (li) li.dataset.state = state;
  }

  function showConfirm(ctx) {
    $('rv-name').textContent = ctx.wallet.name;
    $('rv-real').textContent = ctx.wallet.address;
    $('rv-proxy').textContent = ctx.delegate;
    $('rv-deposit').textContent = `${fmtTaoUp(ctx.deposit, 4)} TAO`;
    $('rv-fee').textContent = `≈ ${fmtTaoUp(ctx.fee, 6)} TAO`;
    $('rv-balance').textContent = `${fmtTao(ctx.free)} TAO available`;
    $('proxy-password').value = '';
    $('proxy-password-error').textContent = '';
    $('proxy-password').classList.remove('is-invalid');
    resetEyes($('dlg-proxy'));
    showProxyView('confirm');
    openDialog('dlg-proxy');
    $('proxy-password').focus();
  }

  function showFund(ctx) {
    $('fund-text').textContent =
      `Adding a proxy locks a refundable deposit of ${fmtTaoUp(ctx.deposit, 4)} TAO and costs a network fee of about ` +
      `${fmtTaoUp(ctx.fee, 6)} TAO. This wallet has ${fmtTao(ctx.free)} TAO. ` +
      `Send at least ${fmtTaoUp(ctx.short, 4)} TAO more to it, then check again.`;
    $('fund-address').textContent = ctx.wallet.address;
    showProxyView('fund');
    openDialog('dlg-proxy');
  }

  async function startProxyFlow(wallet, delegate, triggerBtn) {
    setFormNote('');
    if (triggerBtn) setLoading(triggerBtn, true, 'Checking…');
    try {
      const ctx = await preflight(wallet, delegate);
      proxyCtx = ctx;
      if (ctx.already) {
        if ($('dlg-proxy').open) $('dlg-proxy').close();
        setFormNote(`This proxy already has Any permission on ${wallet.name}. Nothing to do.`, true);
        return;
      }
      if (ctx.count >= ctx.max) {
        if ($('dlg-proxy').open) $('dlg-proxy').close();
        setFormNote(`${wallet.name} already has the most proxies allowed (${ctx.max}).`);
        return;
      }
      if (ctx.short > 0n) { showFund(ctx); return; }
      showConfirm(ctx);
    } catch (err) {
      if ($('dlg-proxy').open) {
        $('error-text').textContent = friendlyError(err);
        showProxyView('error');
      } else {
        setFormNote(friendlyError(err));
      }
    } finally {
      if (triggerBtn) setLoading(triggerBtn, false);
    }
  }

  $('proxy-form').addEventListener('submit', (e) => {
    e.preventDefault();
    setFieldError('real-address', '');
    setFieldError('proxy-address', '');
    const real = parseAddress($('real-address').value);
    const del = parseAddress($('proxy-address').value);
    let bad = false;
    if (real.error) { setFieldError('real-address', real.error === 'empty' ? 'Enter your wallet address.' : real.error); bad = true; }
    if (del.error) { setFieldError('proxy-address', del.error === 'empty' ? 'Enter the proxy wallet address.' : del.error); bad = true; }
    if (bad) return;
    if (sameAccount(real.address, del.address)) {
      setFieldError('proxy-address', 'A wallet cannot be its own proxy. Enter a different address.');
      return;
    }
    const wallet = findWallet(real.address);
    if (!wallet) {
      setFieldError('real-address', 'This wallet was not created in this browser. Only wallets created here can approve a proxy.');
      return;
    }
    startProxyFlow(wallet, del.address, $('proxy-submit'));
  });

  $('fund-recheck').addEventListener('click', async (e) => {
    if (!proxyCtx) return;
    const btn = e.currentTarget;
    const before = proxyCtx.free;
    await startProxyFlow(proxyCtx.wallet, proxyCtx.delegate, btn);
    if (proxyCtx && proxyCtx.short > 0n && proxyCtx.free === before) toast('No new TAO yet. Transfers can take a minute.');
  });
  $('copy-fund-address').addEventListener('click', (e) => copyWithFeedback(e.currentTarget, $('fund-address').textContent));
  $('error-retry').addEventListener('click', (e) => {
    if (proxyCtx) startProxyFlow(proxyCtx.wallet, proxyCtx.delegate, e.currentTarget);
  });
  $('proxy-password').addEventListener('input', () => {
    $('proxy-password-error').textContent = '';
    $('proxy-password').classList.remove('is-invalid');
  });

  $('proxy-confirm-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ctx = proxyCtx;
    if (!ctx || proxyBusy) return;
    const password = $('proxy-password').value;
    if (!password) {
      $('proxy-password-error').textContent = 'Enter the password of this wallet.';
      $('proxy-password').classList.add('is-invalid');
      return;
    }
    const btn = $('proxy-approve');
    setLoading(btn, true, 'Unlocking…');
    await nextPaint();
    let pair;
    try {
      pair = newKeyring().addFromJson(ctx.wallet.json);
      pair.unlock(password);
    } catch (_) {
      setLoading(btn, false);
      $('proxy-password-error').textContent = 'Wrong password. Try again.';
      $('proxy-password').classList.add('is-invalid');
      $('proxy-password').select();
      return;
    }
    $('proxy-password').value = '';
    setLoading(btn, false);

    proxyBusy = true;
    ['unlock', 'send', 'block'].forEach((s) => setProgress(s, ''));
    setProgress('unlock', 'done');
    setProgress('send', 'active');
    $('progress-note').textContent = 'Keep this page open. This usually takes about 12 seconds.';
    showProxyView('progress');
    try {
      const blockNumber = await sendAddProxy(pair, ctx);
      $('done-text').textContent =
        `${shortAddr(ctx.delegate)} can now act for ${ctx.wallet.name} with Any permission. ` +
        `Confirmed in block #${blockNumber.toLocaleString('en-US')}. ` +
        `The ${fmtTaoUp(ctx.deposit, 4)} TAO deposit stays locked while the proxy exists and is returned when it is removed.`;
      showProxyView('done');
      $('proxy-address').value = '';
      refreshBalances();
    } catch (err) {
      $('error-text').textContent = friendlyError(err);
      showProxyView('error');
    } finally {
      proxyBusy = false;
      try { pair.lock(); } catch (_) { /* already locked */ }
    }
  });

  $('dlg-proxy').addEventListener('cancel', (e) => { if (proxyBusy) e.preventDefault(); });
  $('dlg-proxy').addEventListener('close', () => {
    $('proxy-password').value = '';
    resetEyes($('dlg-proxy'));
  });

  function chainError(dispatchError) {
    let code = 'dispatch';
    if (dispatchError.isModule) {
      try {
        const meta = api.registry.findMetaError(dispatchError.asModule);
        code = `${meta.section}.${meta.name}`;
      } catch (_) { /* unknown module error */ }
    } else if (dispatchError.isToken) {
      code = `token.${dispatchError.asToken.type}`;
    } else {
      code = dispatchError.type || 'dispatch';
    }
    const e = new Error(code);
    e.code = code;
    return e;
  }

  function sendAddProxy(pair, ctx) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let unsub = null;
      const slow = setTimeout(() => {
        $('progress-note').textContent = 'The network is slower than usual. Still waiting, keep this page open…';
      }, 40000);
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(slow);
        if (unsub) unsub();
        fn(value);
      };
      const tx = api.tx.proxy.addProxy(ctx.delegate, CFG.proxyType, CFG.proxyDelay);
      tx.signAndSend(pair, (result) => {
        const { status, events, dispatchError } = result;
        if (status.isReady || status.isBroadcast) {
          setProgress('send', 'done');
          setProgress('block', 'active');
        }
        if (status.isInBlock || status.isFinalized) {
          setProgress('send', 'done');
          if (dispatchError) { finish(reject, chainError(dispatchError)); return; }
          const added = events.some(({ event }) => api.events.proxy.ProxyAdded.is(event));
          const ok = events.some(({ event }) => api.events.system.ExtrinsicSuccess.is(event));
          if (!(ok && added)) { finish(reject, Object.assign(new Error('UNKNOWN_RESULT'), { code: 'unknown' })); return; }
          setProgress('block', 'done');
          const hash = status.isInBlock ? status.asInBlock : status.asFinalized;
          const known = result.blockNumber ? result.blockNumber.toNumber() : 0;
          if (known) { finish(resolve, known); return; }
          api.rpc.chain.getHeader(hash)
            .then((h) => finish(resolve, h.number.toNumber()))
            .catch(() => finish(resolve, headBlock));
          return;
        }
        if (status.isDropped || status.isInvalid || status.isUsurped) {
          finish(reject, Object.assign(new Error('DROPPED'), { code: 'dropped' }));
        }
      }).then((u) => {
        unsub = u;
        if (settled) u();
      }).catch((err) => finish(reject, err));
    });
  }

  const NOT_ENOUGH = 'The wallet does not have enough free TAO for the deposit and the network fee. Add a little more TAO and try again.';
  const FRIENDLY = {
    'proxy.Duplicate': 'This proxy is already added to this wallet.',
    'proxy.TooMany': 'This wallet already has the most proxies allowed.',
    'proxy.NoSelfProxy': 'A wallet cannot be its own proxy.',
    'balances.InsufficientBalance': NOT_ENOUGH,
    'balances.Expendability': NOT_ENOUGH,
    'token.FundsUnavailable': NOT_ENOUGH,
    'token.BelowMinimum': NOT_ENOUGH,
    'token.NotExpendable': NOT_ENOUGH,
    network: 'Could not reach the Bittensor network. Check your internet connection and try again.',
    dropped: 'The network dropped the request, so nothing changed. Please try again.',
    unknown: 'The network did not confirm the proxy. Check your wallet before trying again.'
  };
  function friendlyError(err) {
    if (err && err.code && FRIENDLY[err.code]) return FRIENDLY[err.code];
    const msg = String((err && err.message) || err || '');
    if (/Inability to pay some fees|balance too low/i.test(msg)) return NOT_ENOUGH;
    if (/Priority is too low|1014|AlreadyImported|already in the pool/i.test(msg)) {
      return 'A request from this wallet is already waiting in the network. Wait a few seconds and try again.';
    }
    if (/outdated|stale/i.test(msg)) return 'The request expired before it was included. Please try again.';
    if (/disconnected|WebSocket|timeout|NETWORK/i.test(msg)) return FRIENDLY.network;
    return `Something went wrong (${msg || 'unknown error'}). Nothing was changed.`;
  }

  // ---------- Start ----------
  window.addEventListener('storage', (e) => { if (e.key === STORE_KEY) renderWallets(); });
  cryptoWaitReady().catch((e) => console.warn('crypto', e));
  renderWallets();
  connectChain();
  refreshPrice();
  setInterval(refreshPrice, 60000);
  requestAnimationFrame(blockBarLoop);
})();
