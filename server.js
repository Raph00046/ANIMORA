
import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import crypto from 'crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import * as quest from './middleware/quest.js';
import { requireAuth, revokeSession, createSession, validateScannerRequest, limitAI } from './middleware/auth.js';
import {
  nesamateLogin,
  getNesaMateBootstrap,
  getNesaMateStatus,
  NESAMATE_RETURN_URL,
  ensureNesaMateStartedSynced,
  ensureNesaMateCompletedSynced
} from './middleware/nesamate.js';


dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Same-origin frontend and API. Reject cross-origin mutations.
const allowedOrigins = new Set([
  'https://animora.my.id',
  ...(process.env.VERCEL_URL ? [`https://${process.env.VERCEL_URL}`] : []),
  ...(process.env.VERCEL_PROJECT_PRODUCTION_URL ? [`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`] : []),
  ...(!process.env.VERCEL ? [`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`] : []),
  ...(process.env.APP_ALLOWED_ORIGINS || '').split(',').map(v => v.trim()).filter(Boolean)
]);
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.has(origin)) {
    return res.status(403).json({ error: 'Origin not allowed' });
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('Sec-Fetch-Site') === 'cross-site') {
    return res.status(403).json({ error: 'Cross-site request rejected' });
  }
  next();
});
app.use(express.json({ limit: '4mb' }));

// Temporary test access: a separate non-admin account, disabled by default.
const TEST_USER_ID = 'animora_internal_tester_v1';
function testEnabled() {
  return process.env.NODE_ENV !== 'production' && !process.env.VERCEL && process.env.ANIMORA_TEST_MODE === 'true' &&
    /^[a-f0-9]{64}$/.test(process.env.ANIMORA_TEST_PASSWORD || '');
}
function testPage(res, status = 200, message = '') {
  res.set({'Cache-Control':'no-store','Referrer-Policy':'same-origin',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"});
  return res.status(status).type('html').send(`<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ANIMORA Testing</title><style>body{font:16px system-ui;background:#e2e3dd;color:#1e3120;display:grid;place-items:center;min-height:95vh;margin:0}main{background:#faf8ed;padding:28px;border-radius:20px;width:min(340px,80vw)}input,button{box-sizing:border-box;width:100%;padding:12px;margin-top:12px;border-radius:8px}button{background:#416644;color:white;border:0}a{color:#416644}</style><main><h1>ANIMORA Testing</h1><p>Akses khusus pengujian internal.</p><p role="alert">${message}</p><form method="post" action="/api/auth/test"><label for="password">Password testing</label><input id="password" name="password" type="password" required maxlength="64" autocomplete="current-password"><button>Masuk testing</button></form><p><a href="/">Kembali ke ANIMORA</a></p></main></html>`);
}
app.get('/api/auth/test', (req,res) => testEnabled() ? testPage(res) : res.sendStatus(404));
app.post('/api/auth/test', express.urlencoded({extended:false,limit:'2kb'}), async (req,res) => {
  if (!testEnabled()) return res.sendStatus(404);
  const password = req.body?.password;
  if (typeof password !== 'string' || !/^[a-f0-9]{64}$/.test(password) ||
      !crypto.timingSafeEqual(Buffer.from(password),Buffer.from(process.env.ANIMORA_TEST_PASSWORD)))
    return testPage(res,401,'Password testing tidak valid.');
  try {
    await createSession({provider:'test'}, res);
    return res.redirect(303,'/');
  } catch {
    return testPage(res,503,'Database atau sesi tidak tersedia.');
  }
});


// Static frontend and Three.js browser modules.
const publicDir = path.join(__dirname, 'public');
app.use((req, res, next) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.query.t !== undefined) res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.static(publicDir));
app.use('/node_modules/three', express.static(path.join(__dirname, 'node_modules', 'three')));

// =========================================================================
// AUTHENTICATION HELPERS (PASSWORD HASHING & TERMINAL AUDIT LOGGING)
// =========================================================================

// State is encrypted by quest.js and stored by the browser.
function loadState(req,res,next) {
  try {
    const token = req.get('X-Animora-State');
    req.gameState = token ? quest.openState(token,req.auth.userId) : quest.createInitialState(req.auth.userId);
    next();
  } catch(e) { return stateError(req,res,e); }
}
function bundle(req) {
  const b = quest.buildStateBundle(req.gameState);
  const official = req.officialQuestStatus;
  const blocked = Boolean(official?.has_completed || (official?.has_started && !matchesOfficial(req.gameState, official)) || (req.auth.visitorId && !req.officialQuestStatusAvailable));
  return {...b, exploration:{...b.exploration, questBlocked:blocked, officialScore:official?.completed_score ?? null, officialDurationSeconds:official?.completed_duration_s ?? null}, ...officialStatusPayload(req), nesamateReturnUrl:NESAMATE_RETURN_URL};
}
function stateError(req,res,e) {
  if (!(e instanceof quest.QuestError)) console.error('[STATE]',e.message);
  return res.status(e instanceof quest.QuestError ? e.status : 503).json({error:e instanceof quest.QuestError ? e.message : 'Layanan permainan tidak tersedia.',code:e.code,...(req.gameState ? bundle(req) : {})});
}
function matchesOfficial(state, official) {
  return Boolean(official?.has_started && state.quest.startedAt !== null && state.quest.sessionId === official.session_id);
}
function reconcile(req) {
  const state = req.gameState, official = req.officialQuestStatus;
  if (!state || !official) return;
  const q = state.quest;
  if (!official.has_started && q.startedAt !== null) {
    state.quest = quest.createInitialState(state.userId).quest;
    if (state.gameMode === 'quest') state.gameMode = null;
  } else if (official.has_completed || (official.has_started && !matchesOfficial(state, official))) {
    if (state.gameMode === 'quest') state.gameMode = null;
    if (!matchesOfficial(state, official)) state.quest = quest.createInitialState(state.userId).quest;
  } else if (matchesOfficial(state, official)) {
    q.startedAt = Date.parse(official.started_at);
    q.endsAt = q.startedAt + quest.QUEST_DURATION_MS;
    if (q.status === 'expired' && Date.now() < q.endsAt) { q.status='active'; q.endedAt=null; q.completionReason=null; }
    if (q.status === 'expired') q.endedAt = q.endsAt;
    q.sync.started = {synced:true,status:'sent',eventId:`animora-start-${q.sessionId}`};
    quest.refreshState(state);
  }
}
async function syncQuest(req) {
  const state=req.gameState;
  if (!req.auth.visitorId || !state.quest.startedAt) return;
  if (!req.officialQuestStatusAvailable) throw new quest.QuestError('Status NesaMate belum tersedia.','NESAMATE_STATUS_UNAVAILABLE',503);
  if (!req.officialQuestStatus.has_started) {
    state.quest.sync.started=await ensureNesaMateStartedSynced({visitorId:req.auth.visitorId,exploration:quest.getQuestSnapshot(state)});
    // Read back even when POST failed: the event may have been committed.
    req.officialQuestStatus=await getNesaMateStatus(req.auth.visitorId);
    if (!matchesOfficial(state,req.officialQuestStatus) || req.officialQuestStatus.has_completed) {
      reconcile(req);
      throw new quest.QuestError('Sesi Quest belum terkonfirmasi atau sudah terkunci.','QUEST_REMOTE_CONFLICT',409);
    }
    reconcile(req);
  }
  if (!matchesOfficial(state,req.officialQuestStatus) || req.officialQuestStatus.has_completed) return;
  const snapshot=quest.getQuestSnapshot(state);
  if (['completed','expired'].includes(snapshot.status) && state.quest.sync.completed?.status !== 'sent') {
    state.quest.sync.completed=await ensureNesaMateCompletedSynced({visitorId:req.auth.visitorId,exploration:snapshot});
  }
}
async function readOfficialQuestStatus(req,res,next) {
  req.officialQuestStatus=null;
  req.officialQuestStatusAvailable=false;
  if (req.auth.profile.auth_provider === 'test') return next();
  const officialStart = performance.now();
  try {
    req.officialQuestStatus=await getNesaMateStatus(req.auth.visitorId);
    req.officialQuestStatusAvailable=true;
    reconcile(req);
  } catch(error) { console.warn('[NESAMATE] Status unavailable:',error.name); }
  res.append('Server-Timing', `nesamate_status;dur=${(performance.now()-officialStart).toFixed(1)}`);
  return next();
}
function officialStatusPayload(req) {
  return {officialQuestStatus:req.officialQuestStatus ?? null,officialQuestStatusAvailable: Boolean(req.officialQuestStatusAvailable),testMode:req.auth.profile.auth_provider==='test'};
}
function requireQuestPermission(req,res,next) {
  if (req.auth.profile.auth_provider==='test') return next();
  const mode=req.body?.mode ?? req.gameState.gameMode;
  if (mode==='explore' && req.path==='/api/game/mode' && (req.officialQuestStatus?.has_completed || (req.officialQuestStatus?.has_started && !matchesOfficial(req.gameState,req.officialQuestStatus)))) {
    req.gameState.gameMode='explore'; return res.json({success:true,...bundle(req)});
  }
  if (mode==='explore' && !req.path.startsWith('/api/quiz') && req.path!=='/api/nesamate/sync-completed') return next();
  if (!req.officialQuestStatusAvailable) return stateError(req,res,new quest.QuestError('Status NesaMate belum tersedia.','NESAMATE_STATUS_UNAVAILABLE',503));
  const official=req.officialQuestStatus;
  if (official.has_completed || (official.has_started && !matchesOfficial(req.gameState,official))) return stateError(req,res,new quest.QuestError('Quest terkunci. Hubungi panitia jika progres tidak tersedia.','QUEST_REMOTE_LOCKED',409));
  return next();
}
function scannerGate(type) {
  return (req,res,next)=>{
    try { quest.validateScannerState(req.gameState,type); next(); }
    catch(e) { stateError(req,res,e); }
  };
}
// =========================================================================
// AI PROXY (YOLOv8n + EfficientNetB0)
// =========================================================================

const AI_URL = 'https://api.animora.my.id';
const AI_KEY = (process.env.ANIMORA_API_KEY || '').trim();
const AI_ENGINE = 'fastapi_yolov8n_efficientnetb0';
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const CLASS_MAP = Object.freeze({ chicken:'ayam', deer:'rusa_biasa', duck:'bebek', iguana:'iguana', peacock:'merak', pigeon:'burung_dara', spotted_deer:'rusa_tutul', swan:'angsa' });

async function aiFetch(endpoint, options = {}) {
  return fetch(AI_URL + endpoint, {
    ...options, redirect: 'error',
    headers: { ...options.headers, 'X-API-Key': AI_KEY },
    signal: AbortSignal.timeout(endpoint === '/health' ? 3000 : 15000)
  });
}

async function getScannerStatusPayload() {
  const result = { engine: AI_ENGINE, ready: false, status: 'offline', busy: false, labels: CLASS_MAP };
  if (!AI_KEY) return result;
  try {
    const response = await aiFetch('/health');
    if (!response.ok) return result;
    const health = await response.json();
    result.ready = health.status === 'online' && health.classifier_online === true;
    result.status = result.ready ? 'online' : 'degraded';
    result.busy = health.busy === true;
  } catch { /* upstream unavailable */ }
  return result;
}

// Target 8 animals scientific reference data for server-side verification and Gemini prompts
const SCIENTIFIC_FACTS = {
  rusa_tutul: {
    nama: "Rusa Tutul (Axis Deer / Chital)",
    latin: "Axis axis",
    klasifikasi: "Mamalia, Herbivora, Ordo Artiodactyla, Famili Cervidae",
    habitat: "Hutan terbuka, savana, padang rumput, dan area penangkaran (seperti Istana Bogor)",
    makanan: "Rumput, daun semak, tunas pohon muda, dan kulit kayu halus",
    ciri: "Bulu coklat keemasan berbintik putih (tutul) permanen seumur hidup, tanduk jantan bercabang 3",
    reproduksi: "Vivipar (melahirkan), masa bunting 7-8 bulan, biasanya melahirkan 1 anak",
    fakta: "Bintik putihnya tidak pernah hilang saat dewasa, berfungsi sebagai kamuflase di bawah naungan dedaunan dan bersimbiosis dengan monyet langur."
  },
  rusa_biasa: {
    nama: "Rusa Biasa / Rusa Jawa / Sambar",
    latin: "Rusa timorensis / Rusa unicolor",
    klasifikasi: "Mamalia, Herbivora, Ordo Artiodactyla, Famili Cervidae",
    habitat: "Hutan musim, padang semak belukar, dan savana tropis Indonesia",
    makanan: "Rumput liar, daun semak, pucuk tanaman muda, serta lumut",
    ciri: "Bulu coklat keabu-abuan polos tanpa bintik, tubuh tegap berotot, tanduk jantan kokoh bertakuk",
    reproduksi: "Vivipar (melahirkan), masa bunting sekitar 8-9 bulan, melahirkan 1 anak",
    fakta: "Perenang ulung yang sanggup menyeberangi sungai lebar dan memiliki indra penciuman sangat tajam terhadap bau pemangsa."
  },
  iguana: {
    nama: "Iguana Hijau (Green Iguana)",
    latin: "Iguana iguana",
    klasifikasi: "Reptilia, Herbivora (Folivora), Ordo Squamata, Famili Iguanidae",
    habitat: "Kanopi hutan hujan tropis di dekat aliran air, danau, atau rawa-rawa",
    makanan: "Daun-daunan segar, bunga kembang sepatu, tunas tanaman, dan buah lunak",
    ciri: "Sisik hijau berserat dengan jajaran duri tajam di sepanjang punggung, gelambir dagu (dewlap) besar, cakar tajam",
    reproduksi: "Ovipar (bertelur), menghasilkan 20-70 butir telur di dalam liang tanah hangat",
    fakta: "Memiliki mata ketiga (parietal eye) di ubun-ubun kepala untuk mendeteksi bayangan pemangsa dari udara, dan sanggup jatuh dari ketinggian 12 meter ke air tanpa cedera."
  },
  merak: {
    nama: "Burung Merak (Green / Indian Peafowl)",
    latin: "Pavo muticus / Pavo cristatus",
    klasifikasi: "Aves, Omnivora, Ordo Galliformes, Famili Phasianidae",
    habitat: "Hutan terbuka, semak belukar, padang rumput savana dekat sumber air",
    makanan: "Biji-bijian, pucuk dedaunan, serangga, laba-laba, dan cacing",
    ciri: "Jambul mahkota tegak di kepala, ekor jantan sangat panjang mengembang seperti kipas raksasa dengan corak mata (ocelli) kemilau",
    reproduksi: "Ovipar (bertelur), bertelur 3-6 butir, masa pengeraman sekitar 28 hari",
    fakta: "Kilau zamrud bulu ekornya berasal dari warna struktural kristal fotonik mikroskopis yang membiaskan cahaya, bukan pigmen kimia."
  },
  burung_dara: {
    nama: "Burung Dara / Merpati (Rock Dove)",
    latin: "Columba livia",
    klasifikasi: "Aves, Herbivora / Granivora, Ordo Columbiformes, Famili Columbidae",
    habitat: "Tebing bebatuan, atap perkotaan, pedesaan, dan taman terbuka di seluruh dunia",
    makanan: "Biji-bijian, bulir jagung, gandum, gabah, dan kacang-kacangan kecil",
    ciri: "Bulu abu-abu kebiruan dengan kilau leher pelangi keunguan, dua garis hitam di sayap, dan tonjolan paruh (cere)",
    reproduksi: "Ovipar (bertelur), bertelur 2 butir dan dierami bergantian oleh induk jantan & betina selama 17-19 hari",
    fakta: "Mampu bernavigasi ribuan kilometer pulang ke rumah (homing) berkat kompas medan magnet bumi (magnetoreception) serta memproduksi susu tembolok (crop milk) untuk anaknya."
  },
  angsa: {
    nama: "Angsa Putih (Mute Swan)",
    latin: "Cygnus olor",
    klasifikasi: "Aves, Herbivora / Omnivora, Ordo Anseriformes, Famili Anatidae",
    habitat: "Danau air tawar berarus tenang, kolam besar, rawa, dan muara sungai bervegetasi",
    makanan: "Tanaman air, ganggang, akar teratai, serangga air, dan kecebong kecil",
    ciri: "Leher panjang lentur berbentuk huruf 'S', bulu putih bersih mengkilap, paruh oranye berbungkul hitam di pangkalnya",
    reproduksi: "Ovipar (bertelur), bertelur 4-7 butir di atas sarang apung tumpukan ranting",
    fakta: "Simbol kesetiaan sejati karena umumnya bermonogami (berpasangan seumur hidup), dan saat berenang berdampingan lehernya membentuk pola lambang hati."
  },
  ayam: {
    nama: "Ayam (Chicken)",
    latin: "Gallus gallus domesticus",
    klasifikasi: "Aves, Omnivora, Ordo Galliformes, Famili Phasianidae",
    habitat: "Pekarangan, peternakan, dan kawasan pedesaan; berkerabat dengan ayam hutan merah Asia Tenggara",
    makanan: "Biji-bijian, jagung, dedak, cacing tanah, serangga kecil, dan sayuran",
    ciri: "Jengger merah di atas kepala, pial di bawah paruh, sayap pendek, dan cakar kuat pengais tanah",
    reproduksi: "Ovipar (bertelur), mengerami 8-12 butir telur selama 21 hari",
    fakta: "Ayam satu famili dengan burung merak (Phasianidae) dan mampu mengingat lebih dari 100 wajah!"
  },
  bebek: {
    nama: "Bebek (Duck)",
    latin: "Anas platyrhynchos domesticus",
    klasifikasi: "Aves, Omnivora, Ordo Anseriformes, Famili Anatidae",
    habitat: "Kolam, sawah berair, rawa, dan tepi danau air tawar",
    makanan: "Tanaman air, keong kecil, cacing, serangga air, dan biji-bijian",
    ciri: "Paruh pipih lebar penyaring air, kaki berselaput renang, dan bulu berlapis minyak anti-air",
    reproduksi: "Ovipar (bertelur), bertelur 8-15 butir dengan masa pengeraman sekitar 28 hari",
    fakta: "Bulu bebek tetap kering saat berenang karena dilapisi minyak khusus dari kelenjar di pangkal ekor."
  }
};

// Fallback verified 5-question bank for each species
const FALLBACK_QUIZ_BANK = {
  rusa_tutul: [
    {
      id: "rt_1",
      question: "Apakah nama ilmiah (nama Latin) dari Rusa Tutul?",
      options: ["Axis axis", "Rusa timorensis", "Cervus elaphus", "Iguana iguana"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Nama ilmiah resmi Rusa Tutul adalah Axis axis yang berasal dari famili Cervidae."
    },
    {
      id: "rt_2",
      question: "Bagaimanakah pola bintik putih pada tubuh Rusa Tutul ketika mereka bertambah dewasa?",
      options: ["Akan memudar menjadi coklat polos", "Tetap bertahan permanen sepanjang hidupnya", "Berubah menjadi belang hitam", "Hanya muncul saat musim kawin"],
      correctIndex: 1,
      category: "Ciri Fisik",
      explanation: "Berbeda dari rusa lain yang kehilangan bintik saat dewasa, bintik putih Rusa Tutul bersifat permanen seumur hidup."
    },
    {
      id: "rt_3",
      question: "Bagaimanakah cara berkembang biak Rusa Tutul?",
      options: ["Ovipar (Bertelur)", "Vivipar (Melahirkan)", "Ovovivipar (Bertelur-melahirkan)", "Fragmentasi"],
      correctIndex: 1,
      category: "Cara Berkembang Biak",
      explanation: "Rusa Tutul adalah mamalia dan berkembang biak secara vivipar (melahirkan anak) dengan masa bunting 7-8 bulan."
    },
    {
      id: "rt_4",
      question: "Berdasarkan jenis makanannya, Rusa Tutul digolongkan ke dalam kelompok hewan apa?",
      options: ["Karnivora (Pemakan daging)", "Herbivora (Pemakan tumbuhan)", "Omnivora (Pemakan segala)", "Insektivora (Pemakan serangga)"],
      correctIndex: 1,
      category: "Makanan",
      explanation: "Rusa Tutul adalah herbivora yang mengonsumsi rumput, tunas muda, dedaunan, dan kulit pohon lunak."
    },
    {
      id: "rt_5",
      question: "Hewan apa yang sering menjalin simbiosis saling membantu dengan Rusa Tutul untuk mengawasi pemangsa?",
      options: ["Monyet Langur", "Burung Elang", "Harimau", "Katak Pohon"],
      correctIndex: 0,
      category: "Fakta Unik",
      explanation: "Rusa Tutul bekerja sama dengan monyet langur; monyet memberi sinyal bahaya dari atas pohon dan menjatuhkan buah untuk rusa."
    }
  ],
  rusa_biasa: [
    {
      id: "rb_1",
      question: "Apa nama ilmiah untuk Rusa Jawa / Rusa Biasa yang terdapat di Indonesia?",
      options: ["Rusa timorensis", "Axis axis", "Pavo muticus", "Cygnus olor"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Rusa Jawa memiliki nama ilmiah Rusa timorensis (juga berkerabat dengan Rusa unicolor / Sambar)."
    },
    {
      id: "rb_2",
      question: "Apa perbedaan fisik paling mencolok antara Rusa Biasa/Jawa dengan Rusa Tutul dewasa?",
      options: ["Rusa Biasa memiliki bulu coklat polos tanpa bintik putih", "Rusa Biasa memiliki sayap", "Rusa Tutul tidak memiliki tanduk", "Rusa Biasa berukuran sebesar tikus"],
      correctIndex: 0,
      category: "Ciri Fisik",
      explanation: "Bulu Rusa Biasa dewasa berwarna coklat keabu-abuan polos tanpa corak tutul putih seperti pada Axis axis."
    },
    {
      id: "rb_3",
      question: "Apakah kemampuan bertahan hidup unik yang dimiliki oleh Rusa Biasa / Jawa di habitat alaminya?",
      options: ["Mampu terbang tinggi", "Sangat pandai berenang melintasi sungai luas", "Bisa bernapas di dalam air", "Dapat mengubah warna bulu seperti bunglon"],
      correctIndex: 1,
      category: "Fakta Unik",
      explanation: "Rusa Jawa terkenal sebagai perenang yang tangguh dan mampu menyeberangi sungai hingga selat sempit mencari makanan."
    },
    {
      id: "rb_4",
      question: "Bagaimanakah sistem reproduksi Rusa Biasa / Jawa?",
      options: ["Bertelur di sarang pasir", "Melahirkan (Vivipar) dengan mengandung sekitar 8-9 bulan", "Membelah diri", "Bertelur dalam air"],
      correctIndex: 1,
      category: "Cara Berkembang Biak",
      explanation: "Rusa Jawa adalah mamalia vivipar yang melahirkan 1 ekor anak setelah masa kebuntingan sekitar 8 hingga 9 bulan."
    },
    {
      id: "rb_5",
      question: "Di tipe habitat manakah Rusa Biasa / Jawa paling sering ditemukan di Indonesia?",
      options: ["Padang es kutub", "Gurun pasir kering", "Hutan monsun, savana, dan padang rumput terbuka", "Palung laut dalam"],
      correctIndex: 2,
      category: "Habitat",
      explanation: "Rusa Jawa menyukai savana terbuka, padang rumput, dan tepi hutan musim seperti di Taman Nasional Baluran dan Alas Purwo."
    }
  ],
  iguana: [
    {
      id: "ig_1",
      question: "Termasuk ke dalam kelompok (kelas) hewan apakah Iguana Hijau?",
      options: ["Amfibia", "Mamalia", "Reptilia", "Aves"],
      correctIndex: 2,
      category: "Klasifikasi",
      explanation: "Iguana adalah hewan reptilia berdarah dingin (poikiloterm) yang termasuk ordo Squamata."
    },
    {
      id: "ig_2",
      question: "Apakah nama ilmiah dari Iguana Hijau?",
      options: ["Iguana iguana", "Varanus komodoensis", "Columba livia", "Axis axis"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Nama ilmiah dari Iguana Hijau adalah Iguana iguana."
    },
    {
      id: "ig_3",
      question: "Apa fungsi dari 'mata ketiga' (parietal eye) yang ada di bagian atas kepala Iguana?",
      options: ["Melihat warna bunga di kegelapan", "Mendeteksi perubahan intensitas cahaya dan bayangan pemangsa dari atas", "Menghasilkan air mata untuk minum", "Menembakkan racun pertahanan"],
      correctIndex: 1,
      category: "Ciri Fisik",
      explanation: "Parietal eye di puncak kepala iguana peka terhadap perubahan cahaya untuk mendeteksi ancaman burung pemangsa dari langit."
    },
    {
      id: "ig_4",
      question: "Bagaimanakah cara berkembang biak Iguana Hijau betina?",
      options: ["Vivipar (Melahirkan)", "Ovipar (Bertelur) dengan mengubur 20-70 butir telur di tanah", "Membelah tunas", "Partenogenesis penuh"],
      correctIndex: 1,
      category: "Cara Berkembang Biak",
      explanation: "Iguana berkembang biak dengan bertelur (ovipar). Telur-telur diletakkan di dalam liang tanah yang hangat."
    },
    {
      id: "ig_5",
      question: "Apakah makanan utama Iguana Hijau di alam liar?",
      options: ["Daging rusa dan kelinci", "Dedaunan hijau, bunga, tunas pohon, dan buah-buahan (Herbivora)", "Ikan laut besar", "Bangkai hewan"],
      correctIndex: 1,
      category: "Makanan",
      explanation: "Iguana Hijau adalah herbivora sejati (folivora) yang memakan daun hijau, bunga seperti kembang sepatu, dan buah segar."
    }
  ],
  merak: [
    {
      id: "mk_1",
      question: "Apakah nama ilmiah dari Merak Hijau yang merupakan spesies asli Indonesia (Jawa)?",
      options: ["Pavo muticus", "Pavo cristatus", "Gallus gallus", "Cygnus olor"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Merak Hijau Jawa memiliki nama ilmiah Pavo muticus, sedangkan Merak Biru asal India adalah Pavo cristatus."
    },
    {
      id: "mk_2",
      question: "Mengapa bulu ekor Burung Merak jantan dapat memancarkan kilau warna-warni metalik yang indah?",
      options: ["Karena dilapisi minyak fosfor beracun", "Akibat struktur mikro kristal fotonik yang membiaskan cahaya (warna struktural)", "Karena memakan serangga bercahaya", "Hanya ilusi mata kamera"],
      correctIndex: 1,
      category: "Ciri Fisik",
      explanation: "Warna kemilau bulu merak tercipta dari warna struktural (refleksi kisi nano kristal) yang membiaskan cahaya matahari."
    },
    {
      id: "mk_3",
      question: "Bagaimanakah cara perkembangbiakan Burung Merak?",
      options: ["Ovipar (Bertelur)", "Vivipar (Melahirkan)", "Ovovivipar", "Membelah diri"],
      correctIndex: 0,
      category: "Cara Berkembang Biak",
      explanation: "Sebagai bagian dari kelas Aves (unggas), Burung Merak bertelur (ovipar) sebanyak 3-6 butir per sarang."
    },
    {
      id: "mk_4",
      question: "Berdasarkan jenis makanannya, Burung Merak termasuk ke dalam jenis hewan apa?",
      options: ["Herbivora murni", "Karnivora murni", "Omnivora (pemakan biji, pucuk daun, dan serangga/kadal kecil)", "Piscivora murni"],
      correctIndex: 2,
      category: "Makanan",
      explanation: "Burung Merak adalah omnivora yang menyantap biji-bijian, pucuk tanaman, cacing, serangga, serta reptil kecil."
    },
    {
      id: "mk_5",
      question: "Apa tujuan utama Merak jantan melebarkan bulu ekornya yang menyerupai kipas raksasa?",
      options: ["Untuk menakut-nakuti angin kencang", "Menarik perhatian merak betina saat musim kawin dan mengintimidasi lawan", "Membantu meluncur terbang tinggi ke angkasa", "Menyerap panas matahari di malam hari"],
      correctIndex: 1,
      category: "Fakta Unik",
      explanation: "Kipas bulu ekor merak yang memukau dipamerkan untuk ritual memikat betina (courtship display) serta memamerkan kebugaran fisiknya."
    }
  ],
  burung_dara: [
    {
      id: "bd_1",
      question: "Apakah nama ilmiah internasional untuk Burung Dara / Merpati Batu?",
      options: ["Columba livia", "Streptopelia chinensis", "Pavo muticus", "Axis axis"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Nama ilmiah Burung Dara / Merpati adalah Columba livia dari famili Columbidae."
    },
    {
      id: "bd_2",
      question: "Bagaimanakah Burung Dara mampu bernavigasi dan menemukan jalan pulang dari jarak ribuan kilometer?",
      options: ["Mengikuti jejak aroma makanan", "Menggunakan sensor magnetoresepsi terhadap medan magnet bumi dan posisi matahari", "Melihat peta jalan kota", "Mengikuti arah angin laut semata"],
      correctIndex: 1,
      category: "Fakta Unik",
      explanation: "Burung Dara dibekali kemampuan magnetoreception (mendeteksi medan geomagnetik bumi) dan orientasi matahari untuk pulang."
    },
    {
      id: "bd_3",
      question: "Apakah nutrisi unik yang diproduksi oleh induk Burung Dara jantan dan betina untuk memberi makan anaknya?",
      options: ["Susu tembolok (Crop milk)", "Madu bunga", "Enzim liur beralkohol", "Air empedu manis"],
      correctIndex: 0,
      category: "Cara Berkembang Biak",
      explanation: "Induk Burung Dara memproduksi cairan khusus kaya protein dan lemak bernama crop milk (susu tembolok) dari lapisan temboloknya."
    },
    {
      id: "bd_4",
      question: "Berapa butir telur yang umumnya dihasilkan oleh seekor Burung Dara betina dalam satu periode bertelur?",
      options: ["10-15 butir", "2 butir", "50 butir", "Hanya 1 butir setiap 5 tahun"],
      correctIndex: 1,
      category: "Cara Berkembang Biak",
      explanation: "Burung Dara hampir selalu menelurkan 2 butir telur putih yang dierami bergantian oleh induk jantan dan betina."
    },
    {
      id: "bd_5",
      question: "Apakah makanan pokok Burung Dara di alam maupun perkotaan?",
      options: ["Daging hewan segar", "Biji-bijian, jagung, gandum, dan kacang-kacangan (Granivora)", "Ikan air asin", "Daun beracun"],
      correctIndex: 1,
      category: "Makanan",
      explanation: "Burung Dara adalah granivora yang mengonsumsi aneka biji-bijian, bulir jagung, beras, gandum, dan kacang kecil."
    }
  ],
  angsa: [
    {
      id: "ag_1",
      question: "Apakah nama ilmiah dari Angsa Putih (Mute Swan)?",
      options: ["Cygnus olor", "Anas platyrhynchos", "Pavo cristatus", "Columba livia"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Nama ilmiah Angsa Putih yang anggun adalah Cygnus olor dari famili Anatidae."
    },
    {
      id: "ag_2",
      question: "Apakah ciri khas bentuk leher dan paruh yang dimiliki oleh Angsa Putih (Cygnus olor)?",
      options: ["Leher pendek kaku dengan paruh hijau", "Leher melengkung anggun membentuk huruf 'S' dan paruh oranye berbungkul hitam", "Leher berbulu merah darah tanpa paruh", "Paruh berkantung raksasa seperti pelikan"],
      correctIndex: 1,
      category: "Ciri Fisik",
      explanation: "Cygnus olor memiliki leher berbentuk 'S' yang sangat khas, bulu putih mulus, dan paruh oranye dengan tonjolan hitam di pangkalnya."
    },
    {
      id: "ag_3",
      question: "Mengapa Angsa sering dijadikan simbol cinta dan kesetiaan abadi dalam berbagai budaya dunia?",
      options: ["Karena mereka tidak pernah tidur", "Karena angsa bersifat monogami dan biasanya berpasangan seumur hidup", "Karena mereka hanya makan kelopak mawar", "Karena angsa bisa bernyanyi merdu"],
      correctIndex: 1,
      category: "Fakta Unik",
      explanation: "Angsa dikenal sangat setia dan menjalin ikatan monogami seumur hidup (mate for life) dengan pasangannya."
    },
    {
      id: "ag_4",
      question: "Bagaimanakah cara reproduksi Angsa Putih?",
      options: ["Melahirkan di dalam air", "Bertelur (Ovipar) sebanyak 4-7 butir di sarang apung", "Membelah diri", "Bertelur di puncak pohon pinus"],
      correctIndex: 1,
      category: "Cara Berkembang Biak",
      explanation: "Angsa berkembang biak secara ovipar (bertelur) dengan meletakkan 4-7 butir telur di sarang besar terapung dekat tepi danau."
    },
    {
      id: "ag_5",
      question: "Apakah jenis makanan yang paling disukai Angsa di habitat danau atau perairan tawar?",
      options: ["Tanaman air, akar teratai, ganggang, dan invertebrata kecil", "Daging sapi kering", "Buah kelapa keras", "Kayu gelondongan"],
      correctIndex: 0,
      category: "Makanan",
      explanation: "Angsa membenamkan kepalanya ke air untuk mencabut tanaman air, ganggang, akar teratai, serta menangkap serangga air."
    }
  ],
  ayam: [
    {
      id: "ay_1",
      question: "Apakah nama ilmiah dari Ayam peliharaan?",
      options: ["Gallus gallus domesticus", "Anas platyrhynchos", "Pavo muticus", "Columba livia"],
      correctIndex: 0,
      category: "Nama Ilmiah",
      explanation: "Nama ilmiah Ayam adalah Gallus gallus domesticus dari famili Phasianidae."
    },
    {
      id: "ay_2",
      question: "Berapa hari rata-rata induk Ayam mengerami telurnya hingga menetas?",
      options: ["7 hari", "21 hari", "45 hari", "60 hari"],
      correctIndex: 1,
      category: "Cara Berkembang Biak",
      explanation: "Telur ayam dierami secara ovipar selama sekitar 21 hari."
    }
  ],
  bebek: [
    {
      id: "bb_1",
      question: "Mengapa bulu Bebek tidak mudah basah saat berenang di air?",
      options: ["Dilapisi minyak anti-air alami dari kelenjar ekor", "Terbuat dari lilin padat", "Tidak pernah menyentuh air", "Mengandung garam laut"],
      correctIndex: 0,
      category: "Fakta Unik",
      explanation: "Bebek melapisi bulunya dengan minyak dari kelenjar uropigial sehingga air tidak meresap."
    },
    {
      id: "bb_2",
      question: "Apa fungsi utama kaki berselaput pada Bebek?",
      options: ["Memanjat batang pohon", "Mendayung dan berenang lincah di air", "Menggali batu", "Menerkam mangsa di udara"],
      correctIndex: 1,
      category: "Ciri Fisik",
      explanation: "Selaput di sela jari kaki bebek berfungsi seperti dayung saat berenang."
    }
  ]
};

// API: System status and Gemini + Scanner (YOLOv8n + EfficientNetB0) readiness
app.get('/api/status', async (req, res) => {
  const scanner = await getScannerStatusPayload();
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  res.json({
    status: 'online',
    appName: 'AI Animal Face Detector & 3D Animal Companion',
    geminiActive: hasGeminiKey,
    scanner,
    keras: scanner,
    animals: Object.keys(SCIENTIFIC_FACTS).map(key => ({
      key,
      name: SCIENTIFIC_FACTS[key].nama,
      scientificName: SCIENTIFIC_FACTS[key].latin
    }))
  });
});

// =========================================================================
// AUTHENTICATION ENDPOINTS (EMAIL/PASSWORD + GOOGLE OAUTH + LOGOUT)
// =========================================================================

app.get('/api/auth/config', (req, res) => {
  res.json({googleConfigured:false, googleClientId:'', authProvider:'nesamate'});
});
app.post('/api/auth/nesamate', nesamateLogin);
app.post(['/api/auth/register','/api/auth/login','/api/auth/google'], (req,res) =>
  res.status(410).json({error:'Silakan masuk melalui aplikasi NesaMate'}));

app.get('/api/auth/me', requireAuth, loadState, readOfficialQuestStatus, async (req,res)=>{
  try { if(matchesOfficial(req.gameState,req.officialQuestStatus) && !req.officialQuestStatus.has_completed) await syncQuest(req); } catch(e) { console.warn('[NESAMATE] Refresh sync failed',e.name); }
  const b=bundle(req);
  res.json({user:{id:req.auth.userId,name:req.auth.displayName,role:'user',authProvider:req.auth.profile.auth_provider,nesamateVisitorId:req.auth.visitorId,totalPoints:b.exploration.totalPoints,scannedAnimals:b.exploration.completedAnimals,sessionsCount:b.exploration.completedCount,...b,...officialStatusPayload(req)},...b,...officialStatusPayload(req)});
});
app.get('/api/exploration/state',requireAuth,loadState,readOfficialQuestStatus,async(req,res)=>{
  try { if(req.officialQuestStatusAvailable && matchesOfficial(req.gameState,req.officialQuestStatus)) await syncQuest(req); res.json(bundle(req)); } catch(e){stateError(req,res,e);}
});
app.get('/api/nesamate/status',requireAuth,readOfficialQuestStatus,(req,res)=>{
  const payload=officialStatusPayload(req);
  res.status(payload.testMode || payload.officialQuestStatusAvailable ? 200 : 503).json(payload);
});
app.post('/api/game/mode',requireAuth,loadState,readOfficialQuestStatus,requireQuestPermission,(req,res)=>{
  try { quest.selectGameMode(req.gameState,req.body?.mode); res.json({success:true,...bundle(req)}); } catch(e){stateError(req,res,e);}
});
const plantCatalogue=JSON.parse(readFileSync(new URL('./data/plants.json',import.meta.url),'utf8'));
app.get('/api/plants',requireAuth,(req,res)=>res.json(plantCatalogue));
app.post('/api/exploration/plant-scan',requireAuth,loadState,(req,res)=>{
  try { const result=quest.recordPlantScan(req.gameState,req.body?.itemKey,plantCatalogue); res.json({...result,...bundle(req)}); } catch(e){stateError(req,res,e);}
});
app.post('/api/exploration/scan',requireAuth,loadState,readOfficialQuestStatus,requireQuestPermission,async(req,res)=>{
  try { const result=quest.recordAnimalScan(req.gameState,req.body?.animalKey); if(req.gameState.gameMode==='quest') await syncQuest(req); res.json({...result,...bundle(req)}); } catch(e){stateError(req,res,e);}
});
app.post('/api/nesamate/sync-completed',requireAuth,loadState,readOfficialQuestStatus,requireQuestPermission,async(req,res)=>{
  try {
    const snapshot=quest.getQuestSnapshot(req.gameState);
    if (!['completed','expired'].includes(snapshot.status)) return res.status(409).json({error:'Quest belum selesai.',...bundle(req)});
    await syncQuest(req);
    const result=req.gameState.quest.sync.completed || {synced:false,status:'skipped'};
    res.json({...result,...bundle(req)});
  } catch(e){stateError(req,res,e);}
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    await revokeSession(req, res);
    return res.json({ success: true, message: 'Berhasil logout dari akun.' });
  } catch (err) {
    console.error('[AUTH] Logout failed:', err.message);
    return res.status(503).json({ error: 'Gagal mengakhiri sesi.' });
  }
});


// =========================================================================
// SCANNER AI ENDPOINTS (YOLOv8n NANO + EfficientNetB0)
// =========================================================================

app.get(['/api/scanner/status', '/api/keras/status'], async (req, res) => {
  res.json(await getScannerStatusPayload());
});

app.get('/api/scanner/yolo-model', (req, res) => res.status(410).json({ error: 'Inference moved to server' }));

async function handleFastAPIPredict(req, res) {
  const input = req.body?.imageBase64;
  if (typeof input !== 'string' || !input) return res.status(400).json({error:'imageBase64 wajib dikirim.'});
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input);
  const encoded = match ? match[2] : input;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) return res.status(400).json({error:'Base64 tidak valid.'});
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) return res.status(413).json({error:'Maksimum gambar 2 MiB.'});
  let mime;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mime = 'jpeg';
  else if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) mime = 'png';
  else if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') mime = 'webp';
  else return res.status(415).json({error:'Format gambar tidak didukung.'});
  if (!AI_KEY) return res.status(503).json({error:'AI belum dikonfigurasi.'});
  // Explicit multipart buffer guarantees Content-Length for FastAPI middleware.
  const boundary = 'animora-' + crypto.randomBytes(16).toString('hex');
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="frame.${mime}"\r\nContent-Type: image/${mime}\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  try {
    const upstreamStart = performance.now();
    const upstream = await aiFetch('/predict', {method:'POST', body, headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`, 'Content-Length':String(body.length)}});
    if (upstream.status === 429) { res.setHeader('Retry-After','1'); return res.status(429).json({error:'AI sedang sibuk.'}); }
    if ([400,413,415,422].includes(upstream.status)) return res.status(upstream.status).json({error:'Gambar ditolak oleh AI.'});
    if (!upstream.ok) return res.status(503).json({error:'Layanan AI tidak tersedia.'});
    const data = await upstream.json();
    if (data.status !== 'success' || typeof data.detected !== 'boolean' || typeof data.accepted !== 'boolean') return res.status(502).json({error:'Respons AI tidak valid.'});
    const accepted = data.detected && data.accepted && Object.hasOwn(CLASS_MAP,data.label) && Number.isFinite(data.confidence) && data.confidence >= 0.65 && data.confidence <= 1;
    const timing = {auth_ms:Math.round(req.scanTiming.gate),rate_ms:0,validation_ms:Math.round(req.scanTiming.gate),validation_mode:"signed_state",upstream_ms:Math.round(performance.now()-upstreamStart),proxy_ms:Math.round(performance.now()-req.scanTiming.start)};
    console.info('[SCAN_TIMING]', JSON.stringify({...timing,gpu_pipeline_ms:data.total_ms,accepted}));
    return res.json({...data, timing, available:true, accepted, label:accepted ? data.label : 'unknown', animalKey:accepted ? CLASS_MAP[data.label] : null});
  } catch (error) {
    const timeout = error.name === 'TimeoutError' || error.name === 'AbortError';
    return res.status(timeout ? 504 : 503).json({error:timeout ? 'AI timeout.' : 'Layanan AI tidak tersedia.'});
  }
}
app.post(['/api/scanner/predict', '/api/keras/predict'],
  (req,res,next)=>{req.scanTiming={start:performance.now()};next();},
  (req,res,next)=>validateScannerRequest(req,res,next,testEnabled()),
  // Inference only: authenticated, rate-limited, encrypted state.
  // Official status remains mandatory on Quest mutations (scan, quiz, mode, sync).
  loadState, scannerGate('animal'), handleFastAPIPredict);

async function handleOCR(req, res) {
  const input = req.body?.imageBase64;
  if (typeof input !== 'string' || !input) return res.status(400).json({error:'imageBase64 wajib dikirim.'});
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(input);
  const encoded = match ? match[2] : input;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) return res.status(400).json({error:'Base64 tidak valid.'});
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > MAX_IMAGE_BYTES) return res.status(413).json({error:'Maksimum gambar 2 MiB.'});
  let mime;
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) mime = 'jpeg';
  else if (bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) mime = 'png';
  else if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') mime = 'webp';
  else return res.status(415).json({error:'Format gambar tidak didukung.'});
  if (!AI_KEY) return res.status(503).json({error:'AI belum dikonfigurasi.'});
  // Explicit multipart buffer guarantees Content-Length for FastAPI middleware.
  const boundary = 'animora-' + crypto.randomBytes(16).toString('hex');
  const body = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="frame.${mime}"\r\nContent-Type: image/${mime}\r\n\r\n`), bytes, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  try {
    const upstreamStart = performance.now();
    const upstream = await aiFetch(req.path.endsWith('/detect') ? '/detect' : '/recognize', {method:'POST', body, headers:{'Content-Type':`multipart/form-data; boundary=${boundary}`, 'Content-Length':String(body.length)}});
    if (upstream.status === 429) { res.setHeader('Retry-After','1'); return res.status(429).json({error:'AI sedang sibuk.'}); }
    if ([400,413,415,422].includes(upstream.status)) return res.status(upstream.status).json({error:'Gambar ditolak oleh AI.'});
    if (!upstream.ok) return res.status(503).json({error:'Layanan AI tidak tersedia.'});
    const data = await upstream.json();
    if (data.success !== true) return res.status(502).json({error:'Respons OCR tidak valid.'});
    if (req.path.endsWith('/detect')) {
      if (typeof data.text_detected !== 'boolean') return res.status(502).json({error:'Respons OCR tidak valid.'});
      return res.json({text_detected:data.text_detected});
    }
    if (typeof data.matched !== 'boolean') return res.status(502).json({error:'Respons OCR tidak valid.'});
    const plant = data.matched ? plantCatalogue.find(p => p.key === data.plant?.key) : null;
    if (data.matched && !plant) return res.status(502).json({error:'Katalog OCR tidak sesuai.'});
    return res.json({matched:!!plant, plant:plant || null});
  } catch (error) {
    const timeout = error.name === 'TimeoutError' || error.name === 'AbortError';
    return res.status(timeout ? 504 : 503).json({error:timeout ? 'AI timeout.' : 'Layanan AI tidak tersedia.'});
  }
}
app.post(['/api/ocr/detect','/api/ocr/recognize'],
  (req,res,next)=>{req.scanTiming={start:performance.now()};next();},
  (req,res,next)=>validateScannerRequest(req,res,next,testEnabled()),
  loadState, scannerGate('plant'),
  handleOCR);

// API: Get animal educational profile
app.get('/api/animals/:key', (req, res) => {
  const key = req.params.key;
  if (!SCIENTIFIC_FACTS[key]) {
    return res.status(404).json({ error: 'Hewan tidak ditemukan' });
  }
  res.json({ key, ...SCIENTIFIC_FACTS[key] });
});

// In-memory cache & fast timeout for Gemini quiz generation
const GEMINI_QUIZ_CACHE = new Map();
const GEMINI_TIMEOUT_MS = 2500;

async function createQuiz(req,res,source,animalKey,bank) {
  const result=quest.prepareQuiz(req.gameState,animalKey,bank,source);
  return res.json({...result,...bundle(req)});
}
app.post('/api/quiz/answer',requireAuth,limitAI,loadState,readOfficialQuestStatus,requireQuestPermission,async(req,res)=>{
  try {
    const {sessionId,questionIndex,selectedOption}=req.body||{};
    const result=quest.submitQuizAnswer(req.gameState,sessionId,questionIndex,selectedOption);
    if(result.missionCompleted) await syncQuest(req);
    res.json({...result,...bundle(req),syncResult:req.gameState.quest.sync.completed});
  } catch(e){stateError(req,res,e);}
});

// API: Generate / get verified quiz questions
app.post('/api/quiz/generate', requireAuth, limitAI, loadState, readOfficialQuestStatus, requireQuestPermission, async (req, res) => {
  try {
    const { animalKey, count = 2 } = req.body || {};
    if (!Number.isInteger(count) || count !== 2 || !Object.hasOwn(SCIENTIFIC_FACTS, animalKey)) {
      return res.status(400).json({ error: 'Parameter kuis tidak valid' });
    }
    const facts = SCIENTIFIC_FACTS[animalKey];

    if (!facts) {
      return res.status(400).json({ error: 'Spesies hewan tidak valid' });
    }

    quest.validateQuizAccess(req.gameState,animalKey);
    const fallbackQuestions=FALLBACK_QUIZ_BANK[animalKey]||[];
    if(req.gameState.quest.quiz) return await createQuiz(req,res,'resumed_session',animalKey,fallbackQuestions);

    const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : null;

    // Return cached Gemini questions immediately if fresh (< 10 mins)
    const cached = GEMINI_QUIZ_CACHE.get(animalKey);
    if (cached && (Date.now() - cached.createdAt < 10 * 60 * 1000)) {
      const shuffled = [...cached.questions].sort(() => 0.5 - Math.random());
      return await createQuiz(req, res, 'gemini_api_cached', animalKey, shuffled);
    }

    // If Gemini API is available, try generating with a strict 2.5s timeout so UI never hangs
    if (apiKey) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), GEMINI_TIMEOUT_MS);

      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `Anda adalah ahli biologi dan edukator sains untuk aplikasi Web AR anak-anak dan pelajar "AI Animal Face Detector & 3D Animal Companion".
Buatkan 5 soal kuis pilihan ganda yang akurat, terverifikasi, dan edukatif berdasarkan fakta ilmiah hewan berikut:
- Nama Hewan: ${facts.nama}
- Nama Ilmiah: ${facts.latin}
- Klasifikasi: ${facts.klasifikasi}
- Habitat: ${facts.habitat}
- Makanan: ${facts.makanan}
- Ciri-ciri Fisik: ${facts.ciri}
- Cara Berkembang Biak: ${facts.reproduksi}
- Fakta Unik: ${facts.fakta}

Setiap soal HARUS memiliki:
1. "id": string unik (misal "gemini_1")
2. "question": pertanyaan pilihan ganda yang jelas dalam Bahasa Indonesia
3. "options": array tepat 4 pilihan jawaban string [A, B, C, D]
4. "correctIndex": integer 0, 1, 2, atau 3 penunjuk jawaban yang benar
5. "explanation": penjelasan ilmiah singkat dan ramah yang menjelaskan mengapa jawaban itu benar serta memberi edukasi saat user salah
6. "category": salah satu dari ["Nama Ilmiah", "Habitat", "Makanan", "Ciri Fisik", "Cara Berkembang Biak", "Fakta Unik"]

KEMBALIKAN HANYA JSON MURNI tanpa markdown backticks:
{
  "questions": [...]
}`;

        const geminiPromise = ai.models.generateContent({
          model: 'gemini-3.8-flash',
          contents: prompt,
          config: {
            responseMimeType: 'application/json',
            abortSignal: controller.signal
          }
        });

        const timeoutPromise = new Promise((_, reject) => {
          setTimeout(() => reject(new Error(`Gemini timeout > ${GEMINI_TIMEOUT_MS}ms`)), GEMINI_TIMEOUT_MS);
        });

        const response = await Promise.race([geminiPromise, timeoutPromise]);
        clearTimeout(timeoutId);

        const rawText = response.text ? response.text.trim() : '';
        const parsed = JSON.parse(rawText);
        if (parsed && Array.isArray(parsed.questions) && parsed.questions.length >= 2) {
          GEMINI_QUIZ_CACHE.set(animalKey, {
            questions: parsed.questions,
            createdAt: Date.now()
          });
          const shuffled = [...parsed.questions].sort(() => 0.5 - Math.random());
          return await createQuiz(req, res, 'gemini_api', animalKey, shuffled);
        }
      } catch (geminiError) {
        clearTimeout(timeoutId);
        console.warn('Gemini API fallback (<2.5s):', geminiError.message);
      }
    }

    // Fast verified fallback: pick 2 random from the curated 5-question bank
    const shuffled = [...fallbackQuestions].sort(() => 0.5 - Math.random());
    return await createQuiz(req, res, 'curated_bank', animalKey, shuffled);
  } catch (err) {
    return stateError(req,res,err);
  }
});


// =========================================================================
// REAL-TIME USER & LEADERBOARD DATABASE ENDPOINTS (SUPABASE)
// =========================================================================

// Legacy guest registration disabled: use verified login/register routes.
app.post('/api/users/register', (req, res) => {
  return res.status(410).json({ error: 'Gunakan registrasi atau login resmi.' });
});

// Temporarily fail closed until quiz scoring is verified server-side.
app.post('/api/users/update-points', requireAuth, (req, res) => {
  return res.status(410).json({ error: 'Gunakan endpoint jawaban kuis.' });
});


// Global leaderboard and admin reporting require an authoritative NesaMate source.
app.get('/api/users/all', requireAuth, async (req,res) => {
  res.set('Cache-Control','no-store');
  try {
    const {supabase_url, supabase_anon_key: anon_key} = await getNesaMateBootstrap();
    const url = new URL('/rest/v1/pos_events', supabase_url);
    if (url.protocol !== 'https:') throw new Error('Invalid bootstrap URL');
    url.search = new URLSearchParams({select:'visitor_id,score,duration_s,payload,event_id',post_id:'eq.5',event_type:'eq.completed',order:'score.desc,duration_s.asc,event_id.asc',limit:'100'}).toString();
    const response = await fetch(url,{headers:{apikey:anon_key,Authorization:`Bearer ${anon_key}`},redirect:'error',signal:AbortSignal.timeout(5000)});
    if (!response.ok) throw new Error('Leaderboard upstream unavailable');
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error('Invalid leaderboard response');
    const seen = new Set();
    const users = [];
    for (const row of rows) {
      const id = Number(row.visitor_id);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id) || typeof row.score !== 'number' || row.score < 0 || row.score > 100) continue;
      seen.add(id);
      users.push({id:String(id),name:id===req.auth.visitorId?req.auth.displayName:`Pengunjung ${id}`,score:row.score,durationSeconds:row.duration_s,scannedAnimals:Array.isArray(row.payload?.completed_items)?row.payload.completed_items.filter(k=>quest.ANIMAL_KEYS.includes(k)):[]});
    }
    res.json({users});
  } catch {
    res.status(503).json({error:'Leaderboard NesaMate belum tersedia.'});
  }
});
app.get('/api/admin/report',requireAuth,(req,res)=>res.status(403).json({error:'Laporan admin lama dinonaktifkan.'}));

// Unknown API endpoints must return JSON, not the SPA.
app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint not found' }));
app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.sendStatus(404);
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Export Express app untuk Vercel
export default app;

// Jalankan server hanya ketika di localhost
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`=======================================================`);
    console.log(` AI Animal Face Detector & 3D Animal Companion Server`);
    console.log(` Running on    : http://localhost:${PORT}`);
    console.log(` Gemini API    : ${process.env.GEMINI_API_KEY ? 'ACTIVE' : 'INACTIVE (curated bank)'}`);
    console.log(` NesaMate      : ${process.env.NESAMATE_POS_KEY ? 'CONFIGURED' : 'MISSING KEY'}`);
    console.log(` AI Proxy     : ${AI_KEY ? "CONFIGURED" : "MISSING KEY"} (FastAPI)`);
    console.log(` Animals       : Ayam, Rusa, Bebek, Iguana, Merak, Merpati, Rusa Tutul, Angsa`);
    console.log(`=======================================================`);
  });
}
