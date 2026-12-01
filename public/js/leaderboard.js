/**
 * Dashboard & Leaderboard Management
 * Displays Player Profile, 6 Badges Showcase, Top Ranking, and "Scan Hewan Lagi"
 */

import { getCurrentUser, getLeaderboard } from './db.js';
import { ANIMALS } from './animals_data.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export class LeaderboardManager {
  constructor(options = {}) {
    this.containerElement = options.containerElement;
    this.onScanAgain = options.onScanAgain || (() => {});
  }

  async render() {
    if (!this.containerElement) return;

    const user = await getCurrentUser();
    const leaderboardList = await getLeaderboard();

    const playerName = user ? user.name : 'Penjelajah Satwa';
    const playerAge = user ? user.age : 15;
    const playerPoints = user ? user.totalPoints : 0;
    const scannedKeys = user && user.scannedAnimals ? user.scannedAnimals : [];

    let rank = 1;
    for (const item of leaderboardList) {
      if (item.score > playerPoints) rank++;
    }

    this.containerElement.innerHTML = `
      <div class="leaderboard-container animate-fade-in">
        <!-- Player Overview Hero Card -->
        <div class="player-hero-banner glass-panel">
          <div class="player-trophy-avatar">${esc(user?.avatar || '🏆')}</div>
          <div class="player-details">
            <h2>${esc(playerName)} <span class="player-age-sub">(${esc(playerAge)} Th)</span></h2>
            <p class="player-badge-rank">Peringkat #${rank} • Penjelajah Web AR Satwa</p>
          </div>
          <div class="player-score-stat">
            <span class="stat-title">Total Poin Edukasi</span>
            <span class="stat-digits">${playerPoints}</span>
            <span class="stat-unit">/ 160 PTS</span>
          </div>
        </div>

        <!-- Koleksi 6 Lencana Satwa AR -->
        <div class="glass-panel">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 10px; flex-wrap: wrap;">
            <h3 class="section-card-title">Koleksi Lencana Satwa AR</h3>
            <span class="badges-counter-pill">
              ${scannedKeys.length} / ${Object.keys(ANIMALS).length} Dikuasai
            </span>
          </div>
          <p style="font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 14px;">
            Pindai seluruh spesies untuk melengkapi medali biologi satwa nusantara.
          </p>

          <div class="badges-showcase-grid">
            ${Object.keys(ANIMALS)
              .map((key) => {
                const animal = ANIMALS[key];
                const isUnlocked = scannedKeys.includes(key);
                return `
                  <div class="badge-card ${isUnlocked ? 'unlocked' : 'locked'}">
                    <div class="badge-emblem">${animal.icon}</div>
                    <div class="badge-title">${animal.name}</div>
                    <div class="badge-status-tag">${isUnlocked ? 'Dikuasai ✓' : 'Terkunci 🔒'}</div>
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>

        <!-- Leaderboard Table -->
        <div class="glass-panel table-glass-card">
          <h3 class="section-card-title" style="margin-bottom: 14px;">
            Papan Peringkat Penjelajah Satwa Terbaik
          </h3>
          <table class="leaderboard-tbl">
            <thead>
              <tr>
                <th>Peringkat</th>
                <th>Nama Pemain</th>
                <th>Umur</th>
                <th>Satwa Terakhir</th>
                <th>Total Poin</th>
              </tr>
            </thead>
            <tbody>
              ${leaderboardList
                .map(
                  (entry, idx) => `
                  <tr class="${user && entry.name === user.name ? 'me' : ''}">
                    <td>
                      ${
                        idx === 0
                          ? '<span class="rank-gold">🥇 Juara 1</span>'
                          : idx === 1
                          ? '<span class="rank-silver">🥈 Juara 2</span>'
                          : idx === 2
                          ? '<span class="rank-bronze">🥉 Juara 3</span>'
                          : `#${idx + 1}`
                      }
                    </td>
                    <td><strong>${esc(entry.name)}</strong></td>
                    <td>${entry.age || '-'} th</td>
                    <td class="tbl-animal-col">${esc(ANIMALS[entry.animalName]?.name || entry.animalName || '-')}</td>
                    <td class="tbl-score-col">${entry.score} pts</td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <!-- Action: Scan Hewan Lagi -->
        <div style="text-align: center; margin-top: 8px;">
          <button id="btn-scan-again" class="btn-primary btn-large animate-pulse">
            Scan Satwa Lainnya 🔄
          </button>
        </div>
      </div>
    `;

    const btnScanAgain = this.containerElement.querySelector('#btn-scan-again');
    if (btnScanAgain) {
      btnScanAgain.addEventListener('click', () => {
        this.onScanAgain();
      });
    }
  }
}
