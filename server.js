
import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { supabase } from './supabase.js';
import { requireAuth as validateSession, revokeSession, createSession, validateScannerRequest } from './middleware/auth.js';
import {
  nesamateLogin,
  NESAMATE_RETURN_URL,
  getNesaMateConfig,
  getNesaMateSyncStatus,
  ensureNesaMateStartedSynced,
  ensureNesaMateCompletedSynced
} from './middleware/nesamate.js';
import { requireAdmin } from './middleware/admin.js';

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
  return process.env.ANIMORA_TEST_MODE === 'true' &&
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
    const find = () => supabase.from('users').select('id,role,auth_provider,nesamate_visitor_id').eq('id',TEST_USER_ID).maybeSingle();
    let {data:user,error} = await find();
    if (error) throw error;
    if (!user) {
      const result = await supabase.from('users').insert({id:TEST_USER_ID,name:'ANIMORA Tester',email:null,age:null,role:'user',auth_provider:'test',nesamate_visitor_id:null});
      if (result.error && result.error.code !== '23505') throw result.error;
      const retry = await find();
      if (retry.error) throw retry.error;
      user = retry.data;
    }
    if (!user || user.role !== 'user' || user.auth_provider !== 'test' || user.nesamate_visitor_id != null)
      return testPage(res,409,'Profil testing tidak sesuai.');
    await createSession(user.id,res);
    return res.redirect(303,'/');
  } catch {
    return testPage(res,503,'Database atau sesi tidak tersedia.');
  }
});

function requireAuth(req,res,next) {
  return validateSession(req,res,async () => {
    try {
      const data = req.auth.profile;
      if (!data || Array.isArray(data)) throw new Error('Missing session profile');
      if (req.auth.userId === TEST_USER_ID || data.auth_provider === 'test') {
        if (testEnabled() && req.auth.userId === TEST_USER_ID && data.role === 'user' && data.auth_provider === 'test' && data.nesamate_visitor_id == null) return next();
        return res.status(401).json({error:'Sesi testing dinonaktifkan'});
      }
      if (data.role !== 'admin' && (data.auth_provider !== 'nesamate' || data.nesamate_visitor_id == null))
        return res.status(401).json({error:'Silakan masuk melalui aplikasi NesaMate'});
      next();
    } catch { return res.status(503).json({error:'Authentication service unavailable'}); }
  });
}

async function limitAI(req, res, next) {
  try {
    const { data, error } = await supabase.rpc('check_ai_rate_limit', { p_user_id: req.auth.userId });
    if (error) throw error;
    if (data !== true) {
      res.setHeader('Retry-After', '1');
      return res.status(429).json({ error: 'Too many AI requests' });
    }
    next();
  } catch (err) {
    console.error('[RATE LIMIT]', err.message);
    return res.status(503).json({ error: 'Rate limit service unavailable' });
  }
}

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

function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, passwordSalt, ...safeUser } = user;
  return safeUser;
}

function mapSupabaseUser(row) {
  if (!row) return null;

  return {
    id: row.id,
    role: row.role || 'user',
    name: row.name,
    email: row.email,
    age: row.age,
    avatar: row.avatar,
    picture: row.picture,
    authProvider: row.auth_provider,
    nesamateVisitorId: row.nesamate_visitor_id ?? null,
    googleSub: row.google_sub,
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    totalPoints: row.total_points ?? 0,
    scannedAnimals: row.scanned_animals ?? [],
    badges: row.badges ?? [],
    explorationStatus: row.exploration_status || 'not_started',
    explorationCompletionReason: row.exploration_completion_reason ?? null,
    explorationStartedAt: row.exploration_started_at || null,
    explorationEndsAt: row.exploration_ends_at || null,
    explorationEndedAt: row.exploration_ended_at || null,
    registeredAt: row.registered_at,
    lastActive: row.last_active,
    sessionsCount: row.sessions_count ?? 0
  };
}

function isExplorationTimeout(exploration) {
  return exploration.status === 'expired' ||
    (exploration.status === 'completed' && exploration.completionReason === 'timeout');
}

function canSyncExplorationCompleted(exploration, config) {
  return isExplorationTimeout(exploration)
    ? config.sendCompletedOnTimeout === true
    : exploration.status === 'completed';
}

async function getUserExplorationBundle(userId, visitorId) {
  const { data: exploration, error } = await supabase.rpc('get_exploration_state', {
    p_user_id: userId
  });
  if (error) throw error;

  let nesamateSync = await getNesaMateSyncStatus(userId);
  const config = getNesaMateConfig();

  if (visitorId) {
    if (exploration.status === 'active' && nesamateSync.started?.status === 'failed') {
      ensureNesaMateStartedSynced({ userId, visitorId, exploration }).catch(() => {});
    } else if (
      canSyncExplorationCompleted(exploration, config) &&
      nesamateSync.completed?.status !== 'sent'
    ) {
      await ensureNesaMateCompletedSynced({ userId, visitorId, exploration });
      nesamateSync = await getNesaMateSyncStatus(userId);
    }
  }

  return {
    exploration,
    nesamateSync,
    nesamateReturnUrl: NESAMATE_RETURN_URL
  };
}

async function requireExplorationNotEnded(req, res, next) {
  try {
    const { data: exploration, error } = await supabase.rpc('get_exploration_state', {
      p_user_id: req.auth.userId
    });
    if (error) throw error;
    if (exploration.status === 'completed' || exploration.status === 'expired') {
      return res.status(409).json({
        error: isExplorationTimeout(exploration)
          ? 'Waktu eksplorasi telah habis.'
          : 'Seluruh misi eksplorasi telah selesai.',
        code: isExplorationTimeout(exploration) ? 'EXPLORATION_EXPIRED' : 'EXPLORATION_COMPLETED',
        exploration
      });
    }
    req.explorationState = exploration;
    next();
  } catch (err) {
    console.error('[EXPLORATION] Gate check failed:', err.message);
    return res.status(503).json({ error: 'Layanan eksplorasi tidak tersedia.' });
  }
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

app.get('/api/auth/me', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { data, error } = await supabase.from('users')
      .select('*').eq('id', req.auth.userId).single();
    if (error) throw error;
    const bundle = await getUserExplorationBundle(req.auth.userId, data.nesamate_visitor_id);
    return res.json({
      user: {
        ...sanitizeUser(mapSupabaseUser(data)),
        ...bundle
      }
    });
  } catch (err) {
    console.error('[AUTH] Profile lookup failed:', err.message);
    return res.status(503).json({ error: 'Gagal memuat akun.' });
  }
});

// =========================================================================
// EXPLORATION TIMER & NESAMATE EVENT SYNC ENDPOINTS
// =========================================================================

app.get('/api/exploration/state', requireAuth, async (req, res) => {
  try {
    const bundle = await getUserExplorationBundle(
      req.auth.userId,
      req.auth.profile?.nesamate_visitor_id
    );
    return res.json(bundle);
  } catch (err) {
    console.error('[EXPLORATION] State lookup failed:', err.message);
    return res.status(503).json({ error: 'Gagal memuat status eksplorasi.' });
  }
});

app.post('/api/exploration/scan', requireAuth, async (req, res) => {
  const { animalKey } = req.body || {};
  if (typeof animalKey !== 'string' || !Object.hasOwn(SCIENTIFIC_FACTS, animalKey)) {
    return res.status(400).json({ error: 'Jenis hewan tidak valid.' });
  }
  try {
    const { data, error } = await supabase.rpc('record_exploration_scan', {
      p_user_id: req.auth.userId,
      p_animal_key: animalKey
    });
    if (error) throw error;

    const visitorId = req.auth.profile?.nesamate_visitor_id;
    if (data?.justStarted && visitorId) {
      // Fire-and-forget started event so gameplay/UI never stalls if NesaMate is slow
      ensureNesaMateStartedSynced({
        userId: req.auth.userId,
        visitorId,
        exploration: data.exploration,
        firstAnimal: animalKey
      }).catch(() => {});
    }

    const nesamateSync = await getNesaMateSyncStatus(req.auth.userId);
    return res.json({
      allowed: Boolean(data?.allowed),
      justStarted: Boolean(data?.justStarted),
      alreadyCompleted: Boolean(data?.alreadyCompleted),
      exploration: data?.exploration,
      nesamateSync,
      nesamateReturnUrl: NESAMATE_RETURN_URL
    });
  } catch (err) {
    console.error('[EXPLORATION] Scan record failed:', err.message);
    return res.status(503).json({ error: 'Gagal mencatat pemindaian satwa.' });
  }
});

app.post('/api/nesamate/sync-completed', requireAuth, async (req, res) => {
  try {
    const { data: exploration, error } = await supabase.rpc('get_exploration_state', {
      p_user_id: req.auth.userId
    });
    if (error) throw error;

    const config = getNesaMateConfig();
    const canSync = canSyncExplorationCompleted(exploration, config);

    if (!canSync) {
      return res.status(409).json({
        error: 'Sesi eksplorasi belum selesai.',
        exploration
      });
    }

    const visitorId = req.auth.profile?.nesamate_visitor_id;
    const syncResult = await ensureNesaMateCompletedSynced({
      userId: req.auth.userId,
      visitorId,
      exploration
    });
    const nesamateSync = await getNesaMateSyncStatus(req.auth.userId);

    return res.json({
      synced: Boolean(syncResult?.synced),
      status: syncResult?.status || 'failed',
      eventId: syncResult?.eventId || null,
      error: syncResult?.error || null,
      exploration,
      nesamateSync,
      nesamateReturnUrl: NESAMATE_RETURN_URL
    });
  } catch (err) {
    console.error('[NESAMATE] Manual completed sync failed:', err.message);
    return res.status(503).json({ error: 'Gagal menyinkronkan ke NesaMate.' });
  }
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
    const accepted = data.detected && data.accepted && Object.hasOwn(CLASS_MAP,data.label) && Number.isFinite(data.confidence) && data.confidence >= 0.8 && data.confidence <= 1;
    const timing = {auth_ms:Math.round(req.scanTiming.gate),rate_ms:0,validation_ms:Math.round(req.scanTiming.gate),validation_mode:"combined_rpc",upstream_ms:Math.round(performance.now()-upstreamStart),proxy_ms:Math.round(performance.now()-req.scanTiming.start)};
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
  handleFastAPIPredict);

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

async function createQuiz(req, res, source, animalKey, bank) {
  const valid = bank.filter(q => q && typeof q.question === 'string' && Array.isArray(q.options) && q.options.length === 4 && q.options.every(o => typeof o === 'string') && Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < 4);
  if (valid.length < 2) throw new Error('Insufficient valid questions');
  const questions = [...valid].sort(() => Math.random() - 0.5).slice(0, 2).map(q => {
    const order = [0,1,2,3]; for(let i=3;i>0;i--){const k=crypto.randomInt(i+1);[order[i],order[k]]=[order[k],order[i]];}
    return {question:q.question, options:order.map(i=>q.options[i]), correctIndex:order.indexOf(q.correctIndex), category:String(q.category||'Biologi Satwa'), explanation:String(q.explanation||'')};
  });
  const { data, error } = await supabase.rpc('prepare_quiz_session', {
    p_user_id: req.auth.userId,
    p_animal_key: animalKey,
    p_questions: questions
  });
  if (error) throw error;
  if (data?.rejected) {
    return res.status(409).json({
      error: data.message || 'Kuis tidak tersedia.',
      code: data.code,
      exploration: data.exploration
    });
  }
  const safeQuestions = (data.questions || []).map(({ correctIndex, explanation, ...q }) => q);
  return res.json({
    source: data.resumed ? 'resumed_session' : source,
    animalKey,
    sessionId: data.sessionId,
    resumed: Boolean(data.resumed),
    answeredQuestions: data.answeredQuestions || [],
    sessionPoints: data.sessionPoints || 0,
    questions: safeQuestions,
    exploration: data.exploration
  });
}

app.post('/api/quiz/answer', requireAuth, limitAI, async (req,res)=>{
  const {sessionId,questionIndex,selectedOption}=req.body||{};
  if(typeof sessionId!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)||!Number.isInteger(questionIndex)||questionIndex<0||questionIndex>1||!Number.isInteger(selectedOption)||selectedOption<0||selectedOption>3) return res.status(400).json({error:'Jawaban tidak valid.'});
  try {
    const {data,error}=await supabase.rpc('submit_quiz_answer',{p_user_id:req.auth.userId,p_session_id:sessionId,p_question_index:questionIndex,p_selected_option:selectedOption});
    if(error){if(error.code==='P0001')return res.status(409).json({error:'Sesi kuis tidak aktif atau jawaban sudah tercatat. Periksa profil atau mulai kuis baru.'});throw error;}
    if(data?.rejected){
      return res.status(409).json({
        error: data.message || 'Jawaban tidak dapat diproses.',
        code: data.code,
        exploration: data.exploration
      });
    }
    if(data?.missionCompleted){
      const visitorId = req.auth.profile?.nesamate_visitor_id;
      const syncResult = await ensureNesaMateCompletedSynced({
        userId: req.auth.userId,
        visitorId,
        exploration: data.exploration
      });
      const nesamateSync = await getNesaMateSyncStatus(req.auth.userId);
      return res.json({
        ...data,
        nesamateSync,
        syncResult,
        nesamateReturnUrl: NESAMATE_RETURN_URL
      });
    }
    return res.json(data);
  }catch(e){console.error('[QUIZ]',e.message);return res.status(503).json({error:'Gagal menyimpan jawaban.'});}
});

// API: Generate / get verified quiz questions
app.post('/api/quiz/generate', requireAuth, limitAI, async (req, res) => {
  try {
    const { animalKey, count = 2 } = req.body || {};
    if (!Number.isInteger(count) || count !== 2 || !Object.hasOwn(SCIENTIFIC_FACTS, animalKey)) {
      return res.status(400).json({ error: 'Parameter kuis tidak valid' });
    }
    const facts = SCIENTIFIC_FACTS[animalKey];

    if (!facts) {
      return res.status(400).json({ error: 'Spesies hewan tidak valid' });
    }

    // Gate early before calling Gemini: check timer state, completion, or resumable session
    const { data: exploration, error: stateError } = await supabase.rpc('get_exploration_state', {
      p_user_id: req.auth.userId
    });
    if (stateError) throw stateError;
    if (exploration.status === 'expired' || exploration.status === 'completed' || exploration.status === 'not_started') {
      return res.status(409).json({
        error: isExplorationTimeout(exploration)
          ? 'Waktu eksplorasi telah habis.'
          : exploration.status === 'completed'
          ? 'Seluruh misi eksplorasi telah selesai.'
          : 'Silakan pindai satwa terlebih dahulu sebelum memulai kuis.',
        code: isExplorationTimeout(exploration)
          ? 'EXPLORATION_EXPIRED'
          : exploration.status === 'completed'
          ? 'EXPLORATION_COMPLETED'
          : 'SCAN_REQUIRED',
        exploration
      });
    }
    if (Array.isArray(exploration.completedAnimals) && exploration.completedAnimals.includes(animalKey)) {
      return res.status(409).json({
        error: 'Hewan ini sudah ditemukan dan kuisnya sudah diselesaikan. Tidak dapat memberikan poin tambahan.',
        code: 'ANIMAL_ALREADY_COMPLETED',
        exploration
      });
    }

    const { data: existingOpenSession } = await supabase
      .from('quiz_sessions')
      .select('id')
      .eq('user_id', req.auth.userId)
      .eq('animal_key', animalKey)
      .is('completed_at', null)
      .maybeSingle();

    const fallbackQuestions = FALLBACK_QUIZ_BANK[animalKey] || [];
    if (existingOpenSession) {
      const shuffledFallback = [...fallbackQuestions].sort(() => 0.5 - Math.random());
      return await createQuiz(req, res, 'resumed_session', animalKey, shuffledFallback);
    }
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
    console.error('Quiz generation error:', err);
    res.status(500).json({ error: 'Gagal memuat kuis edukasi', details: undefined });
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


// API: Get all users & realtime leaderboard from Supabase
app.get('/api/users/all', requireAuth, async (req, res) => {
  try {
    const query = supabase.from('users').select('name, avatar, total_points, scanned_animals');
    const {data,error} = await (req.auth.userId === TEST_USER_ID ? query.eq('id',TEST_USER_ID) : query.neq('auth_provider','test')).order('total_points',{ascending:false});

    if (error) throw error;

    const users = data.map((row) =>
      ({ name: row.name, avatar: row.avatar, totalPoints: row.total_points ?? 0, scannedAnimals: row.scanned_animals ?? [] })
    );

    return res.json({
      totalUsers: users.length,
      users
    });

  } catch (err) {
    console.error('Error /api/users/all:', err);

    return res.status(500).json({
      error: 'Gagal memuat daftar pengguna'
    });
  }
});


// API: Real-time Admin Report from Supabase
app.get('/api/admin/report', requireAuth, requireAdmin, async (req, res) => {
  try {
    // Ambil seluruh pengguna
    const { data: userRows, error: usersError } = await supabase
      .from('users')
      .select('*')
      .order('total_points', { ascending: false });

    if (usersError) throw usersError;

    // Ambil seluruh riwayat permainan
    const { data: sessionRows, error: sessionsError } = await supabase
      .from('game_sessions')
      .select('*')
      .order('timestamp', { ascending: false });

    if (sessionsError) throw sessionsError;

    const users = userRows.map((row) =>
      sanitizeUser(mapSupabaseUser(row))
    );

    const sessions = sessionRows.map((session) => ({
      timestamp: session.timestamp,
      userId: session.user_id,
      userName: session.user_name,
      userEmail: session.user_email,
      userAge: session.user_age,
      animalKey: session.animal_key,
      animalName: session.animal_name,
      pointsEarned: session.points_earned,
      newTotalScore: session.new_total_score
    }));

    return res.json({
      appName: 'AI Animal Face Detector & 3D Animal Companion',
      databaseFile: 'Supabase: public.users',
      sessionsFile: 'Supabase: public.game_sessions',
      totalPlayers: users.length,
      totalGameSessions: sessions.length,

      leaderboard: users.map((u, idx) => ({
        rank: idx + 1,
        name: u.name,
        email: u.email || '-',
        authProvider: u.authProvider || 'email',
        avatar: u.avatar || '🦁',
        age: u.age,
        totalPoints: u.totalPoints,
        unlockedBadges: u.badges || [],
        badgesCount: (u.badges || []).length,
        explorationStatus: u.explorationStatus || 'not_started',
        registeredAt: u.registeredAt,
        lastActive: u.lastActive
      })),

      recentSessions: sessions.slice(0, 20)
    });

  } catch (err) {
    console.error('Error /api/admin/report:', err);

    return res.status(500).json({
      error: 'Gagal memuat laporan admin'
    });
  }
});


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
