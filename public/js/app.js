/**
 * Main Application Orchestrator
 * Controls Loading, NesaMate Auth, Quest Timer (5 min server-authoritative),
 * Keras Scanner, 3D AR Companion, Quiz, Leaderboard, Timeout & Completion screens.
 */

import {
  explorationUIStatus,
  explorationEndCode,
  getCurrentUser,
  loginWithNesaMate,
  logoutUser,
  fetchExplorationState,
  isStateQueueBusy,
  recordAnimalScan,
  selectGameMode,
  syncCompletedToNesaMate
} from './db.js';
import { PlantScanner } from './plant_scanner.js';
import { ANIMALS } from './animals_data.js';
import { KerasDetector } from './keras_detector.js';
import { ARCompanionManager } from './ar_companion.js';
import { QuizManager } from './quiz_manager.js';
import { LeaderboardManager } from './leaderboard.js';
import { ParticleBackground } from './particles.js';
import { sounds } from './audio_fx.js';

const DEFAULT_NESAMATE_RETURN_URL = 'https://nesamate.vercel.app/?screen=challenge';

function formatMMSS(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatReadableDuration(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs} detik`;
  return `${mins}m ${String(secs).padStart(2, '0')}d`;
}

class App {
  constructor() {
    this.currentPage = 'welcome';
    this.activeAnimalKey = 'rusa_tutul';
    this.activeAnimalAlreadyCompleted = false;

    this.currentUser = null;
    this.exploration = null;
    this.nesamateSync = null;
    this.nesamateReturnUrl = DEFAULT_NESAMATE_RETURN_URL;

    this.countdownDeadlinePerfMs = null;
    this.timerTickInterval = null;
    this.timerSyncInterval = null;
    this.expiringInFlight = false;
    this.scanRecordingInFlight = false;
    this.syncInFlight = false;
    this.periodicSyncInFlight = false;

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
    this.plantScanner = new PlantScanner(this);

    window.addEventListener('animora-session-expired', () => {
      this.stopTimerLoop();
      this.currentUser = null;
      this.exploration = null;
      this.updateNavbarUser(null);
      this.showPage('auth');
      this.showAuthAlert('Sesi berakhir. Buka kembali Pos 5 melalui NesaMate.');
    });

    window.addEventListener('animora-exploration-updated', (e) => {
      const detail = e.detail || {};
      if (detail.exploration) {
        this.applyExplorationState(
          detail.exploration,
          detail.nesamateSync || this.nesamateSync,
          detail.nesamateReturnUrl || this.nesamateReturnUrl
        );
      }
      if (detail.missionCompleted) {
        this.stopTimerLoop();
      }
    });

    window.addEventListener('animora-exploration-ended', (e) => {
      const detail = e.detail || {};
      if (detail.exploration) {
        this.applyExplorationState(
          detail.exploration,
          detail.nesamateSync || this.nesamateSync,
          detail.nesamateReturnUrl || this.nesamateReturnUrl
        );
      }
      const target = explorationEndCode(detail) === 'EXPLORATION_COMPLETED' ? 'completed' : 'timeout';
      this.showPage(target, this.currentUser);
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.currentUser && explorationUIStatus(this.exploration) === 'active') {
        this.syncExplorationWithServer();
      }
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
    this.currentUser = user;
    this.updateNavbarUser(user);
    if (user?.exploration) {
      this.applyExplorationState(user.exploration, user.nesamateSync, user.nesamateReturnUrl);
    }
    this.runLoadingSequence();
  }

  runLoadingSequence() {
    if (this.loadingProgressBar)
        this.loadingProgressBar.style.width = '100%';

    if (this.loadingPercent)
        this.loadingPercent.textContent = '100%';

    if (!this.initialUser) {
        this.showPage('auth');
        return;
    }

    const status = explorationUIStatus(this.exploration);
    const mode = this.exploration?.gameMode;

    if (status === 'expired') {
        this.showPage('timeout', this.initialUser);

    } else if (status === 'completed') {
        this.showPage('completed', this.initialUser);

    } else if (this.questNavigationLocked()) {
        this.showPage('scanner', this.initialUser);

    } else if (mode === 'explore') {
        this.showPage('scanner', this.initialUser);

    } else {
        this.showPage('mode', this.initialUser);
    }
  }

  bindDomElements() {
    this.appHeader = document.getElementById('app-header');

    this.pages = {
      welcome: document.getElementById('page-welcome'),
      auth: document.getElementById('page-auth'),
      mode: document.getElementById('page-mode'),
      instructions: document.getElementById('page-instructions'),
      scanner: document.getElementById('page-scanner'),
      ar: document.getElementById('page-ar'),
      quiz: document.getElementById('page-quiz'),
      leaderboard: document.getElementById('page-leaderboard'),
      timeout: document.getElementById('page-timeout'),
      completed: document.getElementById('page-completed')
    };

    // Navbar Elements
    this.navLogoHome = document.getElementById('nav-logo-home');
    this.navUserBadge = document.getElementById('nav-user-badge');
    this.navTimerBadge = document.getElementById('nav-timer-badge');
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
    this.scannerFsTimer = document.getElementById('scanner-fs-timer');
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
    this.factAlreadyCompletedBanner = document.getElementById('fact-already-completed-banner');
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
    this.arFsTimer = document.getElementById('ar-fs-timer');
    this.btnArFsOverlay = document.getElementById('btn-ar-fs-overlay');
    this.btnToggleCompanionSide = document.getElementById('btn-toggle-companion-side');
    this.btnResetCompanion = document.getElementById('btn-reset-companion');
    this.btnGoToQuiz = document.getElementById('btn-go-to-quiz');
    this.arSpeciesTitle = document.getElementById('ar-species-title');

    // Containers
    this.quizContainer = document.getElementById('quiz-container');
    this.leaderboardContainer = document.getElementById('leaderboard-container');

    // Timeout & Completed End Screens
    this.timeoutAnimalsCount = document.getElementById('timeout-animals-count');
    this.timeoutPointsTotal = document.getElementById('timeout-points-total');
    this.timeoutAnimalsGrid = document.getElementById('timeout-animals-grid');
    this.btnReturnNesaMateTimeout = document.getElementById('btn-return-nesamate-timeout');

    this.completedAnimalsCount = document.getElementById('completed-animals-count');
    this.completedPointsTotal = document.getElementById('completed-points-total');
    this.completedDuration = document.getElementById('completed-duration');
    this.completedAnimalsGrid = document.getElementById('completed-animals-grid');
    this.nesamateSyncBox = document.getElementById('nesamate-sync-box');
    this.nesamateSyncText = document.getElementById('nesamate-sync-text');
    this.btnRetryNesaMateSync = document.getElementById('btn-retry-nesamate-sync');
    this.btnReturnNesaMateCompleted = document.getElementById('btn-return-nesamate-completed');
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
        if (explorationUIStatus(this.exploration) === 'completed') {
          this.showPage('completed', this.currentUser);
        } else if (explorationUIStatus(this.exploration) === 'expired') {
          this.showPage('timeout', this.currentUser);
        } else {
          this.showPage('scanner');
        }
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
      this.scannerHudTelemetry.textContent = `${status.label}`;
    }
  }

  questNavigationLocked() {
    return this.exploration?.gameMode === 'quest' &&
      !['completed', 'expired'].includes(explorationUIStatus(this.exploration));
  }

  updateNavigation() {
    const locked = this.questNavigationLocked();
    const canReturn = this.exploration?.gameMode === 'explore' &&
      ['scanner', 'ar'].includes(this.currentPage);
    document.querySelectorAll('[data-explore-home]').forEach(el => el.classList.toggle('hidden', !canReturn));
    this.navLogoHome?.setAttribute('aria-disabled', String(locked));
    if (this.navLogoHome) this.navLogoHome.style.cursor = locked ? 'default' : '';
    this.btnLogout?.classList.toggle('hidden', locked || !this.currentUser);
    document.getElementById('btn-quest-leaderboard')?.classList.toggle('hidden', locked || this.exploration?.gameMode !== 'quest');
  }

  bindGlobalEvents() {

    this.navAdminLink?.addEventListener('click', () => {
      if (!this.currentUser || this.questNavigationLocked()) return;

      sounds.playClick();
      this.showPage('leaderboard', this.currentUser);
    });

    document.querySelectorAll('[data-explore-home]').forEach(el => el.addEventListener('click', () => {
      if (this.exploration?.gameMode !== 'explore') return;
      sounds.playClick();
      this.showPage('mode', this.currentUser);
    }));
    if (this.navLogoHome) {
      this.navLogoHome.addEventListener('click', async () => {
        if (this.questNavigationLocked()) return;
        sounds.playClick();
        const user = await getCurrentUser();
        this.currentUser = user;
        if (user?.exploration) {
          this.applyExplorationState(user.exploration, user.nesamateSync, user.nesamateReturnUrl);
        }
        if (!user) {
          this.showPage('auth');
        } else {
          this.showPage('mode', user);
        }
      });
    }

    if (this.btnNavAuth) {
      this.btnNavAuth.addEventListener('click', () => {
        sounds.playClick();
        this.showPage('auth');
      });
    }

    if (this.btnLogout) {
      this.btnLogout.addEventListener('click', async () => {
        if (this.questNavigationLocked()) return;
        sounds.playClick();
        try { await logoutUser(); } catch (e) { alert(e.message); return; }
        this.stopTimerLoop();
        this.currentUser = null;
        this.exploration = null;
        this.updateNavbarUser(null);
        this.showPage('auth');
      });
    }

    document.querySelectorAll('[data-result-home]').forEach(el => el.addEventListener('click', () => this.showPage('mode', this.currentUser)));
    const modeButtons = [...document.querySelectorAll('[data-game-mode]')];
    const modeStart = document.getElementById('btn-confirm-mode');
    const modeError = document.getElementById('mode-error');
    let selectedMode = null;
    let modeSaving = false;
    modeButtons.forEach(button => button.addEventListener('click', () => {
      if (modeSaving || button.disabled) return;
      selectedMode = button.dataset.gameMode;
      modeButtons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
      modeStart.disabled = false;
      modeStart.textContent = selectedMode === 'explore' ? 'Mulai Explore' : 'Mulai Quest';
      modeError.textContent = '';
      sounds.playClick();
    }));
    modeStart.addEventListener('click', async () => {
      if (!selectedMode || modeSaving) return;
      modeSaving = true;
      modeButtons.forEach(b => b.disabled = true);
      modeStart.disabled = true;
      modeStart.textContent = 'Menyimpan pilihan...';
      modeError.textContent = '';
      try {
        const result = await selectGameMode(selectedMode);
        if (!result) return;
        this.applyExplorationState(result.exploration, result.nesamateSync, result.nesamateReturnUrl);
        if (!result.success) {
          if (this.questNavigationLocked()) await this.showPage('scanner', this.currentUser);
          throw new Error(result.error || 'Quest terkunci atau sudah pernah diselesaikan.');
        }
        selectedMode = null;
        modeButtons.forEach(b => b.setAttribute('aria-pressed', 'false'));
        await this.showPage('instructions', this.currentUser);
      } catch(e) { modeError.textContent = e.message; }
      finally {
        modeSaving = false;
        modeButtons.forEach(b => b.disabled = b.dataset.gameMode === 'quest' && Boolean(this.exploration?.questCompleted || this.exploration?.questBlocked));
        modeStart.disabled = !selectedMode;
        modeStart.textContent = selectedMode ? (selectedMode === 'explore' ? 'Mulai Explore' : 'Mulai Quest') : 'Pilih mode terlebih dahulu';
      }
    });
    document.getElementById('btn-timeout-retry').addEventListener('click', () => this.retryTimeoutSync());
    document.getElementById('btn-quest-leaderboard').addEventListener('click', () => this.showPage('leaderboard'));
    this.btnStartGame.addEventListener('click', () => {
      sounds.playClick();
      if (explorationUIStatus(this.exploration) === 'expired') {
        this.showPage('timeout', this.currentUser);
      } else if (explorationUIStatus(this.exploration) === 'completed') {
        this.showPage('completed', this.currentUser);
      } else {
        this.showPage('scanner');
      }
    });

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
        this.btnScannerFullscreen.textContent = active ? '✕ Keluar Layar Penuh' : '⛶ Layar Penuh';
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
        e.target.value = '';
        if (this.sharedUpload || this.scannerDetector.uploading) return;
        this.btnUploadPhoto.disabled = true;
        this.btnToggleCamera.disabled = true;
        try {
          this.sharedUpload = this.scannerDetector.sharedUpload = true;
          if (this.exploration?.gameMode === 'explore') {
            this.scannerDetector.resumeScanning();
            this.scannerDetector.isLocked = true;
            let found = false;
            try { found = await this.plantScanner.photo(file); } catch (e) { console.warn('OCR upload', e); }
            if (found || this.currentPage !== 'scanner') return;
            this.scannerDetector.resumeScanning();
          }
          await this.scannerDetector.scanUploadedFile(file);
        } finally {
          this.sharedUpload = this.scannerDetector.sharedUpload = false;
          this.btnUploadPhoto.disabled = false;
          this.btnToggleCamera.disabled = false;
        }
      }
    });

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
      if (this.exploration?.gameMode !== 'quest' || this.activeAnimalAlreadyCompleted) {
        this.showPage('scanner');
        return;
      }
      this.showPage('quiz');
    });

    this.btnRetryNesaMateSync?.addEventListener('click', () => {
      sounds.playClick();
      this.retryCompletedNesaMateSync();
    });

    this.btnReturnNesaMateCompleted?.addEventListener('click', () => {
      if (this.btnReturnNesaMateCompleted.disabled) return;
      sounds.playClick();
      window.location.href = this.nesamateReturnUrl || DEFAULT_NESAMATE_RETURN_URL;
    });
  }

  applyExplorationState(exploration, nesamateSync = null, returnUrl = null) {
    if (!exploration) return;
    this.exploration = exploration;
    // Preserve server-issued sync receipts when refreshing the user profile.
    if (this.currentUser && nesamateSync) this.currentUser.nesamateSync = nesamateSync;
    if (this.currentUser && returnUrl) this.currentUser.nesamateReturnUrl = returnUrl;
    if (nesamateSync) this.nesamateSync = nesamateSync;
    if (returnUrl) this.nesamateReturnUrl = returnUrl;

    if (this.currentUser) {
      this.currentUser.exploration = exploration;
      this.currentUser.totalPoints = exploration.questPoints ?? exploration.totalPoints ?? 0;
      this.currentUser.scannedAnimals = exploration.completedAnimals || [];
      this.updateNavbarUser(this.currentUser);
    }

    this.updateScannerCompletedCards();
    const quest = exploration.gameMode === 'quest';
    document.getElementById('scan-heading').textContent = quest ? 'Pindai Satwa' : 'Pindai Satwa & Tumbuhan';
    document.getElementById('scan-subtitle').textContent = quest ? 'Arahkan kamera ke satwa atau unggah foto.' : 'Arahkan kamera ke satwa atau papan nama tumbuhan, atau unggah foto.';
    this.navPointsBadge?.classList.toggle('hidden', !quest);
    document.getElementById('mode-heading').textContent = quest ? 'Quest — Tiga Misi Satwa' : 'Explore — Jelajah Bebas';
    document.getElementById('mode-description').textContent = quest ? 'Pindai tiga target sesuai urutan. Timer 5 menit dimulai saat target pertama berhasil dipindai. Dua soal per satwa, 10 poin per jawaban benar.' : 'Temukan delapan satwa dan tumbuhan tanpa batas waktu, kuis, atau poin. Nikmati fakta dan teman satwa 3D.';
    document.querySelectorAll('[data-quest-only]').forEach(el => el.classList.toggle('hidden', !quest));
    document.getElementById('plant-preview').classList.toggle('hidden', exploration.gameMode !== 'explore');
    document.getElementById('plant-count').textContent = `${exploration.completedPlants?.length || 0}/18`;
    this.updateNavigation();
    if (!quest) { this.stopTimerLoop(); this.updateTimerDisplays(0, 'not_started'); return; }

    if (explorationUIStatus(exploration) === 'not_started') {
      this.stopTimerLoop();
      this.updateTimerDisplays(300, 'not_started');
    } else if (explorationUIStatus(exploration) === 'active') {
      this.startTimerLoop(exploration.remainingSeconds);
    } else if (explorationUIStatus(exploration) === 'expired') {
      this.stopTimerLoop();
      this.updateTimerDisplays(0, 'expired');
    } else if (explorationUIStatus(exploration) === 'completed') {
      this.stopTimerLoop();
      this.updateTimerDisplays(0, 'completed');
    }
  }

  updateScannerCompletedCards() {
    const completed = new Set(this.exploration?.completedAnimals || []);
    document.querySelectorAll('.sample-card-pill[data-animal]').forEach((card) => {
      const key = card.dataset.animal;
      card.classList.toggle('is-completed', completed.has(key));
      const quest = this.exploration?.gameMode === 'quest';
      card.classList.toggle('hidden', quest && !this.exploration.questAnimals?.includes(key));
      card.classList.toggle('quest-target', quest && key === this.exploration.currentTarget);
      card.style.order = quest ? this.exploration.questAnimals.indexOf(key) : 0;
    });
    const exp = this.exploration || {};
    const quest = exp.gameMode === 'quest';
    document.getElementById('target-summary').textContent = quest ? `Target ${Math.min(3,(exp.completedCount || 0)+1)}/3: ${ANIMALS[exp.currentTarget]?.name || 'Selesai'}` : '';
    document.getElementById('quest-target-order').textContent = quest ? (exp.questAnimals || []).map((key, i) => `${i+1}. ${ANIMALS[key]?.name || key}`).join('  →  ') : '';
    document.getElementById('quest-target-text').classList.toggle('hidden', !quest);
    document.getElementById('scanner-animal-shelf').classList.toggle('hidden', quest);
    const collectionSummary = document.getElementById('explore-collection-summary');
    collectionSummary.textContent = quest ? '' : `Koleksi satwa: ${completed.size}/8`;
    collectionSummary.classList.toggle('hidden', quest);
    document.getElementById('shelf-title').textContent = quest ? 'Urutan target Quest' : 'Delapan satwa yang dapat kamu temukan:';
  }

  startTimerLoop(initialRemainingSeconds) {
    const remSec = Math.max(0, Number(initialRemainingSeconds) || 0);
    this.countdownDeadlinePerfMs = performance.now() + remSec * 1000;
    this.updateTimerDisplays(remSec, 'active');

    if (!this.timerTickInterval) {
      this.timerTickInterval = setInterval(() => {
        if (this.countdownDeadlinePerfMs === null) return;
        const leftMs = Math.max(0, this.countdownDeadlinePerfMs - performance.now());
        const leftSec = Math.ceil(leftMs / 1000);
        this.updateTimerDisplays(leftSec, 'active');
        if (leftMs <= 0) {
          this.handleTimerZero();
        }
      }, 250);
    }

    if (!this.timerSyncInterval) {
      this.timerSyncInterval = setInterval(() => {
        if (this.currentUser && explorationUIStatus(this.exploration) === 'active') {
          if (this.currentPage !== 'quiz') this.syncExplorationWithServer();
        }
      }, 20000);
    }
  }

  stopTimerLoop() {
    if (this.timerTickInterval) {
      clearInterval(this.timerTickInterval);
      this.timerTickInterval = null;
    }
    if (this.timerSyncInterval) {
      clearInterval(this.timerSyncInterval);
      this.timerSyncInterval = null;
    }
    this.countdownDeadlinePerfMs = null;
  }

  async syncExplorationWithServer() {
    // Best-effort polling only. Mandatory expiry and mutation requests stay serialized.
    if (this.periodicSyncInFlight || this.expiringInFlight ||
        this.scanRecordingInFlight || isStateQueueBusy()) return;
    this.periodicSyncInFlight = true;
    try {
      const bundle = await fetchExplorationState();
      if (!bundle?.exploration) return;
      this.applyExplorationState(bundle.exploration, bundle.nesamateSync, bundle.nesamateReturnUrl);
      if (explorationUIStatus(bundle.exploration) === 'expired' && this.currentPage !== 'timeout') {
        await this.showPage('timeout', this.currentUser);
      } else if (explorationUIStatus(bundle.exploration) === 'completed' && this.currentPage !== 'completed') {
        await this.showPage('completed', this.currentUser);
      }
    } catch {
      /* keep local monotonic countdown on transient network error */
    } finally {
      this.periodicSyncInFlight = false;
    }
  }

  async handleTimerZero() {
    if (this.expiringInFlight) return;
    this.expiringInFlight = true;
    this.stopTimerLoop();

    try {
      this.scannerDetector?.stopCamera();
      this.arManager?.stop();
      this.quizManager?.cancel();
      this.animalFactCard?.classList.add('hidden');

      const bundle = await fetchExplorationState();
      if (bundle?.exploration) {
        this.applyExplorationState(bundle.exploration, bundle.nesamateSync, bundle.nesamateReturnUrl);
        if (explorationUIStatus(bundle.exploration) === 'active' && bundle.exploration.remainingSeconds > 0) {
          this.startTimerLoop(bundle.exploration.remainingSeconds);
          return;
        }
        if (explorationUIStatus(bundle.exploration) === 'completed') {
          await this.showPage('completed', this.currentUser);
          return;
        }
      }
      if (this.exploration) {
        this.exploration = { ...this.exploration, status: 'expired', completionReason: 'timeout' };
      }
      await this.showPage('timeout', this.currentUser);
    } catch {
      if (this.exploration) this.exploration = { ...this.exploration, status: 'expired', completionReason: 'timeout' };
      await this.showPage('timeout', this.currentUser);
    } finally {
      this.expiringInFlight = false;
    }
  }

  updateTimerDisplays(seconds, status) {
    const formatted = `⏱️ ${formatMMSS(seconds)}`;
    const isLoggedIn = Boolean(this.currentUser) && this.exploration?.gameMode === 'quest';

    if (this.navTimerBadge) {
      const hideNavTimer = !isLoggedIn || status === 'completed' || status === 'expired';
      this.navTimerBadge.classList.toggle('hidden', hideNavTimer);
      this.navTimerBadge.textContent = formatted;
      this.navTimerBadge.classList.remove('timer-standby', 'timer-warning', 'timer-danger');
      if (status === 'not_started') {
        this.navTimerBadge.classList.add('timer-standby');
        this.navTimerBadge.title = 'Timer 5 menit dimulai saat scan satwa pertama';
      } else if (status === 'active') {
        this.navTimerBadge.title = 'Sisa waktu eksplorasi';
        if (seconds <= 30) this.navTimerBadge.classList.add('timer-danger');
        else if (seconds <= 120) this.navTimerBadge.classList.add('timer-warning');
      }
    }

    [this.scannerFsTimer, this.arFsTimer].forEach((el) => {
      if (!el) return;
      const showVpTimer = isLoggedIn && (status === 'active' || status === 'not_started');
      el.classList.toggle('hidden', !showVpTimer);
      el.textContent = formatted;
      el.classList.remove('timer-warning', 'timer-danger');
      if (status === 'active') {
        if (seconds <= 30) el.classList.add('timer-danger');
        else if (seconds <= 120) el.classList.add('timer-warning');
      }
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
    this.navPointsBadge?.classList.toggle('hidden', !user || (user.exploration?.gameMode ?? this.exploration?.gameMode) !== 'quest');
    if (this.navAdminLink) {
      this.navAdminLink.hidden =
        !user || this.questNavigationLocked();
    }
    if (user && user.name) {
      if (this.navUserBadge) {
        this.navUserBadge.textContent = `${user.avatar || '👤'} ${user.name}`;
      }
      if (this.navPointsBadge) {
        const points =
          user.exploration?.questPoints ??
          this.exploration?.questPoints ??
          user.totalPoints ??
          0;

        this.navPointsBadge.textContent = `⭐ ${points} / 60 Poin`;
      }

      this.btnNavAuth?.classList.add('hidden');
      this.btnLogout?.classList.remove('hidden');
    } else {
      if (this.navUserBadge) {
        this.navUserBadge.textContent = '👤 Tamu Penjelajah';
      }
      if (this.navPointsBadge) {
        this.navPointsBadge.textContent = '⭐ 0 / 60 Poin';
      }
      this.navTimerBadge?.classList.add('hidden');
      this.btnNavAuth?.classList.remove('hidden');
      this.btnLogout?.classList.add('hidden');
    }
  }

  async onAnimalScanned(detection) {
    if (!detection || this.currentPage !== 'scanner') return;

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
        this.detectionStatusPill.innerHTML = `👤 <strong>Manusia</strong> Terdeteksi — Arahkan ke hewan!`;
        this.detectionStatusPill.style.borderColor = '#b45309';
        this.detectionStatusPill.style.color = '#78350f';
      }
      return;
    }

    if (detection.lowConfidence) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.innerHTML = 'Satwa belum dapat dikenali. Coba foto yang lebih jelas!';
        this.detectionStatusPill.style.borderColor = '#b45309';
        this.detectionStatusPill.style.color = '#78350f';
      }
      return;
    }

    if (detection.searching || detection.noObject) {
      if (this.detectionStatusPill) {
        if (detection.loadingModel) {
          this.detectionStatusPill.innerHTML = `⏳ Menyiapkan pemindai...`;
          this.detectionStatusPill.style.borderColor = '#416644';
          this.detectionStatusPill.style.color = '#2C482E';
        } else {
          this.detectionStatusPill.innerHTML = `${this.exploration?.gameMode === 'explore' ? 'Mencari satwa atau tulisan pada papan tumbuhan...' : 'Tidak ada hewan terdeteksi — Arahkan kamera ke satwa!'}`;
          this.detectionStatusPill.style.borderColor = '#677A69';
          this.detectionStatusPill.style.color = '#485C4A';
        }
      }
      return;
    }

    if (detection.scanning) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.innerHTML = 'Mengenali satwa... Ikuti pergerakan satwa.';
        this.detectionStatusPill.style.borderColor = '#416644';
        this.detectionStatusPill.style.color = '#2C482E';
      }
      return;
    }

    const animal = ANIMALS[detection.key];
    if (!animal || this.scanRecordingInFlight) return;

    this.scanRecordingInFlight = true;
    try {
      const scanRes = await recordAnimalScan(detection.key);
      if (!scanRes || this.currentPage !== 'scanner') return;

      if (scanRes.exploration) {
        this.applyExplorationState(scanRes.exploration, scanRes.nesamateSync, scanRes.nesamateReturnUrl);
      }

      if (!scanRes.allowed) {
        const status = explorationUIStatus(scanRes.exploration);
        if (status === 'completed' || status === 'expired') await this.showPage(status === 'completed' ? 'completed' : 'timeout', this.currentUser);
        else {
          this.scannerDetector.resumeScanning();
          this.detectionStatusPill.textContent = `Bukan target aktif. Cari ${ANIMALS[this.exploration?.currentTarget]?.name || 'target Quest'}.`;
        }
        return;
      }

      this.activeAnimalAlreadyCompleted = Boolean(scanRes.alreadyCompleted) && this.exploration?.gameMode === 'quest';
    } catch (err) {
      if (this.detectionStatusPill) {
        this.detectionStatusPill.textContent = `⚠️ ${err.message || 'Gagal mencatat pemindaian.'}`;
        this.detectionStatusPill.style.borderColor = '#dc2626';
        this.detectionStatusPill.style.color = '#991b1b';
      }
      this.scannerDetector.resumeScanning();
      return;
    } finally {
      this.scanRecordingInFlight = false;
    }

    sounds.playScanLock();
    this.activeAnimalKey = detection.key;

    if (this.detectionStatusPill) {
      if (this.activeAnimalAlreadyCompleted) {
        this.detectionStatusPill.innerHTML = `✅ <strong>${animal.name}</strong> sudah ditemukan — Kuis selesai (0 poin tambahan)`;
      } else {
        this.detectionStatusPill.innerHTML = `✨ <strong>${animal.name}</strong> Terdeteksi`;
      }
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

    if (this.factAlreadyCompletedBanner) {
      this.factAlreadyCompletedBanner.classList.toggle('hidden', !this.activeAnimalAlreadyCompleted);
    }
    if (this.btnView3D) {
      this.btnView3D.textContent = this.activeAnimalAlreadyCompleted
        ? 'Lihat Satwa 3D (Tanpa Poin) 🦚'
        : 'Jelajahi Satwa 3D 🦚';
    }
    if (this.btnGoToQuiz) {
      this.btnGoToQuiz.textContent = this.exploration?.gameMode === 'explore' ? 'Kembali ke Pemindai 📷' : this.activeAnimalAlreadyCompleted
        ? '✓ Kuis Sudah Selesai — Pindai Satwa Lain'
        : 'Lanjut ke Kuis Edukasi 🎯';
    }

    this.animalFactCard.classList.remove('hidden');
  }

  async onQuizFinished(results) {
    if (results?.backToScanner) {
      sounds.playClick();
      if (explorationUIStatus(this.exploration) === 'completed') {
        await this.showPage('completed', this.currentUser);
      } else if (explorationUIStatus(this.exploration) === 'expired') {
        await this.showPage('timeout', this.currentUser);
      } else {
        await this.showPage('scanner');
      }
      return;
    }

    sounds.playSuccess();
    // Quiz answers already return the authoritative state bundle.
    const terminal = ['completed', 'expired'].includes(explorationUIStatus(this.exploration)) || results?.result?.missionCompleted;
    const user = terminal || !this.currentUser || !results?.result ? await getCurrentUser() : this.currentUser;
    this.currentUser = user;
    this.updateNavbarUser(user);
    if (user?.exploration) {
      this.applyExplorationState(user.exploration, user.nesamateSync, user.nesamateReturnUrl);
    }

    if (explorationUIStatus(this.exploration) === 'completed' || (explorationUIStatus(this.exploration) !== 'expired' && results?.result?.missionCompleted)) {
      await this.showPage('completed', user);
    } else if (explorationUIStatus(this.exploration) === 'expired') {
      await this.showPage('timeout', user);
    } else {
      await this.showPage('scanner', user);
    }
  }

  renderAnimalChips(container, completedAnimals) {
    if (!container) return;
    const foundSet = new Set(completedAnimals || []);
    container.innerHTML = (this.exploration?.questAnimals || Object.keys(ANIMALS))
      .map((key) => {
        const animal = ANIMALS[key];
        const found = foundSet.has(key);
        return `<span class="end-animal-chip ${found ? 'found' : ''}">${animal.icon} ${animal.name} ${found ? '✓' : ''}</span>`;
      })
      .join('');
  }

  async renderTimeoutPage() {
    const exp = this.exploration || {};
    const completedList = exp.questCompletedAnimals ?? exp.completedAnimals ?? [];
    const totalPoints = exp.questPoints ?? exp.totalPoints ?? 0;

    if (this.timeoutAnimalsCount) {
      this.timeoutAnimalsCount.textContent = `${completedList.length} / 3`;
    }
    if (this.timeoutPointsTotal) {
      this.timeoutPointsTotal.textContent = `${totalPoints} / 60`;
    }
    this.renderAnimalChips(this.timeoutAnimalsGrid, completedList);
    if (this.btnReturnNesaMateTimeout) {
      this.btnReturnNesaMateTimeout.href = this.nesamateReturnUrl || DEFAULT_NESAMATE_RETURN_URL;
      await this.retryTimeoutSync();
    }
  }

  async retryTimeoutSync() {
    const link = this.btnReturnNesaMateTimeout;
    const msg = document.getElementById('timeout-sync-status');
    const retry = document.getElementById('btn-timeout-retry');
    link.classList.add('hidden'); retry.classList.add('hidden');
    if (!this.currentUser?.nesamateVisitorId) { msg.textContent = 'Mode pengujian internal.'; link.classList.remove('hidden'); return; }
    if (this.nesamateSync?.completed?.status === 'sent') { msg.textContent = 'Hasil berhasil dikirim.'; link.classList.remove('hidden'); return; }
    msg.textContent = 'Menyinkronkan hasil Quest...';
    try {
      const result = await syncCompletedToNesaMate();
      if (!result?.synced) throw new Error(result?.error || 'Sinkronisasi belum berhasil.');
      msg.textContent = 'Hasil berhasil dikirim.'; link.classList.remove('hidden');
    } catch(e) { msg.textContent = e.message; retry.classList.remove('hidden'); }
  }

  async renderCompletedPage() {
    const exp = this.exploration || {};
    const completedList = exp.questCompletedAnimals ?? exp.completedAnimals ?? [];
    const totalPoints = exp.questPoints ?? exp.totalPoints ?? 0;
    const durationSec = exp.officialDurationSeconds ?? exp.durationSeconds ?? 0;

    if (this.completedAnimalsCount) {
      this.completedAnimalsCount.textContent = `${completedList.length} / 3`;
    }
    if (this.completedPointsTotal) {
      this.completedPointsTotal.textContent = `${totalPoints} / 60`;
    }
    if (this.completedDuration) {
      this.completedDuration.textContent = `${formatMMSS(durationSec)} (${formatReadableDuration(durationSec)})`;
    }
    this.renderAnimalChips(this.completedAnimalsGrid, completedList);

    const hasVisitor = Boolean(this.currentUser?.nesamateVisitorId);
    if (!hasVisitor) {
      this.updateCompletedSyncUI('skipped', 'Mode pengujian internal: sinkronisasi NesaMate dilewati.');
      return;
    }

    if (this.nesamateSync?.completed?.status === 'sent') {
      this.updateCompletedSyncUI('sent', '✅ Hasil eksplorasi berhasil dikirim ke NesaMate.');
      return;
    }

    await this.retryCompletedNesaMateSync();
  }

  updateCompletedSyncUI(state, message) {
    if (this.nesamateSyncBox) {
      this.nesamateSyncBox.classList.remove('pending', 'success', 'error');
      if (state === 'sent' || state === 'skipped') {
        this.nesamateSyncBox.classList.add('success');
      } else if (state === 'failed') {
        this.nesamateSyncBox.classList.add('error');
      } else {
        this.nesamateSyncBox.classList.add('pending');
      }
    }
    if (this.nesamateSyncText) {
      this.nesamateSyncText.textContent = message;
    }
    if (this.btnRetryNesaMateSync) {
      this.btnRetryNesaMateSync.classList.toggle('hidden', state !== 'failed');
      this.btnRetryNesaMateSync.disabled = state === 'pending';
    }
    if (this.btnReturnNesaMateCompleted) {
      this.btnReturnNesaMateCompleted.disabled = !(state === 'sent' || state === 'skipped');
    }
  }

  async retryCompletedNesaMateSync() {
    if (this.syncInFlight) return;
    this.syncInFlight = true;
    this.updateCompletedSyncUI('pending', '🔄 Menyinkronkan hasil eksplorasi ke NesaMate...');
    try {
      const res = await syncCompletedToNesaMate();
      if (!res) return;
      if (res.exploration) {
        this.applyExplorationState(res.exploration, res.nesamateSync, res.nesamateReturnUrl);
      }
      if (res.synced) {
        this.updateCompletedSyncUI('sent', '✅ Hasil eksplorasi berhasil dikirim ke NesaMate.');
      } else {
        this.updateCompletedSyncUI(
          'failed',
          `⚠️ ${res.error || 'Gagal menyinkronkan ke NesaMate.'} Progresmu tetap aman tersimpan.`
        );
      }
    } catch (err) {
      this.updateCompletedSyncUI(
        'failed',
        `⚠️ ${err.message || 'Koneksi ke NesaMate terganggu.'} Progresmu tetap aman tersimpan.`
      );
    } finally {
      this.syncInFlight = false;
    }
  }

  async showPage(pageName, verifiedUser = undefined) {
    if (!['welcome', 'auth'].includes(pageName) && !(verifiedUser === undefined ? this.currentUser : verifiedUser)) {
      pageName = 'auth';
      this.updateNavbarUser(null);
    }

    // Lock terminal states so refresh or back-navigation never restarts ended sessions
    const expStatus = explorationUIStatus(this.exploration);
    if (!['welcome', 'auth', 'mode', 'leaderboard'].includes(pageName)) {
      if (expStatus === 'expired') {
        pageName = 'timeout';
      } else if (expStatus === 'completed') {
        pageName = 'completed';
      }
    }

    if (!['welcome','auth','timeout','completed'].includes(pageName)) {
      if (!this.exploration?.gameMode && pageName !== 'leaderboard') {
        pageName = 'mode';
      }
      else if (pageName === 'mode' && this.questNavigationLocked()) pageName = 'scanner';
      else if (
        this.exploration?.gameMode === 'explore' &&
        pageName === 'quiz'
      ) {
        pageName = 'scanner';
      }
    }
    if (this.questNavigationLocked() && (pageName === 'leaderboard' || (pageName === 'instructions' && ['scanner','ar','quiz','leaderboard'].includes(this.currentPage)))) return;
    this.animalFactCard?.classList.add('hidden');
    this.plantScanner?.stop();
    this.currentPage = pageName;
    if (pageName === 'mode') {
      const questButton = document.querySelector('[data-game-mode=quest]');
      questButton.disabled = Boolean(this.exploration?.questCompleted || this.exploration?.questBlocked);
      if (this.exploration?.questBlocked) {
        const score=this.exploration.officialScore;
        document.getElementById('mode-error').textContent=score != null ? `Quest selesai. Skor resmi: ${score}/100 · Durasi: ${this.exploration.officialDurationSeconds} detik.` : 'Quest belum tersedia. Hubungi panitia atau coba kembali. Explore tetap tersedia.';
      }
      document.getElementById('quest-mode-status').textContent = questButton.disabled ? 'Quest sudah berakhir — tidak dapat diulang.' : '';
    }
    this.updateNavigation();
    this.particleBg?.setPaused(['scanner', 'ar'].includes(pageName));
    if (['auth', 'timeout', 'completed'].includes(pageName)) {
      this.animalFactCard?.classList.add('hidden');
    }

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
    if (pageName !== 'quiz') {
      this.quizManager?.cancel();
    }

    const dest = this.pages[pageName];
    if (dest) {
      dest.classList.remove('page-hidden');
      dest.classList.add('animate-fade-in');
    }

    if (pageName === 'scanner') {
      this.updateScannerCompletedCards();
      await this.scannerDetector.startCamera();
      this.updateZoomDisplay();
      if (this.currentPage === 'scanner' && this.exploration?.gameMode === 'explore') this.plantScanner.start();

    } else if (pageName === 'ar') {
      if (this.arSpeciesTitle) {
        const animal = ANIMALS[this.activeAnimalKey] || {};
        this.arSpeciesTitle.textContent = `Jelajahi Satwa: ${animal.name || 'Satwa'}`;
      }
      if (this.btnGoToQuiz) {
        this.btnGoToQuiz.textContent = this.exploration?.gameMode === 'explore' ? 'Kembali ke Pemindai 📷' : this.activeAnimalAlreadyCompleted
          ? '✓ Kuis Sudah Selesai — Pindai Satwa Lain'
          : 'Lanjut ke Kuis Edukasi 🎯';
      }
      await this.arManager.init();
      if (this.currentPage !== 'ar') return;
      await this.arManager.start(this.activeAnimalKey);
    } else if (pageName === 'quiz') {
      await this.quizManager.startQuiz(this.activeAnimalKey);
    } else if (pageName === 'leaderboard') {
      await this.leaderboardManager.render();
    } else if (pageName === 'timeout') {
      await this.renderTimeoutPage();
    } else if (pageName === 'completed') {
      await this.renderCompletedPage();
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new App();
  app.init();
});
