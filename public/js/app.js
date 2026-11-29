/**
 * Main Application Orchestrator
 * Controls Welcome Screen, Auth (Login / Daftar / Google / Logout),
 * Keras Scanner, 3D AR Companion, Quiz, and Leaderboard.
 */

import {
  getCurrentUser,
  loginWithNesaMate,
  logoutUser
} from './db.js';
import { ANIMALS } from './animals_data.js';
import { KerasDetector } from './keras_detector.js';
import { ARCompanionManager } from './ar_companion.js';
import { QuizManager } from './quiz_manager.js';
import { LeaderboardManager } from './leaderboard.js';
import { ParticleBackground } from './particles.js';
import { sounds } from './audio_fx.js';

class App {
  constructor() {
    this.currentPage = 'welcome';
    this.activeAnimalKey = 'rusa_tutul';

    // Subsystem Managers
    this.scannerDetector = null;
    this.arManager = null;
    this.quizManager = null;
    this.leaderboardManager = null;
    this.particleBg = null;
  }

  async init() {
    this.particleBg = new ParticleBackground('bg-canvas');

    this.bindDomElements();
    this.setupSubsystems();
    this.bindGlobalEvents();
    window.addEventListener('animora-session-expired', () => {
      this.updateNavbarUser(null);
      this.showPage('auth');
      this.showAuthAlert('Sesi berakhir. Buka kembali Pos 5 melalui NesaMate.');
    });
    this.showPage('welcome');
    let user = null;
    const token = window.__animoraEntryToken;
    delete window.__animoraEntryToken;
    try {
      if (token !== undefined) {
        await loginWithNesaMate(token);
      }
      user = await getCurrentUser();
      if (token !== undefined && !user) throw new Error('Sesi tidak berhasil dibuat. Buka kembali Pos 5.');
    } catch (err) {
      if (token !== undefined) { try { await logoutUser(); } catch { /* server unavailable */ } }
      this.showAuthAlert(err.message || 'Gagal masuk melalui NesaMate.');
    }
    this.initialUser = user;
    this.updateNavbarUser(user);
    this.runLoadingSequence();
  }

  runLoadingSequence() {
    const phases = [
      { pct: 25, text: 'Menyiapkan ruang Web AR...', delay: 220 },
      { pct: 60, text: 'Memeriksa koneksi AI server...', delay: 780 },
      { pct: 88, text: 'Menyiapkan autentikasi & database...', delay: 1400 },
      { pct: 100, text: 'Siap! Membuka ANIMORA...', delay: 1950 }
    ];

    phases.forEach((p) => {
      setTimeout(() => {
        if (this.loadingProgressBar) {
          this.loadingProgressBar.style.width = `${p.pct}%`;
        }
        if (this.loadingStatusText) {
          this.loadingStatusText.textContent = p.text;
        }
        if (this.loadingPercent) {
          this.loadingPercent.textContent = `${p.pct}%`;
        }
      }, p.delay);
    });

    setTimeout(() => {
      this.showPage(this.initialUser ? 'instructions' : 'auth');
    }, 2300);
  }

  bindDomElements() {
    this.appHeader = document.getElementById('app-header');

    this.pages = {
      welcome: document.getElementById('page-welcome'),
      auth: document.getElementById('page-auth'),
      instructions: document.getElementById('page-instructions'),
      scanner: document.getElementById('page-scanner'),
      ar: document.getElementById('page-ar'),
      quiz: document.getElementById('page-quiz'),
      leaderboard: document.getElementById('page-leaderboard')
    };

    // Navbar Elements
    this.navLogoHome = document.getElementById('nav-logo-home');
    this.navUserBadge = document.getElementById('nav-user-badge');
    this.navPointsBadge = document.getElementById('nav-points-badge');
    this.btnNavAuth = document.getElementById('btn-nav-auth');
    this.btnLogout = document.getElementById('btn-logout');

    // Loading Screen Elements
    this.loadingProgressBar = document.getElementById('loading-progress-bar');
    this.loadingStatusText = document.getElementById('loading-status-text');
    this.loadingPercent = document.getElementById('loading-percent');

    this.authAlert = document.getElementById('auth-alert');
    this.navAdminLink = document.getElementById('nav-admin-link');

    // Instructions Elements
    this.btnStartGame = document.getElementById('btn-start-game');

    // Scanner Elements
    this.scannerViewport = document.getElementById('scanner-viewport');
    this.scannerVideo = document.getElementById('scanner-video');
    this.scannerCanvas = document.getElementById('scanner-canvas');
    this.btnZoomIn = document.getElementById('btn-zoom-in');
    this.btnZoomOut = document.getElementById('btn-zoom-out');
    this.btnZoomReset = document.getElementById('btn-zoom-reset');
    this.btnToggleCamera = document.getElementById('btn-toggle-camera');
    this.btnScanCapture = document.getElementById('btn-scan-capture');
    this.btnScannerFullscreen = document.getElementById('btn-scanner-fullscreen');
    this.btnScannerFsOverlay = document.getElementById('btn-scanner-fs-overlay');
    this.fileUploadInput = document.getElementById('file-upload-input');
    this.btnUploadPhoto = document.getElementById('btn-upload-photo');
    this.zoomIndicator = document.getElementById('zoom-indicator');
    this.detectionStatusPill = document.getElementById('detection-status-pill');
    this.kerasModelBadge = document.getElementById('keras-model-badge');
    this.kerasModelDetail = document.getElementById('keras-model-detail');
    this.scannerHudTelemetry = document.getElementById('scanner-hud-telemetry');

    // Animal Fact Dossier Modal
    this.animalFactCard = document.getElementById('animal-fact-card');
    this.factTitle = document.getElementById('fact-title');
    this.factLatin = document.getElementById('fact-latin');
    this.factClassification = document.getElementById('fact-classification');
    this.factHabitat = document.getElementById('fact-habitat');
    this.factDiet = document.getElementById('fact-diet');
    this.factTraits = document.getElementById('fact-traits');
    this.factReproduction = document.getElementById('fact-reproduction');
    this.factUnique = document.getElementById('fact-unique');
    this.btnView3D = document.getElementById('btn-view-3d');
    this.btnCloseModal = document.getElementById('btn-close-modal');

    // AR Companion Elements
    this.arVideo = document.getElementById('ar-video');
    this.arCanvas = document.getElementById('ar-canvas');
    this.arContainer = document.getElementById('ar-container');
    this.arScaleBadge = document.getElementById('ar-scale-badge');
    this.btnArFsOverlay = document.getElementById('btn-ar-fs-overlay');
    this.btnToggleCompanionSide = document.getElementById('btn-toggle-companion-side');
    this.btnResetCompanion = document.getElementById('btn-reset-companion');
    this.btnGoToQuiz = document.getElementById('btn-go-to-quiz');
    this.arSpeciesTitle = document.getElementById('ar-species-title');

    // Containers
    this.quizContainer = document.getElementById('quiz-container');
    this.leaderboardContainer = document.getElementById('leaderboard-container');
    this.samplePillsContainer = document.getElementById('sample-pills-container');
  }

  setupSubsystems() {
    this.scannerDetector = new KerasDetector({
      videoElement: this.scannerVideo,
      overlayCanvas: this.scannerCanvas,
      onAnimalDetected: (detection) => {
        this.onAnimalScanned(detection);
      },
      onModelStatusChange: (status) => {
        this.updateScannerStatusUI(status);
      }
    });

    this.arManager = new ARCompanionManager({
      videoElement: this.arVideo,
      canvasElement: this.arCanvas,
      containerElement: this.arContainer,
      onScaleChange: (scale) => {
        if (this.arScaleBadge) {
          this.arScaleBadge.textContent = `${scale.toFixed(1)}x`;
        }
      }
    });

    this.quizManager = new QuizManager({
      containerElement: this.quizContainer,
      onQuizComplete: (results) => {
        this.onQuizFinished(results);
      }
    });

    this.leaderboardManager = new LeaderboardManager({
      containerElement: this.leaderboardContainer,
      onScanAgain: () => {
        sounds.playClick();
        this.showPage('scanner');
      }
    });
  }

  updateScannerStatusUI(status) {
    if (!status) return;
    if (this.kerasModelBadge) {
      this.kerasModelBadge.textContent = `🧠 ${status.label}`;
      if (status.mode === 'standby') {
        this.kerasModelBadge.classList.add('standby');
      } else {
        this.kerasModelBadge.classList.remove('standby');
      }
    }
    if (this.kerasModelDetail) {
      this.kerasModelDetail.textContent = status.detail || '';
    }
    if (this.scannerHudTelemetry) {
      this.scannerHudTelemetry.textContent = `${status.label} • MEDIAPIPE GUARD`;
    }
  }

  bindGlobalEvents() {
    // Logo click -> Auth (or instructions if logged in)
    if (this.navLogoHome) {
      this.navLogoHome.addEventListener('click', async () => {
        sounds.playClick();
        const user = await getCurrentUser();
        this.showPage(user ? 'instructions' : 'auth');
      });
    }

    // Navbar Auth / Logout
    if (this.btnNavAuth) {
      this.btnNavAuth.addEventListener('click', () => {
        sounds.playClick();
          this.showPage('auth');
      });
    }

    if (this.btnLogout) {
      this.btnLogout.addEventListener('click', async () => {
        sounds.playClick();
        try { await logoutUser(); } catch(e) { alert(e.message); return; }
        this.updateNavbarUser(null);
          this.showPage('auth');
      });
    }

    // Instructions -> Scanner
    this.btnStartGame.addEventListener('click', () => {
      sounds.playClick();
      this.showPage('scanner');
    });

    // Scanner Zoom Controls
    this.btnZoomIn.addEventListener('click', () => {
      sounds.playClick();
      this.scannerDetector.zoomIn();
      this.updateZoomDisplay();
    });

    this.btnZoomOut.addEventListener('click', () => {
      sounds.playClick();
      this.scannerDetector.zoomOut();
      this.updateZoomDisplay();
    });

    this.btnZoomReset.addEventListener('click', () => {
      sounds.playClick();
      this.scannerDetector.resetZoom();
      this.updateZoomDisplay();
    });

    if (this.btnScanCapture) {
      this.btnScanCapture.addEventListener('click', () => {
        sounds.playClick();
        this.scannerDetector.instantLockCurrentTarget();
      });
    }

    this.btnToggleCamera.addEventListener('click', async () => {
      sounds.playClick();
      if (!this.scannerDetector.uploading) await this.scannerDetector.toggleCamera();
    });

    const toggleElementFullscreen = (el, onToggleCallback) => {
      sounds.playClick();
      const isPseudoFs = el?.classList.contains('is-fullscreen-mode');
      const isNativeFs = document.fullscreenElement === el;

      if (isNativeFs) {
        document.exitFullscreen?.();
      } else if (isPseudoFs) {
        el.classList.remove('is-fullscreen-mode');
        onToggleCallback?.(false);
      } else if (el?.requestFullscreen) {
        el.requestFullscreen().catch(() => {
          el.classList.add('is-fullscreen-mode');
          onToggleCallback?.(true);
        });
      } else if (el) {
        el.classList.add('is-fullscreen-mode');
        onToggleCallback?.(true);
      }
    };

    const syncScannerFsLabels = (active) => {
      if (this.btnScannerFullscreen) {
        this.btnScannerFullscreen.textContent = active ? '✕ Keluar Fullscreen' : '⛶ Fullscreen';
      }
      if (this.btnScannerFsOverlay) {
        this.btnScannerFsOverlay.textContent = active ? '✕' : '⛶';
      }
    };

    this.btnScannerFullscreen?.addEventListener('click', () => {
      toggleElementFullscreen(this.scannerViewport, syncScannerFsLabels);
    });
    this.btnScannerFsOverlay?.addEventListener('click', () => {
      toggleElementFullscreen(this.scannerViewport, syncScannerFsLabels);
    });

    this.btnArFsOverlay?.addEventListener('click', () => {
      toggleElementFullscreen(this.arContainer, (active) => {
        if (this.btnArFsOverlay) {
          this.btnArFsOverlay.textContent = active ? '✕' : '⛶';
        }
        setTimeout(() => this.arManager?.onResize(), 80);
      });
    });

    document.addEventListener('fullscreenchange', () => {
      syncScannerFsLabels(document.fullscreenElement === this.scannerViewport);
      if (this.btnArFsOverlay) {
        this.btnArFsOverlay.textContent = document.fullscreenElement === this.arContainer ? '✕' : '⛶';
      }
      setTimeout(() => this.arManager?.onResize(), 80);
    });

    this.btnResetCompanion?.addEventListener('click', () => {
      sounds.playClick();
      this.arManager.resetTransform();
    });

    this.btnUploadPhoto.addEventListener('click', () => {
      sounds.playClick();
      this.fileUploadInput.click();
    });

    this.fileUploadInput.addEventListener('change', async (e) => {
      if (e.target.files && e.target.files[0]) {
        const file = e.target.files[0];
        e.target.value = "";
        if (this.scannerDetector.uploading) return;
        this.btnUploadPhoto.disabled = true;
        this.btnToggleCamera.disabled = true;
        try {
          await this.scannerDetector.scanUploadedFile(file);
        } finally {
          this.btnUploadPhoto.disabled = false;
          this.btnToggleCamera.disabled = false;
        }
      }
    });

    if (this.samplePillsContainer) {
      this.samplePillsContainer.querySelectorAll('.sample-card-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          sounds.playScanLock();
          const key = btn.dataset.animal;
          if (key && ANIMALS[key]) {
            this.scannerDetector.simulateScanAnimal(key);
          }
        });
      });
    }

    this.btnCloseModal.addEventListener('click', () => {
      sounds.playClick();
      this.animalFactCard.classList.add('hidden');
      if (this.currentPage === 'scanner') {
        this.scannerDetector.resumeScanning();
      }
    });

    this.btnView3D.addEventListener('click', () => {
      sounds.playSuccess();
      this.animalFactCard.classList.add('hidden');
      this.showPage('ar');
    });

    this.btnToggleCompanionSide.addEventListener('click', () => {
      sounds.playClick();
      const side = this.arManager.toggleSide();
      this.btnToggleCompanionSide.innerHTML =
        side === 'right' ? 'Pindah ke Kiri ◀' : 'Pindah ke Kanan ▶';
    });

    this.btnGoToQuiz.addEventListener('click', () => {
      sounds.playClick();
      this.showPage('quiz');
    });
  }

  showAuthAlert(msg, type = 'error') {
    if (!this.authAlert) return;
    this.authAlert.textContent = msg;
    this.authAlert.className = `auth-alert ${type}`;
    this.authAlert.classList.remove('hidden');
  }

  hideAuthAlert() {
    this.authAlert?.classList.add('hidden');
  }

  updateZoomDisplay() {
    if (this.zoomIndicator && this.scannerDetector) {
      this.zoomIndicator.textContent = `${this.scannerDetector.zoomLevel.toFixed(1)}x`;
    }
  }

  updateNavbarUser(user) {
    if (this.navAdminLink) this.navAdminLink.hidden = user?.role !== 'admin';
    if (user && user.name) {
      if (this.navUserBadge) {
        this.navUserBadge.textContent = `${user.avatar || '👤'} ${user.name}`;
      }
      if (this.navPointsBadge) {
        this.navPointsBadge.textContent = `⭐ ${user.totalPoints || 0} Poin`;
      }
      this.btnNavAuth?.classList.add('hidden');
      this.btnLogout?.classList.remove('hidden');
    } else {
      if (this.navUserBadge) {
        this.navUserBadge.textContent = '👤 Tamu Penjelajah';
      }
      if (this.navPointsBadge) {
        this.navPointsBadge.textContent = '⭐ 0 Poin';
      }
      this.btnNavAuth?.classList.remove('hidden');
      this.btnLogout?.classList.add('hidden');
    }
  }

  onAnimalScanned(detection) {
    if (!detection) return;

    if (detection.uploadStatus) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.textContent = detection.uploadStatus;
        this.detectionStatusPill.style.borderColor = '#b45309';
        this.detectionStatusPill.style.color = '#78350f';
      }
      return;
    }

    if (detection.modelError) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.textContent = `⚠️ ${detection.modelError}`;
        this.detectionStatusPill.style.borderColor = '#dc2626';
        this.detectionStatusPill.style.color = '#991b1b';
      }
      return;
    }

    if (detection.isHuman) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.innerHTML = `👤 <strong>Manusia (Person)</strong> Terdeteksi (${Math.round(
          detection.confidence * 100
        )}%) — Arahkan ke hewan!`;
        this.detectionStatusPill.style.borderColor = '#b45309';
        this.detectionStatusPill.style.color = '#78350f';
      }
      return;
    }

    if (detection.lowConfidence) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.innerHTML = `⚠️ <strong>Keyakinan rendah (${Math.round(
          (detection.confidence || 0) * 100
        )}%)</strong> — Minimal 80% untuk mengunci hasil. Coba foto yang lebih jelas!`;
        this.detectionStatusPill.style.borderColor = '#b45309';
        this.detectionStatusPill.style.color = '#78350f';
      }
      return;
    }

    if (detection.searching || detection.noObject) {
      if (this.detectionStatusPill) {
        if (detection.loadingModel) {
          this.detectionStatusPill.innerHTML = `⏳ Memuat model YOLOv8n & EfficientNetB0...`;
          this.detectionStatusPill.style.borderColor = '#416644';
          this.detectionStatusPill.style.color = '#2C482E';
        } else {
          this.detectionStatusPill.innerHTML = `🚫 <strong>Tidak ada hewan terdeteksi</strong> — Arahkan kamera ke satwa!`;
          this.detectionStatusPill.style.borderColor = '#677A69';
          this.detectionStatusPill.style.color = '#485C4A';
        }
      }
      return;
    }

    if (detection.scanning) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.innerHTML = `🎯 YOLOv8n mendeteksi objek → <strong>EfficientNetB0 menganalisis...</strong> (${detection.validCount || 0}/4 konsisten, tahan posisi!)`;
        this.detectionStatusPill.style.borderColor = '#416644';
        this.detectionStatusPill.style.color = '#2C482E';
      }
      return;
    }

    sounds.playScanLock();
    this.activeAnimalKey = detection.key;
    const animal = ANIMALS[detection.key];
    if (!animal) return;

    if (this.detectionStatusPill) {
      this.detectionStatusPill.innerHTML = `✨ <strong>${animal.name}</strong> Terdeteksi (${Math.round(
        detection.confidence * 100
      )}%)`;
      this.detectionStatusPill.style.borderColor = '#416644';
      this.detectionStatusPill.style.color = '#1E3120';
      this.detectionStatusPill.classList.add('highlight-pulse');
    }

    this.factTitle.textContent = `${animal.icon} ${animal.name}`;
    this.factLatin.textContent = animal.latin;
    this.factClassification.textContent = animal.classification;
    this.factHabitat.textContent = animal.habitat;
    this.factDiet.textContent = `${animal.dietType} — ${animal.diet}`;
    this.factTraits.textContent = animal.physicalTraits;
    this.factReproduction.textContent = animal.reproduction;
    this.factUnique.textContent = animal.funFact;

    this.animalFactCard.classList.remove('hidden');
  }

  async onQuizFinished(results) {
    sounds.playSuccess();
    const user = await getCurrentUser();
    this.updateNavbarUser(user);
    this.showPage('leaderboard');
  }

  async showPage(pageName) {
    if (!['welcome','auth'].includes(pageName) && !await getCurrentUser()) {pageName='auth';this.updateNavbarUser(null);}
    this.currentPage = pageName;
    if (pageName === 'auth') this.animalFactCard?.classList.add('hidden');

    // Hide header during splash loading screen, show on all other pages
    if (this.appHeader) {
      if (pageName === 'welcome') {
        this.appHeader.classList.add('page-hidden');
      } else {
        this.appHeader.classList.remove('page-hidden');
      }
    }

    Object.keys(this.pages).forEach((key) => {
      if (this.pages[key]) {
        this.pages[key].classList.add('page-hidden');
      }
    });

    if (pageName !== 'scanner') {
      this.scannerDetector.stopCamera();
    }
    if (pageName !== 'ar') {
      this.arManager.stop();
    }

    const dest = this.pages[pageName];
    if (dest) {
      dest.classList.remove('page-hidden');
      dest.classList.add('animate-fade-in');
    }

    if (pageName === 'scanner') {
      await this.scannerDetector.startCamera();
      this.updateZoomDisplay();
    } else if (pageName === 'ar') {
      if (this.arSpeciesTitle) {
        const animal = ANIMALS[this.activeAnimalKey] || {};
        this.arSpeciesTitle.textContent = `3D Companion: ${animal.name || 'Satwa'}`;
      }
      await this.arManager.init();
      await this.arManager.start(this.activeAnimalKey);
    } else if (pageName === 'quiz') {
      await this.quizManager.startQuiz(this.activeAnimalKey);
    } else if (pageName === 'leaderboard') {
      await this.leaderboardManager.render();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
