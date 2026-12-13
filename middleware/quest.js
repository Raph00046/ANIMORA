import crypto from 'node:crypto';

// ==========================================
// QUEST CONFIGURATION
// ==========================================

export const QUEST_DURATION_MS = 5 * 60 * 1000;
export const QUEST_TARGET_COUNT = 3;
export const POINTS_PER_ANSWER = 10;
export const MAX_QUEST_POINTS = 60;

export const ANIMAL_KEYS = Object.freeze([
    'ayam',
    'rusa_biasa',
    'bebek',
    'iguana',
    'merak',
    'burung_dara',
    'rusa_tutul',
    'angsa'
]);

const STATE_VERSION = 1;
const STATE_CONTEXT = 'animora-quest-v1';

// ==========================================
// ERROR HANDLING
// ==========================================

export class QuestError extends Error {
    constructor(message, code, status = 409) {
        super(message);

        this.name = 'QuestError';
        this.code = code;
        this.status = status;
    }
}

// ==========================================
// STATE ENCRYPTION
// ==========================================

function getEncryptionKey() {
    const secret = process.env.AUTH_SESSION_SECRET;

    if (!secret || secret.length < 32) {
        throw new Error(
            'AUTH_SESSION_SECRET belum dikonfigurasi.'
        );
    }

    return crypto
        .createHmac('sha256', secret)
        .update(STATE_CONTEXT)
        .digest();
}

export function sealState(state) {
    const iv = crypto.randomBytes(12);

    const cipher = crypto.createCipheriv(
        'aes-256-gcm',
        getEncryptionKey(),
        iv
    );

    cipher.setAAD(
        Buffer.from(STATE_CONTEXT)
    );

    const encrypted = Buffer.concat([
        cipher.update(
            JSON.stringify(state),
            'utf8'
        ),
        cipher.final()
    ]);

    const tag = cipher.getAuthTag();

    return Buffer.concat([
        iv,
        tag,
        encrypted
    ]).toString('base64url');
}

export function openState(token, userId) {
    if (
        typeof token !== 'string' ||
        token.length > 65536 ||
        !/^[A-Za-z0-9_-]+$/.test(token)
    ) {
        throw new QuestError(
            'State permainan tidak valid.',
            'INVALID_STATE',
            400
        );
    }

    const key = getEncryptionKey();

    try {
        const buffer = Buffer.from(
            token,
            'base64url'
        );

        if (buffer.length <= 28) {
            throw new Error('Invalid token length');
        }

        const iv = buffer.subarray(0, 12);
        const tag = buffer.subarray(12, 28);
        const encrypted = buffer.subarray(28);

        const decipher = crypto.createDecipheriv(
            'aes-256-gcm',
            key,
            iv
        );

        decipher.setAAD(
            Buffer.from(STATE_CONTEXT)
        );

        decipher.setAuthTag(tag);

        const decoded = Buffer.concat([
            decipher.update(encrypted),
            decipher.final()
        ]).toString('utf8');

        const state = JSON.parse(decoded);

        if (
            state.version !== STATE_VERSION ||
            state.userId !== String(userId)
        ) {
            throw new Error('Invalid state identity');
        }

        return refreshState(state);

    } catch {
        throw new QuestError(
            'State permainan tidak valid atau rusak.',
            'INVALID_STATE',
            400
        );
    }
}

// ==========================================
// RANDOMIZATION
// ==========================================

export function shuffle(items) {
    const result = [...items];

    for (let i = result.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);

        [result[i], result[j]] = [
            result[j],
            result[i]
        ];
    }

    return result;
}

// ==========================================
// INITIAL STATE
// ==========================================

export function createInitialState(userId) {
    return {
        version: STATE_VERSION,
        userId: String(userId),

        gameMode: null,

        explore: {
            animals: [],
            plants: []
        },

        quest: {
            sessionId: null,

            status: 'not_started',

            targets: [],
            completedAnimals: [],
            inProgressAnimals: [],

            points: 0,

            startedAt: null,
            endsAt: null,
            endedAt: null,

            completionReason: null,

            quiz: null,

            sync: {
                started: null,
                completed: null
            }
        }
    };
}

// ==========================================
// QUEST TIMER
// ==========================================

export function refreshState(state) {
    const quest = state.quest;

    if (
        quest.status === 'active' &&
        quest.endsAt !== null &&
        Date.now() >= quest.endsAt
    ) {
        quest.status = 'expired';
        quest.endedAt = quest.endsAt;
        quest.completionReason = 'timeout';
    }

    return state;
}

function questIsFinished(quest) {
    return (
        quest.status === 'completed' ||
        quest.status === 'expired'
    );
}

function currentTarget(state) {
    const quest = state.quest;

    if (questIsFinished(quest)) {
        return null;
    }

    return (
        quest.targets[
            quest.completedAnimals.length
        ] || null
    );
}

function requireActiveQuest(state) {
    refreshState(state);

    if (state.gameMode !== 'quest') {
        throw new QuestError(
            'Mode Quest belum dipilih.',
            'QUEST_REQUIRED'
        );
    }

    if (state.quest.status === 'expired') {
        throw new QuestError(
            'Waktu Quest telah habis.',
            'EXPLORATION_EXPIRED'
        );
    }

    if (state.quest.status === 'completed') {
        throw new QuestError(
            'Seluruh misi Quest telah selesai.',
            'EXPLORATION_COMPLETED'
        );
    }

    if (state.quest.status !== 'active') {
        throw new QuestError(
            'Pindai target Quest terlebih dahulu.',
            'SCAN_REQUIRED'
        );
    }
}

// ==========================================
// SELECT GAME MODE
// ==========================================

export function selectGameMode(state, mode) {
    refreshState(state);

    if (!['explore', 'quest'].includes(mode)) {
        throw new QuestError(
            'Mode permainan tidak valid.',
            'INVALID_MODE',
            400
        );
    }

    const quest = state.quest;

    if (
        mode === 'explore' &&
        quest.sessionId &&
        !questIsFinished(quest)
    ) {
        throw new QuestError(
            'Selesaikan Quest terlebih dahulu.',
            'QUEST_LOCKED'
        );
    }

    if (mode === 'quest') {
        if (questIsFinished(quest)) {
            throw new QuestError(
                'Quest sudah pernah diselesaikan.',
                'QUEST_ALREADY_FINISHED'
            );
        }

        if (!quest.sessionId) {
            quest.sessionId = crypto.randomUUID();

            quest.targets = shuffle(
                ANIMAL_KEYS
            ).slice(0, QUEST_TARGET_COUNT);

            quest.status = 'not_started';
        }
    }

    state.gameMode = mode;

    return state;
}

// ==========================================
// RECORD ANIMAL SCAN
// ==========================================

export function recordAnimalScan(
    state,
    animalKey
) {
    refreshState(state);

    if (!ANIMAL_KEYS.includes(animalKey)) {
        throw new QuestError(
            'Hewan tidak terdaftar.',
            'INVALID_ANIMAL',
            400
        );
    }

    if (state.gameMode === 'explore') {
        const alreadyCompleted =
            state.explore.animals.includes(animalKey);

        if (!alreadyCompleted) {
            state.explore.animals.push(animalKey);
        }

        return {
            allowed: true,
            justStarted: false,
            alreadyCompleted
        };
    }

    if (state.gameMode !== 'quest') {
        throw new QuestError(
            'Pilih mode permainan terlebih dahulu.',
            'MODE_REQUIRED'
        );
    }

    const quest = state.quest;

    if (questIsFinished(quest)) {
        throw new QuestError(
            'Quest telah berakhir.',
            quest.status === 'expired'
                ? 'EXPLORATION_EXPIRED'
                : 'EXPLORATION_COMPLETED'
        );
    }

    if (quest.completedAnimals.includes(animalKey)) {
        return {
            allowed: false,
            justStarted: false,
            alreadyCompleted: true,
            code: 'ANIMAL_ALREADY_COMPLETED'
        };
    }

    if (animalKey !== currentTarget(state)) {
        return {
            allowed: false,
            justStarted: false,
            alreadyCompleted: false,
            code: 'WRONG_TARGET'
        };
    }

    let justStarted = false;

    // Timer starts on the first correct target.
    if (quest.status === 'not_started') {
        quest.startedAt = Date.now();

        quest.endsAt =
            quest.startedAt + QUEST_DURATION_MS;

        quest.status = 'active';

        justStarted = true;
    }

    if (!quest.inProgressAnimals.includes(animalKey)) {
        quest.inProgressAnimals.push(animalKey);
    }

    return {
        allowed: true,
        justStarted,
        alreadyCompleted: false
    };
}

// ==========================================
// RECORD PLANT SCAN
// ==========================================

export function recordPlantScan(
    state,
    itemKey,
    catalogue
) {
    refreshState(state);

    if (state.gameMode !== 'explore') {
        throw new QuestError(
            'Pemindaian tumbuhan hanya untuk Explore.',
            'EXPLORE_REQUIRED'
        );
    }

    if (
        typeof itemKey !== 'string' ||
        !catalogue.some(p => p.key === itemKey)
    ) {
        throw new QuestError(
            'Tumbuhan tidak terdaftar.',
            'INVALID_PLANT',
            400
        );
    }

    const alreadyCompleted =
        state.explore.plants.includes(itemKey);

    if (!alreadyCompleted) {
        state.explore.plants.push(itemKey);
    }

    return {
        allowed: true,
        alreadyCompleted
    };
}

// ==========================================
// QUIZ VALIDATION
// ==========================================

export function validateQuizAccess(
    state,
    animalKey
) {
    requireActiveQuest(state);

    if (
        animalKey !== currentTarget(state) ||
        !state.quest.inProgressAnimals.includes(
            animalKey
        )
    ) {
        throw new QuestError(
            'Pindai target Quest yang benar.',
            'QUIZ_NOT_ALLOWED'
        );
    }

    return true;
}

function validQuestion(question) {
    return (
        question &&
        typeof question.question === 'string' &&
        Array.isArray(question.options) &&
        question.options.length === 4 &&
        question.options.every(
            option => typeof option === 'string'
        ) &&
        Number.isInteger(question.correctIndex) &&
        question.correctIndex >= 0 &&
        question.correctIndex <= 3
    );
}

// ==========================================
// PREPARE QUIZ
// ==========================================

export function prepareQuiz(
    state,
    animalKey,
    bank,
    source = 'curated_bank'
) {
    validateQuizAccess(state, animalKey);

    const quest = state.quest;

    if (
        quest.quiz &&
        quest.quiz.animalKey === animalKey
    ) {
        return getQuizPayload(state, true);
    }

    const valid = bank.filter(validQuestion);

    if (valid.length < 2) {
        throw new QuestError(
            'Bank soal tidak mencukupi.',
            'QUIZ_UNAVAILABLE',
            503
        );
    }

    const questions = shuffle(valid)
        .slice(0, 2)
        .map(question => {
            const order = shuffle([0, 1, 2, 3]);

            return {
                question: question.question,

                options: order.map(
                    i => question.options[i]
                ),

                correctIndex: order.indexOf(
                    question.correctIndex
                ),

                category: String(
                    question.category || 'Biologi Satwa'
                ),

                explanation: String(
                    question.explanation || ''
                )
            };
        });

    quest.quiz = {
        sessionId: crypto.randomUUID(),
        animalKey,
        source,

        questions,
        answeredQuestions: [],
        sessionPoints: 0
    };

    return getQuizPayload(state, false);
}

// ==========================================
// SAFE QUIZ PAYLOAD
// ==========================================

export function getQuizPayload(
    state,
    resumed = false
) {
    const quiz = state.quest.quiz;

    if (!quiz) {
        throw new QuestError(
            'Sesi kuis tidak tersedia.',
            'QUIZ_NOT_FOUND'
        );
    }

    return {
        source: resumed
            ? 'resumed_session'
            : quiz.source,

        animalKey: quiz.animalKey,
        sessionId: quiz.sessionId,
        resumed,

        answeredQuestions:
            quiz.answeredQuestions.map(
                answer => answer.questionIndex
            ),

        sessionPoints: quiz.sessionPoints,

        questions: quiz.questions.map(
            ({
                correctIndex,
                explanation,
                ...safe
            }) => safe
        )
    };
}

// ==========================================
// SUBMIT QUIZ ANSWER
// ==========================================

export function submitQuizAnswer(
    state,
    sessionId,
    questionIndex,
    selectedOption
) {
    requireActiveQuest(state);

    const quest = state.quest;
    const quiz = quest.quiz;

    if (!quiz || quiz.sessionId !== sessionId) {
        throw new QuestError(
            'Sesi kuis tidak valid.',
            'INVALID_QUIZ_SESSION'
        );
    }

    if (
        !Number.isInteger(questionIndex) ||
        questionIndex < 0 ||
        questionIndex > 1 ||
        !Number.isInteger(selectedOption) ||
        selectedOption < 0 ||
        selectedOption > 3
    ) {
        throw new QuestError(
            'Jawaban tidak valid.',
            'INVALID_ANSWER',
            400
        );
    }

    if (
        quiz.answeredQuestions.some(
            answer =>
                answer.questionIndex === questionIndex
        )
    ) {
        throw new QuestError(
            'Pertanyaan sudah dijawab.',
            'ALREADY_ANSWERED'
        );
    }

    if (
        questionIndex !==
        quiz.answeredQuestions.length
    ) {
        throw new QuestError(
            'Urutan pertanyaan tidak valid.',
            'INVALID_QUESTION_ORDER'
        );
    }

    const question = quiz.questions[questionIndex];

    const correct =
        selectedOption === question.correctIndex;

    const pointsEarned = correct
        ? POINTS_PER_ANSWER
        : 0;

    quiz.answeredQuestions.push({
        questionIndex,
        selectedOption,
        correct,
        pointsEarned
    });

    quiz.sessionPoints += pointsEarned;

    quest.points = Math.min(
        MAX_QUEST_POINTS,
        quest.points + pointsEarned
    );

    const quizCompleted =
        quiz.answeredQuestions.length === 2;

    let missionCompleted = false;

    const animalKey = quiz.animalKey;
    const sessionPoints = quiz.sessionPoints;

    if (quizCompleted) {
        quest.completedAnimals.push(animalKey);

        quest.inProgressAnimals =
            quest.inProgressAnimals.filter(
                key => key !== animalKey
            );

        quest.quiz = null;

        if (
            quest.completedAnimals.length ===
            QUEST_TARGET_COUNT
        ) {
            quest.status = 'completed';
            quest.endedAt = Date.now();

            quest.completionReason =
                'all_animals_completed';

            missionCompleted = true;
        }
    }

    return {
        correct,
        isCorrect: correct,

        correctIndex: question.correctIndex,
        explanation: question.explanation,

        pointsEarned,
        sessionPoints,

        totalPoints: quest.points,

        quizCompleted,
        missionCompleted,

        animalKey
    };
}

// ==========================================
// PUBLIC EXPLORATION STATE
// ==========================================

function iso(timestamp) {
    return timestamp === null
        ? null
        : new Date(timestamp).toISOString();
}

export function getExplorationState(state) {
    refreshState(state);

    const quest = state.quest;

    const isQuest =
        state.gameMode === 'quest';

    const completedAnimals = isQuest
        ? [...quest.completedAnimals]
        : [...state.explore.animals];

    const remainingSeconds =
        quest.status === 'active'
            ? Math.max(
                0,
                Math.ceil(
                    (quest.endsAt - Date.now()) / 1000
                )
            )
            : quest.status === 'not_started'
                ? 300
                : 0;

    return {
        gameMode: state.gameMode,

        sessionId: quest.sessionId,

        status: isQuest
            ? quest.status
            : state.gameMode === 'explore'
                ? 'active'
                : 'not_started',

        completionReason:
            quest.completionReason,

        totalPoints: isQuest
            ? quest.points
            : 0,

        questPoints: quest.points,
        questCompletedAnimals: [...quest.completedAnimals],
        questStatus: quest.status,

        questCompleted:
            questIsFinished(quest),

        questAnimals: [...quest.targets],

        currentTarget: isQuest
            ? currentTarget(state)
            : null,

        completedAnimals,

        completedCount:
            completedAnimals.length,

        inProgressAnimals: isQuest
            ? [...quest.inProgressAnimals]
            : [],

        completedPlants: [
            ...state.explore.plants
        ],

        startedAt: iso(quest.startedAt),
        endsAt: iso(quest.endsAt),
        endedAt: iso(quest.endedAt),

        remainingSeconds,

        durationSeconds:
            quest.startedAt !== null
                ? Math.max(
                    0,
                    Math.floor(
                        (
                            (quest.endedAt || Date.now()) -
                            quest.startedAt
                        ) / 1000
                    )
                )
                : 0
    };
}

// ==========================================
// NESAMATE QUEST SNAPSHOT
// ==========================================

export function getQuestSnapshot(state) {
    refreshState(state);

    return getExplorationState({
        ...state,
        gameMode: 'quest'
    });
}

// ==========================================
// SCANNER AUTHORIZATION
// ==========================================

export function validateScannerState(
    state,
    scannerType = 'animal'
) {
    refreshState(state);

    if (!state.gameMode) {
        throw new QuestError(
            'Pilih mode permainan terlebih dahulu.',
            'MODE_REQUIRED'
        );
    }

    if (
        scannerType === 'plant' &&
        state.gameMode !== 'explore'
    ) {
        throw new QuestError(
            'OCR hanya tersedia pada mode Explore.',
            'EXPLORE_REQUIRED',
            403
        );
    }

    if (
        state.gameMode === 'quest' &&
        questIsFinished(state.quest)
    ) {
        throw new QuestError(
            'Quest telah berakhir.',
            state.quest.status === 'expired'
                ? 'EXPLORATION_EXPIRED'
                : 'EXPLORATION_COMPLETED'
        );
    }

    return true;
}

// ==========================================
// RESPONSE BUNDLE
// ==========================================

export function buildStateBundle(state) {
    refreshState(state);

    return {
        exploration: getExplorationState(state),

        stateToken: sealState(state),

        nesamateSync: {
            started: state.quest.sync.started || {
                status: 'not_sent'
            },

            completed: state.quest.sync.completed || {
                status: 'not_sent'
            }
        }
    };
}