document.addEventListener('DOMContentLoaded', () => {
    const targetAnalysisCode = document.getElementById('targetAnalysisCode');
    const analyzeBtn = document.getElementById('analyzeBtn');
    const welcomeScreen = document.getElementById('welcomeScreen');
    const resultsScreen = document.getElementById('resultsScreen');
    const loader = document.getElementById('loader');

    // Settings elements
    const settingsBtn = document.getElementById('settingsBtn');
    const settingsPanel = document.getElementById('settingsPanel');
    const closeSettings = document.getElementById('closeSettings');
    const minOddsInput = document.getElementById('minOdds');
    const minOddsVal = document.getElementById('minOddsVal');
    const minConfidenceInput = document.getElementById('minConfidence');
    const minConfidenceVal = document.getElementById('minConfidenceVal');
    const maxRiskSelect = document.getElementById('maxRiskLevel');
    const marketFilterSelect = document.getElementById('marketFilter');

    // UI Result Elements
    const resShareCode = document.getElementById('resShareCode');
    const resMatchCount = document.getElementById('resMatchCount');
    const riskMeterFill = document.getElementById('riskMeterFill');
    const riskReportContent = document.getElementById('riskReportContent');
    const matchesBody = document.getElementById('matchesBody');
    const aiSuggestion = document.getElementById('aiSuggestion');

    // Global Picks Elements
    const globalPicksContainer = document.getElementById('globalPicksContainer');
    const refreshGlobalBtn = document.getElementById('refreshGlobalPicks');
    const picksStartDate = document.getElementById('picksStartDate');
    const picksEndDate = document.getElementById('picksEndDate');
    const clearDatesBtn = document.getElementById('clearDatesBtn');

    let currentData = null;
    let globalPicks = [];
    let personalPicks = [];
    let generatedSlip = [];
    let currentRecommendations = [];
    let userToken = localStorage.getItem('ag_token');
    let userEmail = localStorage.getItem('ag_email');
    let isAdmin = localStorage.getItem('ag_is_admin') === 'true';

    // UI Auth Elements
    const authBtn = document.getElementById('authBtn');
    const userProfile = document.getElementById('userProfile');
    const userEmailSpan = document.getElementById('currentUserIdentity');
    const logoutBtn = document.getElementById('logoutBtn');
    const authModal = document.getElementById('authModal');
    const navIdentity = document.getElementById('navIdentity');
    const navFirstName = document.getElementById('navFirstName');
    
    // Auth Views
    const loginView = document.getElementById('loginView');
    const registerView = document.getElementById('registerView');
    const verifyView = document.getElementById('verifyView');

    // Auth Actions
    const toRegister = document.getElementById('toRegister');
    const toLogin = document.getElementById('toLogin');
    const doLoginBtn = document.getElementById('doLoginBtn');
    const doRegisterBtn = document.getElementById('doRegisterBtn');
    const doVerifyBtn = document.getElementById('doVerifyBtn');
    const resendCodeBtn = document.getElementById('resendCodeBtn');

    // Auth Inputs
    const loginEmailInput = document.getElementById('loginEmail');
    const loginPassInput = document.getElementById('loginPassword');
    const registerFirstNameInput = document.getElementById('registerFirstName');
    const registerLastNameInput = document.getElementById('registerLastName');
    const registerGenderInput = document.getElementById('registerGender');
    const registerEmailInput = document.getElementById('registerEmail');
    const registerPasswordInput = document.getElementById('registerPassword');
    const verifyCodeInput = document.getElementById('verifyCode');

    // Status Modal Elements
    const statusModal = document.getElementById('statusModal');
    const statusIcon = document.getElementById('statusIcon');
    const statusTitle = document.getElementById('statusTitle');
    const statusMessage = document.getElementById('statusMessage');

    window.showStatusModal = (title, message, type = 'success') => {
        statusTitle.textContent = title;
        statusMessage.textContent = message;
        statusIcon.className = 'status-icon ' + type;
        statusIcon.textContent = type === 'success' ? '✅' : '❌';
        statusModal.classList.remove('hidden');
    };

    window.closeStatusModal = () => {
        statusModal.classList.add('hidden');
    };

    // Success Modal Elements
    const bookingModal = document.getElementById('bookingModal');
    const bookingCodeSpan = document.getElementById('bookingCode');
    const copyCodeBtn = document.getElementById('copyCodeBtn');
    const viewOnSportyBtn = document.getElementById('viewOnSportyBtn');

    // Admin UI
    const adminTab = document.querySelector('.hidden-admin');

    // Session Management
    const updateAuthState = () => {
        if (userToken) {
            authBtn.classList.add('hidden');
            userProfile.classList.remove('hidden');
            const firstName = localStorage.getItem('ag_first_name') || '';
            userEmailSpan.textContent = firstName ? `Hello, ${firstName}` : 'Hello, User';
            document.querySelectorAll('.hidden-logged-out').forEach(el => el.classList.remove('hidden'));
            document.getElementById('picksLayout')?.classList.remove('single');

            if (isAdmin && adminTab) {
                adminTab.classList.remove('hidden');
            } else if (adminTab) {
                adminTab.classList.add('hidden');
            }

            navIdentity.classList.remove('hidden');
            navFirstName.textContent = firstName || 'Member';

            fetchUserHistory();
        } else {
            authBtn.classList.remove('hidden');
            userProfile.classList.add('hidden');
            navIdentity.classList.add('hidden');
            document.querySelectorAll('.hidden-logged-out').forEach(el => el.classList.add('hidden'));
            document.getElementById('picksLayout')?.classList.add('single');
            if (adminTab) adminTab.classList.add('hidden');
        }
    };

    const logout = () => {
        localStorage.removeItem('ag_token');
        localStorage.removeItem('ag_email');
        localStorage.removeItem('ag_is_admin');
        localStorage.removeItem('ag_first_name');
        userToken = null;
        userEmail = null;
        isAdmin = false;
        updateAuthState();
        location.reload();
    };

    // Auth Flows
    authBtn.addEventListener('click', () => {
        authModal.classList.remove('hidden');
        showAuthView('login');
    });

    window.closeAuthModal = () => authModal.classList.add('hidden');
    window.closeBookingModal = () => bookingModal.classList.add('hidden');

    const showAuthView = (view) => {
        loginView.classList.add('hidden');
        registerView.classList.add('hidden');
        verifyView.classList.add('hidden');
        
        // Clear inputs to prevent cross-view persistence/auto-fill issues
        verifyCodeInput.value = '';
        
        if (view === 'login') {
            loginView.classList.remove('hidden');
            loginEmailInput.setAttribute('autocomplete', 'username');
            loginPassInput.setAttribute('autocomplete', 'current-password');
        }
        if (view === 'register') {
            registerView.classList.remove('hidden');
            registerEmailInput.setAttribute('autocomplete', 'username');
            registerPasswordInput.setAttribute('autocomplete', 'new-password');
        }
        if (view === 'verify') verifyView.classList.remove('hidden');
    };

    toRegister.addEventListener('click', (e) => { e.preventDefault(); showAuthView('register'); });
    toLogin.addEventListener('click', (e) => { e.preventDefault(); showAuthView('login'); });

    // --- API WRAPPER ---
    const apiFetch = async (url, options = {}) => {
        const headers = {
            'Content-Type': 'application/json',
            ...options.headers
        };

        if (userToken) {
            headers['Authorization'] = `Bearer ${userToken}`;
        }

        try {
            const response = await fetch(url, { ...options, headers });
            
            if (response.status === 401) {
                // Ignore 401 for login itself if it happens, though usually it's 401 on other routes
                if (!url.includes('/api/auth/login')) {
                    showStatusModal('Session Expired', 'Your session has timed out. Please login again.', 'error');
                    logout();
                    throw new Error('Unauthorized');
                }
            }

            return response;
        } catch (error) {
            console.error(`API Error (${url}):`, error);
            throw error;
        }
    };

    const loginHint = document.getElementById('loginHint');
    const registerHint = document.getElementById('registerHint');
    const showHint = (el, text, ok = false) => {
        if (!el) return;
        if (!text) { el.classList.add('hidden'); return; }
        el.textContent = text;
        el.classList.toggle('ok', ok);
        el.classList.remove('hidden');
    };

    const startSession = (data, welcome = true) => {
        userToken = data.token;
        userEmail = data.email;
        isAdmin = !!data.isAdmin;
        localStorage.setItem('ag_token', userToken);
        localStorage.setItem('ag_email', userEmail || '');
        localStorage.setItem('ag_is_admin', isAdmin);
        if (data.firstName) localStorage.setItem('ag_first_name', data.firstName);
        if (data.settings) applyUserSettings(data.settings);
        closeAuthModal();
        updateAuthState();
        if (welcome) {
            showView('picks');
            showStatusModal('Welcome!', `Logged in as ${data.firstName || data.email}`);
        }
    };

    const withBusy = async (btn, label, fn) => {
        const original = btn.textContent;
        btn.disabled = true;
        btn.textContent = label;
        try { await fn(); } finally { btn.disabled = false; btn.textContent = original; }
    };

    const doLogin = () => withBusy(doLoginBtn, 'Signing in…', async () => {
        const email = loginEmailInput.value.trim();
        const password = loginPassInput.value;
        showHint(loginHint, '');
        if (!email || !password) return showHint(loginHint, 'Enter your email and password.');
        try {
            const res = await apiFetch('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
            const data = await res.json();
            if (res.ok && data.token) {
                startSession(data);
            } else if (data.needsVerification) {
                userEmail = data.email || email;
                showAuthView('verify');
                showStatusModal('Verification Required', 'Please verify your email to continue.', 'error');
            } else {
                showHint(loginHint, data.error || 'Invalid email or password.');
            }
        } catch (e) { showHint(loginHint, 'Could not reach the server. Is it running?'); }
    });
    doLoginBtn.addEventListener('click', doLogin);
    loginPassInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });

    const doRegister = () => withBusy(doRegisterBtn, 'Creating…', async () => {
        const email = registerEmailInput.value.trim();
        const password = registerPasswordInput.value;
        const firstName = registerFirstNameInput.value.trim();
        const lastName = registerLastNameInput.value.trim();
        const gender = registerGenderInput.value;
        showHint(registerHint, '');
        if (!email || !password || !firstName) return showHint(registerHint, 'Email, password and first name are required.');
        if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
            return showHint(registerHint, 'Password needs at least 8 characters including a letter and a number.');
        }
        try {
            const res = await apiFetch('/api/auth/register', { method: 'POST', body: JSON.stringify({ email, password, firstName, lastName, gender }) });
            const data = await res.json();
            if (res.ok && data.token) {
                startSession(data);
                showStatusModal('Account Created!', `Welcome, ${data.firstName}. You are logged in.`);
            } else if (res.ok) {
                userEmail = data.email || email;
                showAuthView('verify');
                showStatusModal('Check Your Email', 'We sent you a 6-digit verification code.');
            } else if (data.code === 'NEEDS_VERIFICATION') {
                userEmail = data.email || email;
                showAuthView('verify');
                showStatusModal('Verification Required', data.error, 'error');
            } else if (data.code === 'ALREADY_VERIFIED') {
                showAuthView('login');
                loginEmailInput.value = email;
                showHint(loginHint, 'That account already exists. Sign in instead.', true);
            } else {
                showHint(registerHint, data.error || 'Registration failed.');
            }
        } catch (e) { showHint(registerHint, 'Could not reach the server.'); }
    });
    doRegisterBtn.addEventListener('click', doRegister);
    registerPasswordInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doRegister(); });

    resendCodeBtn.addEventListener('click', async (e) => {
        e.preventDefault();
        try {
            const res = await apiFetch('/api/auth/resend-code', { method: 'POST', body: JSON.stringify({ email: userEmail }) });
            const data = await res.json();
            showStatusModal(res.ok ? 'Code Sent' : 'Please Wait', data.message || data.error, res.ok ? 'success' : 'error');
        } catch (e) { showStatusModal('Error', 'Failed to resend code', 'error'); }
    });

    const doVerify = () => withBusy(doVerifyBtn, 'Verifying…', async () => {
        const code = verifyCodeInput.value.trim();
        if (code.length !== 6) return showStatusModal('Invalid Code', 'Enter the 6-digit code from your email.', 'error');
        try {
            const res = await apiFetch('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email: userEmail, code }) });
            const data = await res.json();
            if (res.ok && data.token) {
                startSession(data);
                showStatusModal('Verified!', 'Your email is verified and you are logged in.');
            } else {
                showStatusModal('Verification Failed', data.error, 'error');
            }
        } catch (e) { showStatusModal('Error', 'Verification failed', 'error'); }
    });
    doVerifyBtn.addEventListener('click', doVerify);
    verifyCodeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doVerify(); });

    // Validate a stored token on load and refresh profile/settings from the server.
    const restoreSession = async () => {
        if (!userToken) return;
        try {
            const res = await apiFetch('/api/auth/me');
            if (!res.ok) return; // 401 is handled by apiFetch (logout)
            const me = await res.json();
            isAdmin = !!me.isAdmin;
            localStorage.setItem('ag_is_admin', isAdmin);
            if (me.firstName) localStorage.setItem('ag_first_name', me.firstName);
            if (me.settings) applyUserSettings(me.settings);
            updateAuthState();
        } catch (e) { /* offline: keep local state */ }
    };

    logoutBtn.addEventListener('click', logout);

    // Toggle Settings
    settingsBtn.addEventListener('click', () => settingsPanel.classList.toggle('hidden'));
    closeSettings.addEventListener('click', () => settingsPanel.classList.add('hidden'));

    const applyUserSettings = (settings) => {
        if (!settings) return;
        if (settings.minOdds) {
            minOddsInput.value = settings.minOdds;
            minOddsVal.textContent = settings.minOdds;
        }
        if (settings.maxRisk) maxRiskSelect.value = settings.maxRisk;
        if (settings.marketFocus) marketFilterSelect.value = settings.marketFocus;
        if (settings.minConfidence) {
            minConfidenceInput.value = Math.round(settings.minConfidence * 100);
            minConfidenceVal.textContent = Math.round(settings.minConfidence * 100);
        }
        if (currentData) renderResults(currentData);
    };

    const saveUserSettings = async () => {
        if (!userToken) return;
        try {
            await apiFetch('/api/user/settings', {
                method: 'POST',
                body: JSON.stringify({
                    minOdds: parseFloat(minOddsInput.value),
                    maxRisk: maxRiskSelect.value,
                    marketFocus: marketFilterSelect.value,
                    minConfidence: parseFloat(minConfidenceInput.value) / 100
                })
            });
        } catch (e) { console.error('Failed to save settings', e); }
    };

    minOddsInput.addEventListener('change', saveUserSettings);
    minConfidenceInput.addEventListener('change', saveUserSettings);
    maxRiskSelect.addEventListener('change', saveUserSettings);
    marketFilterSelect.addEventListener('change', saveUserSettings);

    minOddsInput.addEventListener('input', (e) => {
        minOddsVal.textContent = e.target.value;
        if (currentData) renderResults(currentData);
    });

    minConfidenceInput.addEventListener('input', (e) => {
        minConfidenceVal.textContent = e.target.value;
        if (currentData) renderResults(currentData);
    });

    maxRiskSelect.addEventListener('change', () => {
        if (currentData) renderResults(currentData);
    });

    marketFilterSelect.addEventListener('change', () => {
        if (currentData) renderResults(currentData);
    });
    // Data Fetching
    const fetchGlobalPicks = async () => {
        try {
            const start = picksStartDate.value;
            const end = picksEndDate.value;
            let url = '/api/top-picks';
            const params = [];
            if (start) params.push(`startDate=${start}`);
            if (end) params.push(`endDate=${end}`);
            if (params.length > 0) url += `?${params.join('&')}`;

            const response = await apiFetch(url);
            if (response.ok) {
                const data = await response.json();
                renderGlobalPicks(data);
            }
        } catch (e) { console.error('Failed to fetch picks', e); }
    };

    const fetchUserHistory = async () => {
        if (!userToken) return;
        try {
            const start = picksStartDate.value;
            const end = picksEndDate.value;
            let url = '/api/user/history';
            const params = [];
            if (start) params.push(`startDate=${start}`);
            if (end) params.push(`endDate=${end}`);
            if (params.length > 0) url += `?${params.join('&')}`;

            const response = await apiFetch(url);
            if (response.ok) {
                const data = await response.json();
                personalPicks = data.topPicks || [];
                renderMyTopPicks(personalPicks);
                renderUserHistory(data.history || []);
            }
        } catch (e) { console.error('Failed to fetch history', e); }
    };

    const renderUserHistory = (history) => {
        const container = document.getElementById('userHistoryContainer');
        if (!history || history.length === 0) {
            container.innerHTML = '<p class="empty-state">No analysis history yet.</p>';
            return;
        }

        container.innerHTML = history.map(h => `
            <div class="history-item" onclick="loadHistoryAnalysis('${h.shareCode}')" style="cursor:pointer">
                <div class="history-main">
                    <span class="history-code">${h.shareCode}</span>
                    <span class="history-date">${new Date(h.createdAt).toLocaleDateString()}</span>
                </div>
                <div class="history-meta">
                    <span>${h.matches ? h.matches.length : h.matchCount} selections${h.recShareCode ? ` · recommended ${h.recommendedCount} → <b style="color:var(--accent-primary)">${h.recShareCode}</b>` : ''}</span>
                    <span class="history-arrow">→</span>
                </div>
            </div>
        `).join('');
    };

    window.loadHistoryAnalysis = async (code) => {
        targetAnalysisCode.value = code;
        runAnalysis();
    };

    const dateChips = () => document.querySelectorAll('#picksView .quick-filters .chip-btn');
    picksStartDate.addEventListener('change', () => {
        dateChips().forEach(btn => btn.classList.remove('active'));
        fetchGlobalPicks();
        fetchUserHistory();
    });
    picksEndDate.addEventListener('change', () => {
        dateChips().forEach(btn => btn.classList.remove('active'));
        fetchGlobalPicks();
        fetchUserHistory();
    });

    window.setDateRange = (range) => {
        const today = new Date();
        const formatDate = (d) => d.toISOString().split('T')[0];
        
        let start = '', end = '';
        
        if (range === 'today') {
            start = formatDate(today);
            end = formatDate(today);
        } else if (range === 'tomorrow') {
            const tomorrow = new Date(today);
            tomorrow.setDate(today.getDate() + 1);
            start = formatDate(tomorrow);
            end = formatDate(tomorrow);
        } else if (range === 'week') {
            const nextWeek = new Date(today);
            nextWeek.setDate(today.getDate() + 7);
            start = formatDate(today);
            end = formatDate(nextWeek);
        }

        picksStartDate.value = start;
        picksEndDate.value = end;
        
        // Update chip active states
        dateChips().forEach(btn => {
            btn.classList.toggle('active', btn.getAttribute('onclick')?.includes(`'${range}'`));
        });

        fetchGlobalPicks();
        fetchUserHistory();
    };

    clearDatesBtn?.addEventListener('click', () => {
        picksStartDate.value = '';
        picksEndDate.value = '';
        dateChips().forEach(btn => btn.classList.remove('active'));
        fetchGlobalPicks();
        fetchUserHistory();
    });


    // ---- Pick filters (risk level + win-chance band). Applied to AI picks and Your Picks. ----
    const PICK_FILTER_KEY = 'pickFilters.v1';
    const pickFilter = { risks: [], minProb: 0, maxProb: 100 };
    try { Object.assign(pickFilter, JSON.parse(localStorage.getItem(PICK_FILTER_KEY) || '{}')); } catch (_) { /* ignore */ }
    if (!Array.isArray(pickFilter.risks)) pickFilter.risks = [];
    const savePickFilter = () => localStorage.setItem(PICK_FILTER_KEY, JSON.stringify(pickFilter));
    // Picks without an AI risk rating get one from the bookmaker probability so the filter never hides them silently.
    const pickRisk = (p) => {
        if (p.riskLevel) { const r = String(p.riskLevel).toLowerCase(); return r.includes('high') ? 'high' : r.includes('low') ? 'low' : 'medium'; }
        return p.probability >= 0.7 ? 'low' : p.probability >= 0.5 ? 'medium' : 'high';
    };
    const pickFilterActive = () => pickFilter.risks.length > 0 || pickFilter.minProb > 0 || pickFilter.maxProb < 100;
    const applyPickFilter = (picks) => picks.filter(p => {
        const pct = (p.probability || 0) * 100;
        if (pickFilter.risks.length && !pickFilter.risks.includes(pickRisk(p))) return false;
        return pct >= pickFilter.minProb - 1e-9 && pct <= pickFilter.maxProb + 1e-9;
    });
    const filterEmptyHtml = (what) => `<p class="empty-state">No ${what} match the current filters. <a href="#" onclick="resetPickFilters(); return false;">Reset filters</a></p>`;
    const syncPickFilterUi = () => {
        document.querySelectorAll('#riskChips .chip-btn').forEach(b => {
            const r = b.dataset.risk;
            b.classList.toggle('active', r === 'all' ? pickFilter.risks.length === 0 : pickFilter.risks.includes(r));
        });
        const presets = [...document.querySelectorAll('#probChips .chip-btn')];
        const presetHit = pickFilter.maxProb >= 100 && presets.some(b => Number(b.dataset.prob) === pickFilter.minProb);
        presets.forEach(b => b.classList.toggle('active', presetHit && Number(b.dataset.prob) === pickFilter.minProb));
        const minEl = document.getElementById('probMin'), maxEl = document.getElementById('probMax');
        if (minEl && document.activeElement !== minEl) minEl.value = pickFilter.minProb > 0 ? pickFilter.minProb : '';
        if (maxEl && document.activeElement !== maxEl) maxEl.value = pickFilter.maxProb < 100 ? pickFilter.maxProb : '';
        document.getElementById('resetPickFilters')?.classList.toggle('hidden', !pickFilterActive());
    };
    const describePickFilter = (shown, total) => {
        const parts = [];
        if (pickFilter.risks.length) parts.push(pickFilter.risks.map(r => r[0].toUpperCase() + r.slice(1)).join('/') + ' risk');
        if (pickFilter.minProb > 0 && pickFilter.maxProb < 100) parts.push(`${pickFilter.minProb}–${pickFilter.maxProb}%`);
        else if (pickFilter.minProb > 0) parts.push(`${pickFilter.minProb}%+`);
        else if (pickFilter.maxProb < 100) parts.push(`up to ${pickFilter.maxProb}%`);
        const el = document.getElementById('pickFilterSummary');
        if (el) el.textContent = parts.length ? `${shown} of ${total} picks · ${parts.join(' · ')}` : `${total} picks · no filters`;
    };
    const rerenderPicks = () => { savePickFilter(); syncPickFilterUi(); renderGlobalPicks(globalPicks); renderMyTopPicks(personalPicks); };
    window.resetPickFilters = () => { pickFilter.risks = []; pickFilter.minProb = 0; pickFilter.maxProb = 100; rerenderPicks(); };
    document.getElementById('riskChips')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.chip-btn'); if (!btn) return;
        const r = btn.dataset.risk;
        if (r === 'all') pickFilter.risks = [];
        else pickFilter.risks = pickFilter.risks.includes(r) ? pickFilter.risks.filter(x => x !== r) : [...pickFilter.risks, r];
        rerenderPicks();
    });
    document.getElementById('probChips')?.addEventListener('click', (e) => {
        const btn = e.target.closest('.chip-btn'); if (!btn) return;
        pickFilter.minProb = Number(btn.dataset.prob) || 0; pickFilter.maxProb = 100;
        rerenderPicks();
    });
    const clampPct = (v, dflt) => { const n = Number(v); return v === '' || !Number.isFinite(n) ? dflt : Math.min(100, Math.max(0, n)); };
    document.getElementById('probMin')?.addEventListener('input', (e) => { pickFilter.minProb = clampPct(e.target.value, 0); if (pickFilter.maxProb < pickFilter.minProb) pickFilter.maxProb = 100; rerenderPicks(); });
    document.getElementById('probMax')?.addEventListener('input', (e) => { pickFilter.maxProb = clampPct(e.target.value, 100); if (pickFilter.minProb > pickFilter.maxProb) pickFilter.minProb = 0; rerenderPicks(); });
    document.getElementById('resetPickFilters')?.addEventListener('click', () => window.resetPickFilters());
    let visibleGlobalPicks = [], visiblePersonalPicks = [];
    syncPickFilterUi();

    // Shared pick card used by AI picks, personal picks and the scout panel.
    const fmtWhen = (t) => { const d = new Date(t); return `${d.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`; };
    const pickCardHtml = (p, { removable = null } = {}) => {
        const eventId = p.eventId || p.id;
        const rk = pickRisk(p);
        const risk = p.riskLevel
            ? `<span class="risk-tag risk-${rk}">${p.riskLevel}</span>`
            : `<span class="risk-tag risk-${rk} derived" title="Estimated from the bookmaker probability">${rk[0].toUpperCase() + rk.slice(1)}</span>`;
        return `
            <div class="pick-card ${p.source === 'scan' ? 'ai' : ''}">
                <div class="pick-top">
                    <div>
                        <div class="pick-teams">${p.homeTeam} vs ${p.awayTeam}</div>
                        <div class="pick-meta">${p.league ? p.league + ' · ' : ''}${fmtWhen(p.startTime)}</div>
                    </div>
                    <span class="pick-prob" title="Bookmaker probability">${Math.round(p.probability * 100)}%</span>
                </div>
                <div class="pick-selection">
                    <span class="pick-market">${p.marketName || ''}</span>
                    <span class="pick-outcome">${p.outcomeName}</span>
                    ${risk}
                    <span class="pick-odds">@ ${p.odds}</span>
                </div>
                ${p.reason ? `<p class="pick-reason">${p.reason}</p>` : ''}
                <div class="pick-actions">
                    <button class="book-btn" onclick="bookGame('${eventId}', '${p.marketId}', '${p.outcomeId}', '${p.specifier || ''}')">Book on SportyBet</button>
                    ${removable ? `<button class="remove-pick-btn" title="Hide" onclick="removePickFromUI('${p.id}', '${removable}')">✕</button>` : ''}
                </div>
            </div>`;
    };

    const renderMyTopPicks = (picks) => {
        personalPicks = picks;
        const container = document.getElementById('myTopPicksContainer');
        const card = document.getElementById('personalPicksCard');
        if (card) card.classList.toggle('hidden', !userToken);
        if (!picks || picks.length === 0) {
            container.innerHTML = '<p class="empty-state">No personal picks yet. Run the AI Scout or analyze a share code while logged in.</p>';
            return;
        }
        const now = Date.now();
        const futurePicks = applyPickFilter(picks.filter(p => p.startTime > now));
        visiblePersonalPicks = futurePicks;
        if (futurePicks.length === 0) { container.innerHTML = filterEmptyHtml('personal picks'); return; }
        const bookAllBtn = `<button class="book-btn bulk-btn" onclick="bookAllPersonalPicks()">Book All Your Picks (${futurePicks.length})</button>`;
        container.innerHTML = bookAllBtn + futurePicks.map(p => pickCardHtml(p, { removable: 'personal' })).join('');
    };

    const renderGlobalPicks = (picks) => {
        globalPicks = picks;
        const container = document.getElementById('globalPicksContainer');
        const meta = document.getElementById('globalPicksMeta');
        const now = Date.now();
        const livePicks = picks.filter(p => p.startTime > now);
        const futurePicks = applyPickFilter(livePicks);
        visibleGlobalPicks = futurePicks;
        describePickFilter(futurePicks.length, livePicks.length);
        if (meta) meta.textContent = `${futurePicks.length} shown · ${livePicks.length} live · ${livePicks.filter(p => p.source === 'scan').length} from AI scout`;
        if (livePicks.length === 0) {
            container.innerHTML = '<p class="empty-state">No picks yet. Open Games and press "AI Scout" to let Claude pick the best value, or analyze a share code.</p>';
            return;
        }
        if (futurePicks.length === 0) { container.innerHTML = filterEmptyHtml('AI picks'); return; }
        const bookAllBtn = `<button class="book-btn bulk-btn" onclick="bookAllPicks()">Book All AI Picks (${futurePicks.length})</button>`;
        container.innerHTML = bookAllBtn + futurePicks.map(p => pickCardHtml(p, { removable: 'global' })).join('');
    };

    window.removePickFromUI = (pickId, type) => {
        if (type === 'global') {
            globalPicks = globalPicks.filter(p => p.id !== pickId);
            renderGlobalPicks(globalPicks);
        } else if (type === 'personal') {
            personalPicks = personalPicks.filter(p => p.id !== pickId);
            renderMyTopPicks(personalPicks);
        }
    };


    refreshGlobalBtn.addEventListener('click', fetchGlobalPicks);

    const runAnalysis = async () => {
        const code = targetAnalysisCode.value.trim().toUpperCase();
        if (!code) return;

        loader.classList.remove('hidden');
        document.getElementById('loaderText').textContent = `AI-SportBet Analyst is analyzing ${code}...`;

        console.log('Starting analysis for code:', code, 'Logged in:', !!userToken);
        try {
            const response = await apiFetch(`/analyze/${code}`);
            console.log('Analysis response status:', response.status);
            
            if (!response.ok) {
                const errData = await response.json();
                console.error('Analysis failed:', errData);
                throw new Error(errData.error || 'Analysis failed.');
            }
            
            currentData = await response.json();
            showView('results');
            renderResults(currentData);
            
            // Isolated background refreshes - don't crash the UI if these fail
            try { fetchGlobalPicks(); } catch (e) { console.error('BG Global Picks fail', e); }
            try { if (userToken) fetchUserHistory(); } catch (e) { console.error('BG History fail', e); }
        } catch (error) {
            console.error('Analysis error:', error);
            if (error.message !== 'Unauthorized') {
                showStatusModal('Analysis Error', error.message, 'error');
                showView('home');
            }
        } finally {
            loader.classList.add('hidden');
        }
    };

    const renderResults = (data) => {

        // Basic Info
        resShareCode.textContent = data.shareCode;
        resMatchCount.textContent = data.matchCount;

        // Render Report
        riskReportContent.innerHTML = marked.parse(data.riskReport);

        // Filter Matches based on UI Settings
        const minOdds = parseFloat(minOddsInput.value);
        const marketFocus = marketFilterSelect.value;

        const filteredMatches = data.matches.filter(m => {
            if (m.odds < minOdds) return false;
            
            if (marketFocus === 'goals' && !m.marketName.toLowerCase().includes('goals')) return false;
            if (marketFocus === 'halves' && !m.marketName.toLowerCase().includes('half')) return false;

            return true;
        });

        // Render Matches Table
        matchesBody.innerHTML = filteredMatches.map(m => `
            <tr data-id="${m.id}">
                <td>
                    <span class="team-name">${m.homeTeam}</span>
                    <span class="away-team">vs ${m.awayTeam}</span>
                </td>
                <td style="color: var(--accent-primary)">${m.marketName}: ${m.outcomeName}</td>
                <td style="font-weight: 700">${m.odds}</td>
                <td class="verdict-cell">-</td>
            </tr>
        `).join('');

        // Risk Meter
        const reportText = data.riskReport.toLowerCase();
        let riskScore = 20;
        if (reportText.includes('risk level: high') || reportText.includes('highly suspicious')) {
            riskScore = 90;
        } else if (reportText.includes('risk level: medium')) {
            riskScore = 60;
        }
        riskMeterFill.style.width = `${riskScore}%`;

        // Recommended slip (AI verdicts + auto-booked share code)
        renderRecommended(data);
    };

    const renderRecommended = (data) => {
        const rec = data.recommended;
        const card = document.getElementById('recommendedCard');
        if (!rec) { card.classList.add('hidden'); return; }
        card.classList.remove('hidden');
        currentRecommendations = rec.legs;
        const verdictMap = {};
        [...rec.legs.map(l => ({ ...l, keep: true })), ...rec.skipped.map(l => ({ ...l, keep: false }))].forEach(l => { verdictMap[l.id] = l; });

        document.getElementById('recCount').textContent = `${rec.legs.length} of ${data.matchCount} selections`;
        document.getElementById('recModel').textContent = rec.aiUsed ? `AI verdicts · ${rec.model || 'Claude'}` : 'Probability ranking (AI unavailable)';
        document.getElementById('recLegs').textContent = rec.legs.length;
        document.getElementById('recOdds').textContent = rec.legs.length ? `${rec.totalOdds.toFixed(2)}x` : '-';
        document.getElementById('recWin').textContent = rec.legs.length ? pct(rec.winProbability) : '-';
        document.getElementById('recVerdict').textContent = rec.slipVerdict || '';

        const codeEl = document.getElementById('recShareCode');
        const note = document.getElementById('recCodeNote');
        const openBtn = document.getElementById('recOpenBtn');
        if (rec.shareCode) {
            codeEl.textContent = rec.shareCode; codeEl.classList.remove('pending');
            note.textContent = `${rec.droppedCount ? rec.droppedCount + ' selection(s) were unavailable and left out · ' : ''}booked ${rec.updatedAt ? new Date(rec.updatedAt).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'just now'}`;
            openBtn.disabled = false;
            openBtn.onclick = () => window.open(rec.shareURL || `https://www.sportybet.com/ng/?shareCode=${rec.shareCode}`, '_blank');
        } else {
            codeEl.textContent = rec.bookingError || 'Not booked'; codeEl.classList.add('pending');
            note.textContent = rec.legs.length ? 'Press Re-book to try again.' : '';
            openBtn.disabled = true; openBtn.onclick = null;
        }
        document.getElementById('recCopyBtn').onclick = () => { if (rec.shareCode) { navigator.clipboard.writeText(rec.shareCode); showStatusModal('Copied', `Share code ${rec.shareCode} copied.`); } };
        document.getElementById('recRebookBtn').onclick = async () => {
            loader.classList.remove('hidden');
            document.getElementById('loaderText').textContent = 'Creating a fresh share code on SportyBet…';
            try {
                const res = await apiFetch(`/analyze/${data.shareCode}/rebook`, { method: 'POST', body: '{}' });
                const out = await res.json();
                if (!res.ok) throw new Error(out.error || 'Re-book failed');
                currentData.recommended = out.recommended;
                renderRecommended(currentData);
                showStatusModal(out.recommended.shareCode ? 'Re-booked' : 'Re-book failed', out.recommended.shareCode ? `New code ${out.recommended.shareCode}` : out.recommended.bookingError, out.recommended.shareCode ? 'success' : 'error');
            } catch (e) { showStatusModal('Re-book failed', e.message, 'error'); }
            finally { loader.classList.add('hidden'); }
        };

        const legHtml = (l, keep) => `
            <div class="rec-leg ${keep ? '' : 'skipped'}">
                <div class="rl-top"><span>${l.homeTeam} vs ${l.awayTeam}</span><span>@ ${l.odds}</span></div>
                <div><span class="rl-pick">${l.marketName}: ${l.outcomeName}</span> <span class="risk-tag ${riskClass(l.risk)}">${l.risk || 'Medium'}</span> <span class="muted">${Math.round(l.probability * 100)}%</span></div>
                <div class="rl-reason">${l.reason || ''}</div>
            </div>`;
        document.getElementById('recLegList').innerHTML = rec.legs.length ? rec.legs.map(l => legHtml(l, true)).join('') : '<p class="empty-state">The AI did not recommend keeping any of these selections.</p>';
        const skipped = document.getElementById('recSkipped');
        if (rec.skipped.length) {
            skipped.classList.remove('hidden');
            skipped.querySelector('summary').textContent = `${rec.skipped.length} selection${rec.skipped.length > 1 ? 's' : ''} the AI would drop`;
            document.getElementById('recSkippedList').innerHTML = rec.skipped.map(l => legHtml(l, false)).join('');
        } else skipped.classList.add('hidden');

        // Verdict column in the full table
        matchesBody.querySelectorAll('tr').forEach(tr => {
            const id = tr.dataset.id; const v = verdictMap[id];
            const cell = tr.querySelector('.verdict-cell');
            if (cell && v) cell.innerHTML = v.keep ? '<span class="verdict-keep">Keep</span>' : '<span class="verdict-drop">Drop</span>';
        });
    };

    // Admin Data
    // ---------------- Admin console ----------------
    let adminSchema = [];
    let adminValues = {};
    let adminDirty = {};

    const fetchAdminData = async () => {
        if (!isAdmin || !userToken) return;
        try {
            const [statsRes, usersRes, settingsRes, scansRes] = await Promise.all([
                apiFetch('/api/admin/stats'), apiFetch('/api/admin/users'), apiFetch('/api/admin/settings'), apiFetch('/api/admin/scans?limit=15')
            ]);
            if (statsRes.ok) renderAdminStats(await statsRes.json());
            if (usersRes.ok) renderAdminUsers(await usersRes.json());
            if (settingsRes.ok) { const s = await settingsRes.json(); adminSchema = s.schema; adminValues = s.values; adminDirty = {}; renderAdminSettings(); }
            if (scansRes.ok) renderAdminScans(await scansRes.json());
        } catch (e) { console.error('Admin fetch failed', e); }
    };

    const fmtBytes = (b) => b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;
    const renderAdminStats = (st) => {
        const r = st.refresh || {};
        document.getElementById('adminAiBadge').textContent = `${st.ai?.provider || '-'} · ${st.ai?.model || '-'}`;
        const cells = [
            ['Users', `${st.totalUsers} <small>(${st.verifiedUsers} verified)</small>`], ['Games stored', st.gamesStored], ['Upcoming games', st.gamesUpcoming],
            ['Outcomes stored', st.outcomesStored], ['Live picks', st.livePicks], ['AI scans', st.totalScans], ['Analyses', st.totalAnalyses], ['DB size', fmtBytes(st.dbSizeBytes)]
        ];
        document.getElementById('adminStatsGrid').innerHTML = cells.map(([k, v]) => `<div class="stat-card"><span>${k}</span><span>${v}</span></div>`).join('');
        const t = (ms) => ms ? new Date(ms).toLocaleString() : 'never';
        document.getElementById('adminRefreshStatus').innerHTML =
            `Fixtures: ${r.running ? '<b>refreshing now</b>' : 'idle'} · last success ${t(r.lastSuccessAt)} · next ${t(r.nextRunAt)}` +
            (r.lastResult ? ` · last run ${r.lastResult.games} games / ${r.lastResult.outcomes} outcomes in ${(r.lastResult.durationMs / 1000).toFixed(1)}s` : '') +
            (r.lastError ? ` · <span style="color:var(--risk-high)">${r.lastError}</span>` : '') +
            (r.markets ? `<br>Market worker: ${r.markets.busy ? '<b>fetching</b>' : (r.markets.running ? 'idle' : 'stopped')} · ${r.markets.queued} queued · ${r.markets.processed} done since start · ${r.markets.ratePerMinute}/min · ${r.markets.failed} failed${r.markets.lastError ? ` · <span style="color:var(--risk-med)">${r.markets.lastError}</span>` : ''}` : '');
    };

    const renderAdminUsers = (users) => {
        document.getElementById('adminUserCount').textContent = `${users.length} users`;
        document.getElementById('adminUserList').innerHTML = users.map(u => {
            const locked = u.lockedUntil && u.lockedUntil > Date.now();
            return `
            <tr>
                <td>${u.firstName || ''} ${u.lastName || ''}<span class="sub">${u.email}</span></td>
                <td>${u.isAdmin ? '<span class="tag admin">Admin</span>' : ''}${u.isVerified ? '<span class="tag ok">Verified</span>' : '<span class="tag warn">Unverified</span>'}${locked ? '<span class="tag bad">Locked</span>' : ''}</td>
                <td>${u.analyses} analyses · ${u.picks} picks<span class="sub">Last login ${u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleDateString() : 'never'}</span></td>
                <td>
                    <button class="mini-link" onclick="adminUpdateUser('${u.id}', {isAdmin: ${!u.isAdmin}})">${u.isAdmin ? 'Remove admin' : 'Make admin'}</button>
                    ${u.isVerified ? '' : `<button class="mini-link" onclick="adminUpdateUser('${u.id}', {isVerified: true})">Verify</button>`}
                    ${locked ? `<button class="mini-link" onclick="adminUpdateUser('${u.id}', {unlock: true})">Unlock</button>` : ''}
                </td>
            </tr>`;
        }).join('');
    };

    window.adminUpdateUser = async (id, patch) => {
        const res = await apiFetch(`/api/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
        const data = await res.json();
        if (!res.ok) showStatusModal('Update Failed', data.error, 'error');
        fetchAdminData();
    };

    const renderAdminSettings = () => {
        const groups = {};
        adminSchema.forEach(d => { (groups[d.group] = groups[d.group] || []).push(d); });
        document.getElementById('adminSettingsForm').innerHTML = Object.entries(groups).map(([group, defs]) => `
            <div class="settings-group-card">
                <h4>${group}</h4>
                ${defs.map(d => {
                    const v = adminValues[d.key];
                    let input;
                    if (d.type === 'boolean') input = `<input type="checkbox" data-key="${d.key}" ${v ? 'checked' : ''}>`;
                    else if (d.type === 'select') input = `<select data-key="${d.key}">${d.options.map(o => `<option value="${o}" ${o === v ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
                    else if (d.type === 'number') input = `<input type="number" data-key="${d.key}" value="${v}" min="${d.min ?? ''}" max="${d.max ?? ''}" step="${d.step ?? 'any'}">`;
                    else input = `<input type="text" data-key="${d.key}" value="${String(v ?? '').replace(/"/g, '&quot;')}">`;
                    return `<div class="setting-row" id="row-${d.key.replace(/\./g, '-')}"><label>${d.label}<small>${d.description || ''}</small><span class="error"></span></label>${input}</div>`;
                }).join('')}
            </div>`).join('');
        document.querySelectorAll('#adminSettingsForm [data-key]').forEach(el => {
            el.addEventListener('change', () => {
                const key = el.dataset.key;
                adminDirty[key] = el.type === 'checkbox' ? el.checked : el.value;
                document.getElementById(`row-${key.replace(/\./g, '-')}`).classList.add('changed');
            });
        });
    };

    document.getElementById('adminSaveSettingsBtn')?.addEventListener('click', async () => {
        const msg = document.getElementById('adminSettingsMsg');
        if (Object.keys(adminDirty).length === 0) { msg.textContent = 'Nothing changed.'; return; }
        const res = await apiFetch('/api/admin/settings', { method: 'PUT', body: JSON.stringify(adminDirty) });
        const data = await res.json();
        msg.textContent = data.message || data.error || '';
        Object.entries(data.errors || {}).forEach(([k, e]) => { const row = document.getElementById(`row-${k.replace(/\./g, '-')}`); if (row) row.querySelector('.error').textContent = e; });
        if (res.ok) { adminValues = data.values; adminDirty = {}; renderAdminSettings(); fetchAdminData(); }
    });
    document.getElementById('adminResetSettingsBtn')?.addEventListener('click', async () => {
        if (!confirm('Reset every setting to its default value?')) return;
        await apiFetch('/api/admin/settings/reset', { method: 'POST', body: JSON.stringify({}) });
        fetchAdminData();
    });
    document.getElementById('adminReloadBtn')?.addEventListener('click', fetchAdminData);

    const renderAdminScans = (scans) => {
        const el = document.getElementById('adminScanList');
        if (!scans.length) { el.innerHTML = '<p class="empty-state">No AI scans yet.</p>'; return; }
        el.innerHTML = scans.map(sc => `
            <div class="scan-item">
                <div class="scan-head"><b>${sc.rangeKey}</b><span class="muted">${new Date(sc.createdAt).toLocaleString()}</span></div>
                <div>${sc.pickCount} picks from ${sc.candidates} shortlisted · ${sc.model || '-'} · ${sc.durationMs ? (sc.durationMs / 1000).toFixed(1) + 's' : ''}</div>
                <div class="scan-overview">${sc.overview || ''}</div>
            </div>`).join('');
    };

    // View Management
    const views = {
        home: { section: 'welcomeScreen', nav: 0 },
        results: { section: 'resultsScreen', nav: 0 },
        targets: { section: 'targetsView', nav: 1 },
        picks: { section: 'picksView', nav: 2 },
        today: { section: 'todayView', nav: 3 },
        generator: { section: 'generatorView', nav: 4 },
        history: { section: 'historyView', nav: 5 },
        admin: { section: 'adminView', nav: -1 }
    };

    window.showView = (viewName) => {
        // Persistence Logic: If "home" is clicked but we have an active analysis, show results instead
        let targetView = viewName;
        if (viewName === 'home' && currentData) {
            targetView = 'results';
        }

        // Hide all views
        document.querySelectorAll('.view-pane, .welcome-screen').forEach(el => el.classList.add('hidden'));
        
        // Show target
        const target = views[targetView] || views['home'];
        const sectionEl = document.getElementById(target.section);
        if (sectionEl) sectionEl.classList.remove('hidden');
        
        // Update active nav link (map home and results to nav:0)
        document.querySelectorAll('.nav-link').forEach((link, idx) => {
            link.classList.toggle('active', idx === target.nav);
        });
        if (viewName !== 'results' && location.hash !== `#${viewName}`) history.replaceState(null, '', viewName === 'home' ? ' ' : `#${viewName}`);

        // Fetch data if needed
        if (viewName === 'picks') {
            fetchGlobalPicks();
            fetchUserHistory();
        }
        if (viewName === 'history') fetchUserHistory();
        if (viewName === 'admin') fetchAdminData();
        if (viewName === 'today') fetchTodayGames();
        if (viewName === 'generator' && currentSlips.length === 0) loadSlips();
        if (viewName === 'targets') loadTargets();
        if (viewName === 'home') loadOverview();
    };

    // Replace initialization of tabs with view logic if needed or keep both for compatibility
    const initTabs = () => {
        // ... previous tab logic ...
    };

    analyzeBtn.addEventListener('click', runAnalysis);
    targetAnalysisCode.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') runAnalysis();
    });

    // Booking Function
    window.bookGame = async (eventId, marketId, outcomeId, specifier) => {
        await handleBooking([{ eventId, marketId, outcomeId, specifier: specifier || null }]);
    };

    window.bookAllRecommendations = async () => {
        const selections = currentRecommendations.map(p => ({ eventId: p.eventId || p.id, marketId: p.marketId, outcomeId: p.outcomeId, specifier: p.specifier }));
        await handleBooking(selections);
    };

    let maxSelections = 60;
    apiFetch('/api/config').then(r => r.ok ? r.json() : null).then(c => { if (c?.maxSelections) maxSelections = c.maxSelections; }).catch(() => {});

    // Books a list of picks: only games still to play, one selection per game, highest probability first.
    // Everything goes in one slip up to the limit; beyond it the list is split across several slips.
    const bookPickList = async (picks, label) => {
        const now = Date.now();
        const seen = new Set();
        const usable = picks
            .filter(p => p.startTime > now)
            .sort((a, b) => b.probability - a.probability)
            .filter(p => { const k = p.eventId || p.id; if (seen.has(k)) return false; seen.add(k); return true; });
        if (usable.length === 0) return showStatusModal('Nothing to Book', `No ${label} are still to play.`, 'error');
        const toSel = (p) => ({ eventId: p.eventId || p.id, marketId: p.marketId, outcomeId: p.outcomeId, specifier: p.specifier || null });
        if (usable.length <= maxSelections) return handleBooking(usable.map(toSel));

        // Split evenly so no slip is tiny.
        const slipsNeeded = Math.ceil(usable.length / maxSelections);
        const per = Math.ceil(usable.length / slipsNeeded);
        const chunks = [];
        for (let i = 0; i < usable.length; i += per) chunks.push(usable.slice(i, i + per).map(toSel));
        loader.classList.remove('hidden');
        const results = [];
        try {
            for (const chunk of chunks) {
                const res = await apiFetch('/api/book', { method: 'POST', body: JSON.stringify({ selections: chunk }) });
                const r = await res.json();
                results.push(r.shareCode ? r : { error: r.error || 'failed', legs: chunk.length });
            }
        } finally { loader.classList.add('hidden'); }
        const ok = results.filter(r => r.shareCode);
        if (ok.length === 0) return showStatusModal('Booking Failed', results[0]?.error || 'SportyBet rejected the selections.', 'error');
        bookingCodeSpan.textContent = ok.map(r => r.shareCode).join('  ·  ');
        const warningEl = document.getElementById('bookingWarning');
        const dropped = ok.reduce((n, r) => n + (r.droppedCount || 0), 0) + results.filter(r => !r.shareCode).reduce((n, r) => n + (r.legs || 0), 0);
        warningEl.textContent = `${usable.length} ${label} split across ${ok.length} slips of up to ${per} legs (SportyBet limit).${dropped ? ` ${dropped} selection(s) could not be booked.` : ''}`;
        warningEl.classList.remove('hidden');
        viewOnSportyBtn.onclick = () => ok.forEach(r => window.open(r.shareURL, '_blank'));
        copyCodeBtn.onclick = () => { navigator.clipboard.writeText(ok.map(r => r.shareCode).join(', ')); copyCodeBtn.textContent = '✅'; setTimeout(() => copyCodeBtn.textContent = '📋', 2000); };
        bookingModal.classList.remove('hidden');
    };

    window.bookAllPicks = () => bookPickList(visibleGlobalPicks, 'AI picks');
    window.bookAllPersonalPicks = () => bookPickList(visiblePersonalPicks, 'personal picks');

    // --- ODDS GENERATOR LOGIC ---
    window.setTargetOdds = (odds) => {
        document.getElementById('customTargetOdds').value = odds;
        document.querySelectorAll('.preset-btn').forEach(btn => {
            btn.classList.toggle('active', parseFloat(btn.textContent) === odds);
        });
        loadSlips(true);
    };

    // ---------------- Slips (server-generated, 15+ per period) ----------------
    let slipRange = 'week';
    let currentSlips = [];
    let modalSlip = null;

    window.setTargetOdds = (odds) => { document.getElementById('customTargetOdds').value = odds; };
    document.querySelectorAll('#slipRangeChips .chip-btn').forEach(b => b.addEventListener('click', () => {
        slipRange = b.dataset.range;
        document.querySelectorAll('#slipRangeChips .chip-btn').forEach(x => x.classList.toggle('active', x === b));
        loadSlips();
    }));
    document.getElementById('slipSort')?.addEventListener('change', () => renderSlips());

    const loadSlips = async (refresh = false) => {
        const grid = document.getElementById('slipsGrid');
        const meta = document.getElementById('slipsMeta');
        const btn = document.getElementById('generateSlipBtn');
        const target = parseFloat(document.getElementById('customTargetOdds').value);
        const params = new URLSearchParams({ range: slipRange });
        if (!isNaN(target) && target >= 1.2) params.set('target', target);
        if (refresh) params.set('refresh', '1');
        grid.innerHTML = Array.from({ length: 6 }, () => '<div class="slip-card skeleton" style="min-height:190px"></div>').join('');
        meta.textContent = 'Building…';
        btn.disabled = true;
        try {
            const res = await apiFetch(`/api/slips?${params}`);
            const data = await res.json();
            if (!res.ok) { grid.innerHTML = `<p class="empty-state">${data.error || 'Could not build slips.'}</p>`; meta.textContent = '-'; return; }
            currentSlips = data.slips || [];
            meta.textContent = `${currentSlips.length} slips · ${data.poolSize ? data.poolSize.toLocaleString() + ' outcomes in pool' : 'cached'}${data.aiPicks ? ` · ${data.aiPicks} AI picks` : ''}`;
            renderSlips();
        } catch (e) {
            grid.innerHTML = '<p class="empty-state">Could not reach the server.</p>';
        } finally { btn.disabled = false; }
    };

    const sortedSlips = () => {
        const mode = document.getElementById('slipSort').value;
        const c = [...currentSlips];
        if (mode === 'odds') return c.sort((a, b) => b.totalOdds - a.totalOdds);
        if (mode === 'value') return c.sort((a, b) => b.valueRatio - a.valueRatio);
        if (mode === 'legs') return c.sort((a, b) => a.legCount - b.legCount);
        return c.sort((a, b) => b.winProbability - a.winProbability);
    };

    const pct = (p) => p >= 0.1 ? (p * 100).toFixed(0) + '%' : p >= 0.01 ? (p * 100).toFixed(1) + '%' : (p * 100).toFixed(2) + '%';
    const riskClass = (r) => 'risk-' + String(r || 'medium').toLowerCase().replace(/\s+/g, '');

    const renderSlips = () => {
        const grid = document.getElementById('slipsGrid');
        if (currentSlips.length === 0) { grid.innerHTML = '<p class="empty-state">No slips could be built for this period. Try a wider period or lower the per-leg probability in Admin.</p>'; return; }
        grid.innerHTML = sortedSlips().map((sl, i) => {
            const legs = sl.legs.slice(0, 4).map(l => `${l.aiPick ? '<span class="ai-dot">●</span> ' : ''}${l.homeTeam} v ${l.awayTeam} · <b>${l.outcomeName}</b> @${l.odds}`).join('<br>');
            const more = sl.legs.length > 4 ? `<br>+${sl.legs.length - 4} more` : '';
            return `
            <div class="slip-card" data-id="${sl.id}">
                <div class="slip-head">
                    <div>
                        <div class="slip-name">${sl.name}</div>
                        <div class="slip-desc">${sl.description}</div>
                    </div>
                    <div class="slip-odds">${sl.totalOdds.toFixed(2)}<small>x</small></div>
                </div>
                <div class="prob-bar" title="Win chance ${pct(sl.winProbability)}"><span style="width:${Math.max(2, Math.min(100, sl.winProbability * 100))}%"></span></div>
                <div class="slip-stats">
                    <span>Win chance <b>${pct(sl.winProbability)}</b></span>
                    <span><b>${sl.legCount}</b> legs</span>
                    <span class="risk-tag ${riskClass(sl.riskLevel)}">${sl.riskLevel}</span>
                </div>
                <div class="slip-legs-preview">${legs}${more}</div>
                <div class="slip-actions">
                    <button class="book-btn" onclick="bookSlip('${sl.id}')">Book</button>
                    <button class="text-btn" onclick="openSlip('${sl.id}')">Details</button>
                </div>
            </div>`;
        }).join('');
    };

    window.openSlip = (id) => {
        modalSlip = currentSlips.find(s => s.id === id);
        if (!modalSlip) return;
        document.getElementById('slipModalName').textContent = modalSlip.name;
        document.getElementById('slipModalDesc').textContent = modalSlip.description;
        document.getElementById('slipModalOdds').textContent = modalSlip.totalOdds.toFixed(2) + 'x';
        document.getElementById('slipModalProb').textContent = `${pct(modalSlip.winProbability)} · fair odds ${isFinite(modalSlip.fairOdds) ? modalSlip.fairOdds.toFixed(1) + 'x' : '-'}`;
        document.getElementById('slipModalLegs').textContent = modalSlip.legCount;
        document.getElementById('slipModalLegList').innerHTML = modalSlip.legs.map(l => {
            const d = new Date(l.startTime);
            return `<div class="slip-leg">
                <span class="leg-when">${d.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })}<br>${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                <span>${l.homeTeam} v ${l.awayTeam}<span class="leg-league">${l.league}</span><span class="leg-pick">${l.marketName}: ${l.outcomeName}</span></span>
                <span class="leg-odds">@${l.odds}</span>
                <span class="leg-prob">${Math.round(l.probability * 100)}%</span>
                ${l.reason ? `<span class="leg-reason">🤖 ${l.reason}</span>` : ''}
            </div>`;
        }).join('');
        document.getElementById('slipModal').classList.remove('hidden');
    };
    window.closeSlipModal = () => document.getElementById('slipModal').classList.add('hidden');
    document.getElementById('slipModalBookBtn')?.addEventListener('click', () => { if (modalSlip) { closeSlipModal(); bookSlip(modalSlip.id); } });

    window.bookSlip = async (id) => {
        const sl = currentSlips.find(s => s.id === id);
        if (!sl) return;
        generatedSlip = sl.legs;
        await handleBooking(sl.legs.map(l => ({ eventId: l.eventId, marketId: l.marketId, outcomeId: l.outcomeId, specifier: l.specifier })));
    };

    document.getElementById('generateSlipBtn')?.addEventListener('click', () => loadSlips(true));


    // ---------------- Update Data (manual refresh of fixtures + markets) ----------------
    const updateButtons = () => ['updateDataBtn', 'homeUpdateBtn', 'adminRefreshFixturesBtn'].map(id => document.getElementById(id)).filter(Boolean);
    let updatePoll = null;

    const describeStatus = (r) => {
        if (!r) return '';
        if (r.updating) {
            if (r.phase === 'fixtures') return 'Updating… fetching fixtures and odds';
            const p = r.progress;
            return p ? `Updating markets… ${p.done.toLocaleString()} / ${p.total.toLocaleString()} games` : 'Updating markets…';
        }
        if (r.lastSuccessAt) return `Data saved ${new Date(r.lastSuccessAt).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}${r.autoRefresh ? ' · auto-refresh on' : ''}`;
        if (r.lastError) return `Last update failed: ${r.lastError}`;
        return 'No data yet. Press Update Data.';
    };

    const applyUpdateStatus = (r) => {
        const text = describeStatus(r);
        const home = document.getElementById('homeDataStatus');
        if (home) {
            const p = r && r.updating && r.progress ? Math.round(100 * r.progress.done / Math.max(1, r.progress.total)) : null;
            home.innerHTML = text + (p !== null ? `<span class="update-progress"><span style="width:${p}%"></span></span>` : '');
        }
        updateButtons().forEach(b => {
            b.classList.toggle('updating', !!(r && r.updating));
            b.disabled = !!(r && r.updating);
            b.textContent = r && r.updating ? '⟳ Updating…' : (b.id === 'adminRefreshFixturesBtn' ? '⟳ Update Data Now' : '⟳ Update Data');
        });
        const fx = document.getElementById('fixturesStatus');
        if (fx && r && r.updating) fx.textContent = text;
    };

    const pollUpdate = async () => {
        try {
            const res = await apiFetch('/api/games/status');
            if (!res.ok) return;
            const { refresh } = await res.json();
            applyUpdateStatus(refresh);
            if (refresh.updating) {
                if (!updatePoll) updatePoll = setInterval(pollUpdate, 3000);
            } else if (updatePoll) {
                clearInterval(updatePoll); updatePoll = null;
                Object.keys(marketCache).forEach(k => delete marketCache[k]);
                loadOverview(); fetchTodayGames();
                if (currentSlips.length) loadSlips();
                showStatusModal('Data Updated', 'Fixtures, odds and markets are saved. Slips are being rebuilt.', 'success');
            }
        } catch (e) { /* ignore */ }
    };

    const startUpdate = async () => {
        try {
            const res = await apiFetch('/api/games/update', { method: 'POST', body: '{}' });
            const data = await res.json();
            applyUpdateStatus(data.refresh);
            if (!updatePoll) updatePoll = setInterval(pollUpdate, 3000);
        } catch (e) { showStatusModal('Update Failed', 'Could not reach the server.', 'error'); }
    };
    document.getElementById('updateDataBtn')?.addEventListener('click', startUpdate);
    document.getElementById('homeUpdateBtn')?.addEventListener('click', startUpdate);
    document.getElementById('adminRefreshFixturesBtn')?.addEventListener('click', startUpdate);


    // ---------------- Target slips (10x / 20x / 50x) ----------------
    let targetRange = 'week';
    let targetData = null;
    const slipsById = {};

    document.querySelectorAll('#targetRangeChips .chip-btn').forEach(b => b.addEventListener('click', () => {
        targetRange = b.dataset.range;
        document.querySelectorAll('#targetRangeChips .chip-btn').forEach(x => x.classList.toggle('active', x === b));
        loadTargets();
    }));
    document.getElementById('targetMajorOnly')?.addEventListener('change', () => loadTargets());
    document.getElementById('targetsRefreshBtn')?.addEventListener('click', () => loadTargets(true));

    const loadTargets = async (refresh = false) => {
        const grid = document.getElementById('targetsGrid');
        const meta = document.getElementById('targetsMeta');
        const major = document.getElementById('targetMajorOnly')?.checked ? '1' : '0';
        grid.innerHTML = '<div class="target-card skeleton"></div><div class="target-card skeleton"></div><div class="target-card skeleton"></div>';
        meta.textContent = 'Building the best-chance slip for each target…';
        try {
            const res = await apiFetch(`/api/targets?range=${targetRange}&major=${major}${refresh ? '&refresh=1' : ''}`);
            const data = await res.json();
            if (!res.ok) { grid.innerHTML = `<p class="target-empty">${data.error}</p>`; meta.textContent = ''; return; }
            targetData = data;
            data.targets.forEach(t => [t.primary, ...t.alternates].filter(Boolean).forEach(sl => { slipsById[sl.id] = sl; }));
            meta.textContent = `${data.games} ${data.majorOnly ? 'major-league ' : ''}games · ${data.poolSize.toLocaleString()} selections considered${data.aiPicks ? ` · ${data.aiPicks} AI scout picks in play` : ''}${data.cached ? ' · cached' : ''}`;
            renderTargets();
        } catch (e) { grid.innerHTML = '<p class="target-empty">Could not reach the server.</p>'; }
    };

    const legHtml = (l) => {
        const d = new Date(l.startTime);
        return `<div class="target-leg ${l.aiPick ? 'ai' : ''}">
            <span class="tl-match">${l.homeTeam} v ${l.awayTeam}</span>
            <span class="tl-odds">${l.odds.toFixed(2)}<small>${Math.round(l.probability * 100)}%</small></span>
            <span class="tl-meta">${l.league} · ${d.toLocaleDateString([], { weekday: 'short', day: '2-digit', month: 'short' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
            <span class="tl-pick">${l.marketName}: ${l.outcomeName}</span>
        </div>`;
    };

    const renderTargets = () => {
        const grid = document.getElementById('targetsGrid');
        grid.innerHTML = targetData.targets.map(t => {
            const p = t.primary;
            if (!p) return `<div class="target-card"><div class="target-head"><span class="target-x">${t.target}<small>x</small></span></div><p class="target-empty">No combination of major-league legs reaches ${t.target}x in this period with the required per-leg probability. Try a longer period or lower the per-leg floor in Admin.</p></div>`;
            return `
            <div class="target-card primary" data-id="${p.id}">
                <div class="target-head">
                    <span class="target-x">${p.totalOdds.toFixed(2)}<small>x · ${t.target}x target</small></span>
                    <div class="target-win"><b>${pct(p.winProbability)}</b><span>win chance · ${p.legCount} legs · <span class="risk-tag ${riskClass(p.riskLevel)}">${p.riskLevel}</span></span></div>
                </div>
                <div class="target-legs">${p.legs.map(legHtml).join('')}</div>
                <div class="target-actions">
                    <button class="book-btn" onclick="bookTargetSlip('${p.id}')">Book ${t.target}x on SportyBet</button>
                    <button class="text-btn" id="analyze-${CSS.escape ? p.id.replace(/[^a-z0-9]/gi, '_') : p.id}" onclick="analyzeTargetSlip('${p.id}')">🤖 Analyze legs</button>
                </div>
                <div class="target-analysis hidden" id="analysis-${p.id.replace(/[^a-z0-9]/gi, '_')}"></div>
                ${t.alternates.length ? `<details class="target-alts"><summary>${t.alternates.length} alternative route${t.alternates.length > 1 ? 's' : ''} to ${t.target}x</summary>
                    ${t.alternates.map(a => `<div class="alt"><div class="alt-head"><span>${a.totalOdds.toFixed(2)}x · ${a.legCount} legs</span><span>${pct(a.winProbability)}</span></div>
                        <div class="alt-legs">${a.legs.map(l => `${l.homeTeam} v ${l.awayTeam} · <b>${l.outcomeName}</b> @${l.odds}`).join('<br>')}</div>
                        <div class="target-actions" style="margin-top:0.5rem"><button class="book-btn" onclick="bookTargetSlip('${a.id}')">Book</button><button class="text-btn" onclick="analyzeTargetSlip('${a.id}', true)">🤖 Analyze</button></div>
                        <div class="target-analysis hidden" id="analysis-${a.id.replace(/[^a-z0-9]/gi, '_')}"></div></div>`).join('')}
                </details>` : ''}
            </div>`;
        }).join('');
    };

    window.bookTargetSlip = async (id) => {
        const sl = slipsById[id];
        if (!sl) return;
        await handleBooking(sl.legs.map(l => ({ eventId: l.eventId, marketId: l.marketId, outcomeId: l.outcomeId, specifier: l.specifier })));
    };

    window.analyzeTargetSlip = async (id) => {
        const box = document.getElementById(`analysis-${id.replace(/[^a-z0-9]/gi, '_')}`);
        if (!box) return;
        box.classList.remove('hidden');
        box.innerHTML = '<p class="muted">🤖 Claude is analyzing every leg. This takes 20 to 60 seconds…</p>';
        try {
            const res = await apiFetch('/api/slips/analyze', { method: 'POST', body: JSON.stringify({ slipId: id }) });
            const data = await res.json();
            if (!res.ok) { box.innerHTML = `<p class="muted">${data.error || 'Analysis failed.'}</p>`; return; }
            box.innerHTML = (window.marked ? marked.parse(data.analysis) : `<pre>${data.analysis}</pre>`) + `<p class="muted">${data.cached ? 'Saved analysis' : 'Analyzed just now'}${data.model ? ' · ' + data.model : ''} · <a href="#" onclick="event.preventDefault(); reanalyzeTargetSlip('${id}')">re-run</a></p>`;
        } catch (e) { box.innerHTML = '<p class="muted">Could not reach the server.</p>'; }
    };
    window.reanalyzeTargetSlip = async (id) => {
        const box = document.getElementById(`analysis-${id.replace(/[^a-z0-9]/gi, '_')}`);
        box.innerHTML = '<p class="muted">🤖 Re-analyzing…</p>';
        const res = await apiFetch('/api/slips/analyze', { method: 'POST', body: JSON.stringify({ slipId: id, force: true }) });
        const data = await res.json();
        box.innerHTML = res.ok ? (window.marked ? marked.parse(data.analysis) : data.analysis) : `<p class="muted">${data.error}</p>`;
    };

    // ---------------- Games (any period) ----------------
    let todayData = null;
    let scoutPicks = [];
    let currentRange = { range: 'today' };

    const rangeQuery = () => {
        const p = new URLSearchParams();
        p.set('range', currentRange.range);
        p.set('major', document.getElementById('majorOnly')?.checked ? '1' : '0');
        if (currentRange.range === 'custom') { if (currentRange.from) p.set('from', currentRange.from); if (currentRange.to) p.set('to', currentRange.to); }
        return p.toString();
    };
    const rangeLabel = () => {
        const labels = { today: 'Today', tomorrow: 'Tomorrow', week: 'Next 7 days', '2weeks': 'Next 14 days', month: 'Next 30 days', all: 'All stored' };
        if (currentRange.range === 'custom') return `${currentRange.from || '…'} → ${currentRange.to || currentRange.from || '…'}`;
        return labels[currentRange.range] || currentRange.range;
    };

    const fetchTodayGames = async () => {
        const container = document.getElementById('todayGamesContainer');
        const count = document.getElementById('todayCount');
        const statusEl = document.getElementById('fixturesStatus');
        try {
            count.textContent = 'Loading…';
            const res = await apiFetch(`/api/games?${rangeQuery()}`);
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                container.innerHTML = `<p class="empty-state">${err.error || 'Could not load fixtures.'}</p>`;
                count.textContent = 'Error';
                return;
            }
            todayData = await res.json();
            count.textContent = `${todayData.count} games · ${rangeLabel()}`;
            const r = todayData.refresh || {};
            const mw = r.markets || {};
            const worker = mw.queued > 0 ? ` · full markets: ${mw.queued} games queued${mw.ratePerMinute ? `, ${mw.ratePerMinute}/min` : ''}` : (mw.processed ? ' · full markets up to date' : '');
            if (r.updating) { statusEl.textContent = describeStatus(r); if (!updatePoll) updatePoll = setInterval(pollUpdate, 3000); }
            else if (r.lastSuccessAt) statusEl.textContent = `${describeStatus(r)}${r.lastError ? ' · ' + r.lastError : ''}${worker}`;
            else if (r.lastError) statusEl.textContent = `Last update failed: ${r.lastError}`;
            else statusEl.textContent = 'No data stored yet. Press "Update Data" to fetch fixtures and markets.';
            applyUpdateStatus(r);
            renderTodayGames();
        } catch (e) {
            console.error('Failed to fetch games', e);
        }
    };

    const renderTodayGames = () => {
        const container = document.getElementById('todayGamesContainer');
        if (!todayData) return;
        const q = (document.getElementById('todayFilter').value || '').toLowerCase().trim();
        const hideStarted = document.getElementById('hideStarted')?.checked;
        const now = Date.now();
        const fmt = (o) => o == null ? '-' : o.toFixed(2);
        const multiDay = todayData.days.length > 1;
        let shown = 0;

        const html = todayData.days.map(day => {
            const leaguesHtml = day.leagues.map(league => {
                const games = league.games
                    .filter(g => !hideStarted || (g.status === 0 && g.startTime > now))
                    .filter(g => !q || `${league.country} ${league.name} ${g.homeTeam} ${g.awayTeam}`.toLowerCase().includes(q));
                if (games.length === 0) return '';
                shown += games.length;
                return `
                    <div class="league-group">
                        <div class="league-title">${league.country} · ${league.name} <span class="league-count">${games.length}</span></div>
                        ${games.map(g => {
                            const t = new Date(g.startTime);
                            const started = g.status !== 0 || g.startTime <= now;
                            return `
                            <div class="game-row ${started ? 'started' : ''}" onclick="toggleMarkets('${g.id}', this)">
                                <span class="game-time">${t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${started ? '<br><small>started</small>' : ''}</span>
                                <span class="game-teams">${g.homeTeam} <em>vs</em> ${g.awayTeam}<span class="expand-hint">▾ markets</span></span>
                                <span class="game-odds">
                                    <span title="Home">1 <b>${fmt(g.odds.home)}</b></span>
                                    <span title="Draw">X <b>${fmt(g.odds.draw)}</b></span>
                                    <span title="Away">2 <b>${fmt(g.odds.away)}</b></span>
                                    <span title="Over 2.5">O2.5 <b>${fmt(g.odds.over25)}</b></span>
                                    <span title="Both teams to score">GG <b>${fmt(g.odds.gg)}</b></span>
                                </span>
                            </div>`;
                        }).join('')}
                    </div>`;
            }).join('');
            if (!leaguesHtml.trim()) return '';
            const d = new Date(day.date + 'T12:00:00');
            const total = day.leagues.reduce((n, l) => n + l.games.length, 0);
            return `<div class="day-group">${multiDay ? `<div class="day-title">${d.toLocaleDateString([], { weekday: 'long', day: '2-digit', month: 'short' })} <span class="muted">${total} games</span></div>` : ''}${leaguesHtml}</div>`;
        }).join('');

        container.innerHTML = html || `<p class="empty-state">No fixtures${q ? ' match your search' : (hideStarted ? ' still to play in this period' : ' stored for this period yet')}.</p>`;
        const count = document.getElementById('todayCount');
        if (count && todayData) count.textContent = `${shown} of ${todayData.count} games · ${rangeLabel()}`;
    };

    const setRange = (range, from, to) => {
        currentRange = { range, from, to };
        document.querySelectorAll('#rangeChips .chip-btn').forEach(b => b.classList.toggle('active', b.dataset.range === range));
        if (range !== 'custom') { document.getElementById('gamesFrom').value = ''; document.getElementById('gamesTo').value = ''; }
        fetchTodayGames();
    };
    document.querySelectorAll('#rangeChips .chip-btn').forEach(b => b.addEventListener('click', () => setRange(b.dataset.range)));
    const onCustomDates = () => {
        const from = document.getElementById('gamesFrom').value;
        const to = document.getElementById('gamesTo').value;
        if (from) setRange('custom', from, to || from);
    };
    document.getElementById('gamesFrom')?.addEventListener('change', onCustomDates);
    document.getElementById('gamesTo')?.addEventListener('change', onCustomDates);

    const runScout = async (force = false) => {
        const btn = document.getElementById('scanTodayBtn');
        const panel = document.getElementById('scoutResults');
        const list = document.getElementById('scoutPicksContainer');
        btn.disabled = true;
        btn.textContent = '🤖 Scouting…';
        panel.classList.remove('hidden');
        document.getElementById('scoutRangeLabel').textContent = `· ${rangeLabel()}`;
        list.innerHTML = '<p class="empty-state">The AI is reading the slate. This takes 20 to 60 seconds.</p>';
        try {
            const res = await apiFetch('/api/games/scan', { method: 'POST', body: JSON.stringify({ ...currentRange, force }) });
            const data = await res.json();
            if (!res.ok) {
                list.innerHTML = `<p class="empty-state">${data.error || 'Scan failed.'}</p>`;
                return;
            }
            scoutPicks = data.picks || [];
            document.getElementById('scoutOverview').textContent = data.overview || '';
            document.getElementById('scoutMeta').textContent = `${scoutPicks.length} picks · ${data.candidatesConsidered} shortlisted${data.aiUsed === false ? ' · AI offline, score ranking' : ''}${data.cached ? ' · cached' : ''}`;
            renderScoutPicks();
            fetchGlobalPicks(); // scout picks join the global pool
        } catch (e) {
            console.error('Scout error', e);
            list.innerHTML = '<p class="empty-state">Scan failed. Check the server log.</p>';
        } finally {
            btn.disabled = false;
            btn.textContent = '🤖 AI Scout';
        }
    };

    const renderScoutPicks = () => {
        const list = document.getElementById('scoutPicksContainer');
        if (scoutPicks.length === 0) {
            list.innerHTML = '<p class="empty-state">No picks met your settings for this period. Try lowering Min Confidence or allowing more risk in Settings.</p>';
            return;
        }
        list.innerHTML = scoutPicks.map(p => pickCardHtml({ ...p, source: 'scan' })).join('');
    };


    // ---------------- Per-game market catalogue ----------------
    const marketCache = {};
    window.toggleMarkets = async (gameId, rowEl) => {
        const existing = rowEl.nextElementSibling;
        if (existing && existing.classList.contains('market-panel')) { existing.remove(); rowEl.classList.remove('open'); return; }
        document.querySelectorAll('.market-panel').forEach(p => { p.previousElementSibling?.classList.remove('open'); p.remove(); });
        rowEl.classList.add('open');
        const panel = document.createElement('div');
        panel.className = 'market-panel';
        panel.innerHTML = '<p class="muted">Loading markets…</p>';
        rowEl.insertAdjacentElement('afterend', panel);
        try {
            if (!marketCache[gameId]) {
                const res = await apiFetch(`/api/games/${gameId}/markets`);
                if (!res.ok) throw new Error((await res.json()).error || 'Failed');
                const data = await res.json();
                if (!data.pending) marketCache[gameId] = data;
                renderMarketPanel(panel, data, gameId);
                if (data.pending) {
                    for (let attempt = 0; attempt < 5 && panel.isConnected; attempt++) {
                        await new Promise(r => setTimeout(r, 2500));
                        const again = await apiFetch(`/api/games/${gameId}/markets`);
                        if (!again.ok) break;
                        const fresh = await again.json();
                        if (fresh.marketCount > data.marketCount || !fresh.pending) {
                            marketCache[gameId] = fresh;
                            if (panel.isConnected) renderMarketPanel(panel, fresh, gameId, panel.dataset.group);
                            if (!fresh.pending) break;
                        }
                    }
                }
            } else {
                renderMarketPanel(panel, marketCache[gameId], gameId);
            }
        } catch (e) { panel.innerHTML = `<p class="muted">Could not load markets: ${e.message}</p>`; }
    };

    const renderMarketPanel = (panel, data, gameId, activeGroup) => {
        if (!data.groups.length) { panel.innerHTML = `<p class="muted">${data.pending ? 'Fetching this game\'s markets in the background…' : 'No markets stored for this game yet. Press Update Data.'}</p>`; return; }
        const group = data.groups.find(g => g.name === activeGroup) || data.groups[0];
        panel.dataset.group = group.name;
        panel.innerHTML = `
            <div class="market-tabs">
                ${data.groups.map(gr => `<button class="market-tab ${gr.name === group.name ? 'active' : ''}" data-group="${gr.name}">${gr.name} <span class="muted">${gr.markets.length}</span></button>`).join('')}
                <span class="muted" style="margin-left:auto">${data.marketCount} markets${data.pending ? ' · fetching full catalogue…' : ''}</span>
            </div>
            <div class="market-grid">
                ${group.markets.map(m => `
                    <div class="market-card">
                        <div class="market-name">${m.marketName}${m.specifier ? ' ' + m.specifier.replace(/^(total|hcp)=/, '') : ''}</div>
                        ${m.outcomes.map(o => `
                            <div class="outcome-row ${o.probability >= 0.7 ? 'strong' : ''}" title="Book this selection" onclick="event.stopPropagation(); bookGame('${gameId}', '${m.marketId}', '${o.outcomeId}', '${m.specifier || ''}')">
                                <span>${o.name}</span>
                                <span class="oc-prob">${Math.round(o.probability * 100)}%</span>
                                <span class="oc-odds">${o.odds.toFixed(2)}</span>
                            </div>`).join('')}
                    </div>`).join('')}
            </div>`;
        panel.querySelectorAll('.market-tab').forEach(t => t.addEventListener('click', (e) => { e.stopPropagation(); renderMarketPanel(panel, data, gameId, t.dataset.group); }));
        panel.addEventListener('click', e => e.stopPropagation());
    };

    // ---------------- Home overview ----------------
    const loadOverview = async () => {
        const grid = document.getElementById('overviewGrid');
        if (!grid) return;
        try {
            const res = await apiFetch('/api/overview');
            if (!res.ok) return;
            const o = await res.json();
            const r = o.refresh || {};
            applyUpdateStatus(r);
            if (r.updating && !updatePoll) updatePoll = setInterval(pollUpdate, 3000);
            const updated = r.lastSuccessAt ? `saved ${new Date(r.lastSuccessAt).toLocaleDateString([], { day: '2-digit', month: 'short' })}` : (r.updating ? 'first fetch running…' : 'not fetched yet');
            grid.innerHTML = [
                ['Games today', o.todayGames, `${o.weekGames} in the next 7 days`],
                ['Upcoming games', o.upcomingGames, `${o.horizonDays}-day horizon · ${updated}`],
                ['Outcomes tracked', o.outcomesStored.toLocaleString(), `${o.marketsTracked} markets`],
                ['AI picks live', o.aiPicksLive, `${o.scans} scouts run · ${o.slipsStored.toLocaleString()} slips built`],
            ].map(([k, v, sub]) => `<div class="overview-card"><span class="ov-label">${k}</span><span class="ov-value">${v}</span><span class="ov-sub">${sub}</span></div>`).join('');
        } catch (e) { /* leave skeletons */ }
    };

    document.getElementById('scanTodayBtn')?.addEventListener('click', () => runScout(false));
    document.getElementById('rescanBtn')?.addEventListener('click', () => runScout(true));
    document.getElementById('todayFilter')?.addEventListener('input', renderTodayGames);
    document.getElementById('hideStarted')?.addEventListener('change', renderTodayGames);
    document.getElementById('majorOnly')?.addEventListener('change', () => fetchTodayGames());
    document.getElementById('bookScoutBtn')?.addEventListener('click', () => bookPickList(scoutPicks, 'scout picks'));

    const handleBooking = async (selections) => {
        if (selections.length === 0) return;
        
        try {
            loader.classList.remove('hidden');
            const response = await apiFetch('/api/book', {
                method: 'POST',
                body: JSON.stringify({ selections })
            });

            const result = await response.json();
            if (result.shareCode) {
                // Show Success Modal instead of Alert
                bookingCodeSpan.textContent = result.shareCode;
                
                // Show warning if games were dropped
                const warningEl = document.getElementById('bookingWarning');
                if (result.droppedCount > 0) {
                    warningEl.textContent = `⚠️ Note: ${result.droppedCount} unavailable game(s) were automatically removed from this code.`;
                    warningEl.classList.remove('hidden');
                } else {
                    warningEl.classList.add('hidden');
                }

                viewOnSportyBtn.onclick = () => window.open(result.shareURL, '_blank');
                copyCodeBtn.onclick = () => {
                    navigator.clipboard.writeText(result.shareCode);
                    copyCodeBtn.textContent = '✅';
                    setTimeout(() => copyCodeBtn.textContent = '📋', 2000);
                };
                bookingModal.classList.remove('hidden');
            } else {
                showStatusModal('Booking Failed', result.error || 'Unknown error', 'error');
            }
        } catch (error) {
            console.error('Booking error:', error);
            if (error.message !== 'Unauthorized') {
                showStatusModal('Booking Error', 'Check console for details', 'error');
            }
        } finally {
            loader.classList.add('hidden');
        }
    };

    // Initial state: runs last, after every function above is defined.
    updateAuthState();
    fetchGlobalPicks();
    restoreSession();
    loadOverview();
    const initial = (location.hash || '').replace('#', '');
    if (initial.startsWith('analyze=')) { targetAnalysisCode.value = decodeURIComponent(initial.slice(8)); showView('home'); runAnalysis(); }
    else showView(views[initial] ? initial : 'home');
    window.addEventListener('hashchange', () => { const v = location.hash.replace('#', ''); if (views[v]) showView(v); });
});
