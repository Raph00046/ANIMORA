/**
 * Gamified Educational Quiz Manager
 * - 2 questions randomly selected per session from a 5-question verified bank
 * - Integrates with Express backend /api/quiz/generate (Gemini API)
 * - Fallbacks to verified local scientific bank if offline
 */

import { explorationEndCode, stateFetch } from './db.js';
import { ANIMALS } from './animals_data.js';

import { sounds } from './audio_fx.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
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

  cancel() {
    if (this.autoAdvanceTimer) {
      clearTimeout(this.autoAdvanceTimer);
      this.autoAdvanceTimer = null;
    }
    this.hasAnsweredCurrent = true;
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
    this.latestResult = null;

    this.renderLoading();

    this.sessionId = null;
    try {
      const response = await stateFetch('/api/quiz/generate',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({animalKey,count:2}),timeoutMs:15000});
      if(response.status===401){window.dispatchEvent(new Event('animora-session-expired'));return;}
      const data=await response.json();
      if(response.status===409 && (['EXPLORATION_EXPIRED', 'EXPLORATION_COMPLETED'].includes(explorationEndCode(data)))){
        window.dispatchEvent(new CustomEvent('animora-exploration-ended',{detail:{...data, code:explorationEndCode(data)}}));
        return;
      }
      if(!response.ok||!data.sessionId||data.questions?.length!==2)throw new Error(data.error||'Kuis tidak tersedia');
      this.sessionId=data.sessionId;
      this.questions=data.questions;
      this.scoreEarnedInSession=Number(data.sessionPoints)||0;
      const answered = Array.isArray(data.answeredQuestions) ? data.answeredQuestions : [];
      this.currentQuestionIndex = answered.includes(0) && !answered.includes(1) ? 1 : 0;
      if (data.exploration) {
        window.dispatchEvent(new CustomEvent('animora-exploration-updated',{detail:data}));
      }
      this.renderQuestion();
    }catch(e){this.renderFailure(e.name === 'TimeoutError' || e.name === 'AbortError' || e instanceof TypeError ? 'Koneksi ke server terganggu. Kembali ke pemindai untuk melanjutkan kuis. Timer Quest tetap berjalan.' : e.message);}
  }

  renderFailure(message){
    this.containerElement.innerHTML=`<div class="glass-panel" style="text-align:center; padding:28px;"><p style="margin-bottom:16px; font-weight:700; color:var(--primary-dark);">${esc(message)}</p><div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;"><button class="btn-primary" id="retry-quiz">Kembali ke Pemindai 📷</button> <button class="btn-secondary" id="quiz-profile">Lihat Papan Peringkat 🏆</button></div></div>`;
    this.containerElement.querySelector('#retry-quiz').onclick=()=>this.onQuizComplete({backToScanner:true});
    this.containerElement.querySelector('#quiz-profile').onclick=()=>this.onQuizComplete({});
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
          <div class="quiz-category-tag">${esc(q.category || 'Biologi Satwa')}</div>
        </div>

        <div class="quiz-progress-track">
          <div class="quiz-progress-bar" style="width: ${(questionNumber / totalQuestions) * 100}%"></div>
        </div>

        <h3 class="quiz-question-title">${esc(q.question)}</h3>

        <div class="quiz-options-list" id="quiz-options-container">
          ${q.options
            .map(
              (opt, idx) => `
              <button class="quiz-choice-btn" data-index="${idx}">
                <span class="choice-key">${optionLetters[idx]}</span>
                <span class="choice-text">${esc(opt)}</span>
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

    const feedbackBox = this.containerElement.querySelector('#quiz-feedback-box');
    const submitBtn = this.containerElement.querySelector('#btn-submit-answer');
    const choiceBtns = this.containerElement.querySelectorAll('.quiz-choice-btn');

    this.hasAnsweredCurrent = true;
    submitBtn.disabled=true;
    submitBtn.textContent='Memvalidasi jawaban...';
    let result;
    try {
      const response=await stateFetch('/api/quiz/answer',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionId:this.sessionId,questionIndex:this.currentQuestionIndex,selectedOption:this.selectedOption}),timeoutMs:15000});
      if(response.status===401){window.dispatchEvent(new Event('animora-session-expired'));return;}
      result=await response.json();
      if(response.status===409 && (['EXPLORATION_EXPIRED', 'EXPLORATION_COMPLETED'].includes(explorationEndCode(result)))){
        window.dispatchEvent(new CustomEvent('animora-exploration-ended',{detail:{...result, code:explorationEndCode(result)}}));
        return;
      }
      if(!response.ok)throw new Error(result.error||'Validasi gagal');
    }catch(e){this.renderFailure(e.name === 'TimeoutError' || e.name === 'AbortError' || e instanceof TypeError ? 'Koneksi ke server terganggu. Kembali ke pemindai untuk melanjutkan kuis. Timer Quest tetap berjalan.' : e.message);return;}
    this.latestResult=result;
    window.dispatchEvent(new CustomEvent('animora-exploration-updated',{detail:result}));
    const isCorrect=result.correct===true;
    this.scoreEarnedInSession=result.sessionPoints;
    q.correctIndex=result.correctIndex;q.explanation=result.explanation;


    if (isCorrect) {
      sounds.playSuccess();

      choiceBtns[q.correctIndex].classList.add('correct');

      feedbackBox.className = 'quiz-feedback-banner feedback-success animate-pop';
      feedbackBox.innerHTML = `
        <div class="feedback-icon-box">🎉</div>
        <div class="feedback-text-box">
          <h4>Hebat! Jawaban Anda Benar (+10 Poin)</h4>
          <p>${esc(q.explanation || 'Pengetahuan ilmiah Anda tentang satwa ini sangat akurat.')}</p>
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
        submitBtn.textContent = result.missionCompleted
          ? 'Lihat Hasil Eksplorasi 🏆'
          : 'Buka Papan Peringkat & Koleksi 🏆';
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
          <p>${hasNext ? 'Otomatis lanjut ke pertanyaan berikutnya...' : (result.missionCompleted ? 'Menuju ringkasan eksplorasi...' : 'Menuju papan peringkat...')}</p>
        </div>
      `;
      feedbackBox.classList.remove('hidden');

      submitBtn.disabled = true;
      submitBtn.textContent = hasNext
        ? 'Melanjutkan ke Soal Berikutnya...'
        : (result.missionCompleted ? 'Menyelesaikan Eksplorasi...' : 'Membuka Papan Peringkat...');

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
    this.onQuizComplete({
      animalKey: this.currentAnimalKey,
      pointsEarned: this.scoreEarnedInSession,
      result: this.latestResult
    });
  }
}
