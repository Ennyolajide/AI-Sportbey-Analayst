document.addEventListener('DOMContentLoaded', () => {
    const shareCodeInput = document.getElementById('shareCodeInput');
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

    let currentData = null;

    // Toggle Settings
    settingsBtn.addEventListener('click', () => settingsPanel.classList.toggle('hidden'));
    closeSettings.addEventListener('click', () => settingsPanel.classList.add('hidden'));

    // Update Min Odds Display
    minOddsInput.addEventListener('input', (e) => {
        minOddsVal.textContent = e.target.value;
        if (currentData) renderResults(currentData);
    });

    maxRiskSelect.addEventListener('change', () => {
        if (currentData) renderResults(currentData);
    });

    marketFilterSelect.addEventListener('change', () => {
        if (currentData) renderResults(currentData);
    });

    // Refresh Global Picks
    const fetchGlobalPicks = async () => {
        try {
            const response = await fetch('/api/top-picks');
            const picks = await response.json();
            renderGlobalPicks(picks);
        } catch (error) {
            console.error('Failed to fetch global picks', error);
        }
    };

    const renderGlobalPicks = (picks) => {
        if (picks.length === 0) {
            globalPicksContainer.innerHTML = '<p class="empty-state">Scan codes to discover global picks.</p>';
            return;
        }

        globalPicksContainer.innerHTML = picks.map(p => `
            <div class="pick-item">
                <div class="pick-header">
                    <div class="pick-teams">${p.homeTeam} vs ${p.awayTeam}</div>
                    <div class="pick-prob">${Math.round(p.probability * 100)}% Match</div>
                </div>
                <div class="pick-details">
                    <div class="pick-market">${p.marketName}: <span style="color:var(--accent-primary)">${p.outcomeName}</span></div>
                    <div class="pick-odds">${p.odds}</div>
                </div>
            </div>
        `).join('');
    };

    refreshGlobalBtn.addEventListener('click', fetchGlobalPicks);

    const runAnalysis = async () => {
        const code = shareCodeInput.value.trim().toUpperCase();
        if (!code) return;

        loader.classList.remove('hidden');
        welcomeScreen.classList.add('hidden');

        try {
            const response = await fetch(`/analyze/${code}`);
            if (!response.ok) throw new Error('Analysis failed.');
            currentData = await response.json();
            renderResults(currentData);
            fetchGlobalPicks(); // Update global wall after new scan
        } catch (error) {
            console.error(error);
            alert('Analysis Error: Could not reach SportyBet or Gemini. Check server logs.');
            welcomeScreen.classList.remove('hidden');
        } finally {
            loader.classList.add('hidden');
        }
    };

    const renderResults = (data) => {
        resultsScreen.classList.remove('hidden');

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

        // Render Matches Table (Mini Table in Summary)
        matchesBody.innerHTML = filteredMatches.map(m => `
            <tr>
                <td>
                    <span class="team-name">${m.homeTeam}</span>
                    <span class="away-team">vs ${m.awayTeam}</span>
                </td>
                <td style="color: var(--accent-primary)">${m.outcomeName}</td>
                <td style="font-weight: 700">${m.odds}</td>
            </tr>
        `).join('');

        // Risk Meter Calculation
        const reportText = data.riskReport.toLowerCase();
        let riskScore = 20; // Low
        if (reportText.includes('risk level: high') || reportText.includes('highly suspicious')) {
            riskScore = 90;
        } else if (reportText.includes('risk level: medium')) {
            riskScore = 60;
        }
        riskMeterFill.style.width = `${riskScore}%`;

        // Generate Slip-Specific AI Picks (List)
        const sortedPicks = [...filteredMatches]
            .filter(m => m.probability >= 0.75) // Only recommend solid picks
            .sort((a, b) => b.probability - a.probability)
            .slice(0, 5); // Show top 5

        if (sortedPicks.length > 0) {
            aiSuggestion.innerHTML = sortedPicks.map(p => `
                <div class="pick-item">
                    <div class="pick-header">
                        <div class="pick-teams">${p.homeTeam} vs ${p.awayTeam}</div>
                        <div class="pick-prob">${Math.round(p.probability * 100)}%</div>
                    </div>
                    <div class="pick-details">
                        <div class="pick-market">${p.outcomeName}</div>
                        <div class="pick-odds">@ ${p.odds}</div>
                    </div>
                </div>
            `).join('');
        } else {
            aiSuggestion.innerHTML = "<p class='empty-state'>No high-confidence picks match your current filters.</p>";
        }
    };

    // Tab Switching Logic
    const initTabs = () => {
        const tabBtns = document.querySelectorAll('.tab-btn');
        const tabPanes = document.querySelectorAll('.tab-pane');

        tabBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const tabId = btn.getAttribute('data-tab');

                // Update UI
                tabBtns.forEach(b => b.classList.remove('active'));
                tabPanes.forEach(p => p.classList.remove('active'));

                btn.classList.add('active');
                document.getElementById(tabId).classList.add('active');

                // Auto-refresh global picks if switching to that tab
                if (tabId === 'global-picks') {
                    fetchGlobalPicks();
                }
            });
        });
    };

    initTabs();

    // Refresh global picks when button clicked
    document.getElementById('refreshGlobalPicks').addEventListener('click', fetchGlobalPicks);

    // Initial load
    fetchGlobalPicks();

    analyzeBtn.addEventListener('click', runAnalysis);
    shareCodeInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') runAnalysis();
    });
});
