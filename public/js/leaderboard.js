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
    let leaderboardList = [];
    let unavailable = false;
    try { leaderboardList = await getLeaderboard(); } catch { unavailable = true; }

    const playerName = user ? user.name : 'Penjelajah Satwa';
    
    const playerPoints = user?.exploration?.questPoints ?? 0;
    const exp = user?.exploration || {};

    const scannedKeys = exp.completionReason === 'all_animals_completed'
      ? (exp.questAnimals || [])
      : exp.gameMode === 'quest'
        ? (exp.completedAnimals || [])
        : (exp.questCompletedAnimals || []);

    const index = leaderboardList.findIndex(item => String(item.id) === String(user?.id));
    const rank = index < 0 ? 'Belum tercatat' : `Peringkat #${index+1}`;

    this.containerElement.innerHTML = `
      <div class="leaderboard-container animate-fade-in">
        <!-- Player Overview Hero Card -->
        <div class="player-hero-banner glass-panel">
          <div class="player-trophy-avatar">${esc(user?.avatar || '🏆')}</div>
          <div class="player-details">
            <h2>${esc(playerName)} <span class="player-age-sub"></span></h2>
            <p class="player-badge-rank">${rank} • Penjelajah Web AR Satwa</p>
          </div>
          <div class="player-score-stat">
            <span class="stat-title">Total Poin Edukasi</span>
            <span class="stat-digits">${playerPoints}</span>
            <span class="stat-unit">/ 60 PTS</span>
          </div>
        </div>

        <!-- Koleksi Target Satwa AR -->
        <div class="glass-panel">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; gap: 10px; flex-wrap: wrap;">
            <h3 class="section-card-title">Target Quest</h3>
            <span class="badges-counter-pill">
              ${scannedKeys.length} / ${3} Dikuasai
            </span>
          </div>
          <p style="font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 14px;">
            Selesaikan tiga target sesuai urutan.
          </p>

          <div class="badges-showcase-grid">
            ${(user?.exploration?.questAnimals || [])
              .map((key) => {
                const animal = ANIMALS[key];
                const isUnlocked = scannedKeys.includes(key);
                return `
                  <div class="badge-card ${isUnlocked ? 'unlocked' : 'locked'}">
                    <div class="badge-emblem">${esc(animal?.icon || "🐾")}</div>
                    <div class="badge-title">${esc(animal?.name || key)}</div>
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
                <th>Durasi</th>
                <th>Satwa Selesai</th>
                <th>Skor / 100</th>
              </tr>
            </thead>
            <tbody>
              ${leaderboardList.length ? "" : `<tr><td colspan="5">${unavailable ? "Leaderboard belum tersedia. Coba lagi nanti." : "Belum ada hasil Quest."}</td></tr>`}
              ${leaderboardList
                .map(
                  (entry, idx) => `
                  <tr class="${user && String(entry.id) === String(user.id) ? 'me' : ''}">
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
                    <td>${esc(entry.durationSeconds ?? '-')} s</td>
                    <td class="tbl-animal-col">${esc(entry.completedCount)} / 3</td>
                    <td class="tbl-score-col">${esc(entry.score)}</td>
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
