/**
 * Gamified Educational Quiz Manager
 * - 2 questions randomly selected per session from a 5-question verified bank
 * - Integrates with Express backend /api/quiz/generate (Gemini API)
 * - Fallbacks to verified local scientific bank if offline
 */

import { QUIZ_BANK, ANIMALS } from './animals_data.js';
import { addPoints } from './db.js';
import { sounds } from './audio_fx.js';

export class QuizManager {
  constructor(options = {}) {
    this.containerElement = options.containerElement;
    this.onQuizComplete = options.onQuizComplete || (() => {});

    this.currentAnimalKey = null;
    this.questions = [];
    this.currentQuestionIndex = 0;
    this.scoreEarnedInSession = 0;
    this.selectedOption = null;
    this.hasAnsweredCurrent = false;
    this.autoAdvanceTimer = null;
  }

  async startQuiz(animalKey) {
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    this.currentAnimalKey = animalKey;
    this.currentQuestionIndex = 0;
    this.scoreEarnedInSession = 0;
    this.selectedOption = null;
    this.hasAnsweredCurrent = false;

    this.renderLoading();

    const controller = new AbortController();
    const fetchTimeout = setTimeout(() => controller.abort(), 3000);

    try {
      const response = await fetch('/api/quiz/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ animalKey, count: 2 }),
        signal: controller.signal
      });
      clearTimeout(fetchTimeout);

      if (response.ok) {
        const data = await response.json();
        if (data && Array.isArray(data.questions) && data.questions.length >= 2) {
          this.questions = data.questions;
          this.renderQuestion();
          return;
        }
      }
    } catch (err) {
      clearTimeout(fetchTimeout);
      console.warn('Backend quiz fetch timed out/failed, using local verified bank:', err.message);
    }

    const bank = QUIZ_BANK[animalKey] || QUIZ_BANK.rusa_tutul;
    const shuffled = [...bank].sort(() => 0.5 - Math.random());
    this.questions = shuffled.slice(0, 2);

    this.renderQuestion();
  }

  renderLoading() {
    if (!this.containerElement) return;
    this.containerElement.innerHTML = `
      <div class="glass-panel" style="text-align: center; padding: 48px;">
        <div class="spinner"></div>
        <h3 style="font-size: 1.35rem; font-weight: 800; color: var(--primary-dark); margin-bottom: 8px;">
          Menyiapkan Kuis Edukasi Satwa...
        </h3>
        <p style="color: var(--text-secondary); font-size: 0.95rem;">
          Memuat 2 soal ilmiah seputar nama latin, ciri fisik, dan habitat...
        </p>
      </div>
    `;
  }

  renderQuestion() {
    if (!this.containerElement || this.questions.length === 0) return;

    const q = this.questions[this.currentQuestionIndex];
    const animal = ANIMALS[this.currentAnimalKey] || {};
    const questionNumber = this.currentQuestionIndex + 1;
    const totalQuestions = this.questions.length;

    this.hasAnsweredCurrent = false;
    this.selectedOption = null;

    const optionLetters = ['A', 'B', 'C', 'D'];

    this.containerElement.innerHTML = `
      <div class="quiz-arena-card glass-panel animate-fade-in">
        <div class="quiz-meta-bar">
          <div class="quiz-counter-tag">${animal.icon || '🐾'} Soal ${questionNumber} dari ${totalQuestions}</div>
          <div class="quiz-category-tag">${q.category || 'Biologi Satwa'}</div>
        </div>

        <div class="quiz-progress-track">
          <div class="quiz-progress-bar" style="width: ${(questionNumber / totalQuestions) * 100}%"></div>
        </div>

        <h3 class="quiz-question-title">${q.question}</h3>

        <div class="quiz-options-list" id="quiz-options-container">
          ${q.options
            .map(
              (opt, idx) => `
              <button class="quiz-choice-btn" data-index="${idx}">
                <span class="choice-key">${optionLetters[idx]}</span>
                <span class="choice-text">${opt}</span>
              </button>
            `
            )
            .join('')}
        </div>

        <div id="quiz-feedback-box" class="quiz-feedback-banner hidden"></div>

        <div style="display: flex; justify-content: flex-end;">
          <button id="btn-submit-answer" class="btn-primary" disabled>
            Kunci Jawaban 🎯
          </button>
        </div>
      </div>
    `;

    const choiceBtns = this.containerElement.querySelectorAll('.quiz-choice-btn');
    const submitBtn = this.containerElement.querySelector('#btn-submit-answer');

    choiceBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        if (this.hasAnsweredCurrent) return;
        sounds.playClick();

        choiceBtns.forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        this.selectedOption = parseInt(btn.dataset.index, 10);
        submitBtn.disabled = false;
      });
    });

    submitBtn.addEventListener('click', () => {
      this.evaluateAnswer();
    });
  }

  async evaluateAnswer() {
    if (this.selectedOption === null || this.hasAnsweredCurrent) return;

    const q = this.questions[this.currentQuestionIndex];
    const isCorrect = this.selectedOption === q.correctIndex;
    const feedbackBox = this.containerElement.querySelector('#quiz-feedback-box');
    const submitBtn = this.containerElement.querySelector('#btn-submit-answer');
    const choiceBtns = this.containerElement.querySelectorAll('.quiz-choice-btn');

    this.hasAnsweredCurrent = true;

    if (isCorrect) {
      sounds.playSuccess();
      this.scoreEarnedInSession += 10;
      choiceBtns[q.correctIndex].classList.add('correct');

      feedbackBox.className = 'quiz-feedback-banner feedback-success animate-pop';
      feedbackBox.innerHTML = `
        <div class="feedback-icon-box">🎉</div>
        <div class="feedback-text-box">
          <h4>Hebat! Jawaban Anda Benar (+10 Poin)</h4>
          <p>${q.explanation || 'Pengetahuan ilmiah Anda tentang satwa ini sangat akurat.'}</p>
        </div>
      `;
      feedbackBox.classList.remove('hidden');

      if (this.currentQuestionIndex + 1 < this.questions.length) {
        submitBtn.textContent = 'Lanjut ke Soal Berikutnya ➡️';
        submitBtn.disabled = false;
        submitBtn.onclick = () => {
          sounds.playClick();
          this.currentQuestionIndex++;
          this.renderQuestion();
        };
      } else {
        submitBtn.textContent = 'Buka Papan Peringkat & Koleksi 🏆';
        submitBtn.disabled = false;
        submitBtn.onclick = async () => {
          sounds.playSuccess();
          await this.completeSession();
        };
      }
    } else {
      sounds.playWrong();
      choiceBtns[this.selectedOption].classList.add('wrong');

      const hasNext = this.currentQuestionIndex + 1 < this.questions.length;

      feedbackBox.className = 'quiz-feedback-banner feedback-error animate-shake';
      feedbackBox.innerHTML = `
        <div class="feedback-icon-box">❌</div>
        <div class="feedback-text-box">
          <h4>Jawaban Salah (+0 Poin)</h4>
          <p>${hasNext ? 'Otomatis lanjut ke pertanyaan berikutnya...' : 'Menuju papan peringkat...'}</p>
        </div>
      `;
      feedbackBox.classList.remove('hidden');

      submitBtn.disabled = true;
      submitBtn.textContent = hasNext ? 'Melanjutkan ke Soal Berikutnya...' : 'Membuka Papan Peringkat...';

      this.autoAdvanceTimer = setTimeout(async () => {
        this.autoAdvanceTimer = null;
        if (hasNext) {
          this.currentQuestionIndex++;
          this.renderQuestion();
        } else {
          await this.completeSession();
        }
      }, 900);
    }
  }

  async completeSession() {
    const animal = ANIMALS[this.currentAnimalKey] || {};
    try {
      const updatedUser = await addPoints(this.scoreEarnedInSession, this.currentAnimalKey, animal.name);
      this.onQuizComplete({
        animalKey: this.currentAnimalKey,
        animalName: animal.name,
        pointsEarned: this.scoreEarnedInSession,
        user: updatedUser
      });
    } catch (err) {
      console.error('Failed to save quiz points:', err);
      this.onQuizComplete({
        animalKey: this.currentAnimalKey,
        animalName: animal.name,
        pointsEarned: this.scoreEarnedInSession,
        user: null
      });
    }
  }
}
