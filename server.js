import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { supabase } from './supabase.js';
import { OAuth2Client } from 'google-auth-library';

dotenv.config();

const googleClient = new OAuth2Client(
  process.env.GOOGLE_CLIENT_ID
);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: '15mb' }));

// Serve static frontend files
const publicDir = path.join(__dirname, 'public');
if (!fs.existsSync(publicDir)) {
  fs.mkdirSync(publicDir, { recursive: true });
}
app.use(express.static(publicDir));

// Serve node_modules for ES modules (e.g. Three.js)
app.use('/node_modules', express.static(path.join(__dirname, 'node_modules')));

// Real-time Database files for tracking users and sessions



// Database JSON lokal hanya untuk lingkungan development.
const dataDir = path.join(__dirname, 'data');
const usersFilePath = path.join(dataDir, 'users_realtime.json');
const sessionsFilePath = path.join(dataDir, 'sessions_history.json');

// Direktori model AI
const kerasPublicDir = path.join(publicDir, 'models', 'keras');
const kerasRawDir = path.join(__dirname, 'models', 'keras_raw');

// Jangan membuat atau menulis file lokal ketika berjalan di Vercel.
if (!process.env.VERCEL) {
  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  if (!fs.existsSync(kerasPublicDir)) {
    fs.mkdirSync(kerasPublicDir, { recursive: true });
  }

  if (!fs.existsSync(kerasRawDir)) {
    fs.mkdirSync(kerasRawDir, { recursive: true });
  }

  if (!fs.existsSync(usersFilePath)) {
    fs.writeFileSync(usersFilePath, '[]', 'utf8');
  }

  if (!fs.existsSync(sessionsFilePath)) {
    fs.writeFileSync(sessionsFilePath, '[]', 'utf8');
  }
}


function readUsersData() {
  try {
    const raw = fs.readFileSync(usersFilePath, 'utf8');
    return JSON.parse(raw) || [];
  } catch (e) {
    console.error('Gagal membaca users_realtime.json:', e.message);
    return [];
  }
}

function writeUsersData(users) {
  try {
    fs.writeFileSync(usersFilePath, JSON.stringify(users, null, 2), 'utf8');
    return true;
  } catch (e) {
    console.error('Gagal menyimpan users_realtime.json:', e.message);
    return false;
  }
}

function readSessionsData() {
  try {
    const raw = fs.readFileSync(sessionsFilePath, 'utf8');
    return JSON.parse(raw) || [];
  } catch (e) {
    return [];
  }
}

function appendSessionData(session) {
  try {
    const sessions = readSessionsData();
    sessions.unshift(session);
    fs.writeFileSync(sessionsFilePath, JSON.stringify(sessions, null, 2), 'utf8');
  } catch (e) {
    console.error('Gagal mencatat session:', e.message);
  }
}

// =========================================================================
// AUTHENTICATION HELPERS (PASSWORD HASHING & TERMINAL AUDIT LOGGING)
// =========================================================================

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function sanitizeUser(user) {
  if (!user) return null;
  const { passwordHash, passwordSalt, ...safeUser } = user;
  return safeUser;
}

function mapSupabaseUser(row) {
  if (!row) return null;

  return {
    id: row.id,
    name: row.name,
    email: row.email,
    age: row.age,
    avatar: row.avatar,
    picture: row.picture,
    authProvider: row.auth_provider,
    googleSub: row.google_sub,
    passwordSalt: row.password_salt,
    passwordHash: row.password_hash,
    totalPoints: row.total_points ?? 0,
    scannedAnimals: row.scanned_animals ?? [],
    badges: row.badges ?? [],
    registeredAt: row.registered_at,
    lastActive: row.last_active,
    sessionsCount: row.sessions_count ?? 0
  };
}

function generateUserIdFromEmailOrName(email, name) {
  if (email && email.trim()) {
    return 'user_' + email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
  }
  return 'user_' + (name || 'player').trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function logTerminalAuth(eventType, user, extra = '') {
  const timestamp = new Date().toLocaleString('id-ID');
  const emailLabel = user?.email ? user.email : 'tanpa-email';
  const providerLabel = user?.authProvider || 'email';
  console.log('-------------------------------------------------------');
  console.log(`[AUTH TERMINAL LOG] ${eventType}`);
  console.log(`  Waktu    : ${timestamp}`);
  console.log(`  Nama     : ${user?.name || '-'}`);
  console.log(`  Email    : ${emailLabel}`);
  console.log(`  Metode   : ${providerLabel}`);
  console.log(`  User ID  : ${user?.id || '-'}`);
  if (extra) {
    console.log(`  Info     : ${extra}`);
  }
  console.log('-------------------------------------------------------');
}

// =========================================================================
// KERAS MODEL DISCOVERY HELPERS
// =========================================================================

function findPythonKerasModel() {
  const candidates = [kerasRawDir, kerasPublicDir];
  for (const dir of candidates) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    const modelFile = files.find((f) => f.endsWith('.h5') || f.endsWith('.keras'));
    if (modelFile) {
      return path.join(dir, modelFile);
    }
  }
  return null;
}

function getKerasStatusPayload() {
  const tfjsModelPath = path.join(kerasPublicDir, 'model.json');
  const labelsPath = path.join(kerasPublicDir, 'labels.json');
  const hasTfjsModel = fs.existsSync(tfjsModelPath);
  const pythonModelPath = findPythonKerasModel();
  let labels = null;

  if (fs.existsSync(labelsPath)) {
    try {
      labels = JSON.parse(fs.readFileSync(labelsPath, 'utf8'));
    } catch (e) {
      labels = null;
    }
  }

  return {
    engine: 'keras',
    tfjsReady: hasTfjsModel,
    tfjsModelUrl: hasTfjsModel ? '/models/keras/model.json' : null,
    pythonModelReady: !process.env.VERCEL && Boolean(pythonModelPath),
pythonModelName: !process.env.VERCEL && pythonModelPath
  ? path.basename(pythonModelPath)
  : null,
    labelsUrl: '/models/keras/labels.json',
    labels
  };
}

// Target 6 animals scientific reference data for server-side verification and Gemini prompts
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
  ]
};

// API: System status and Gemini + Keras readiness
app.get('/api/status', (req, res) => {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
  res.json({
    status: 'online',
    appName: 'AI Animal Face Detector & 3D Animal Companion',
    geminiActive: hasGeminiKey,
    keras: getKerasStatusPayload(),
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
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  res.json({
    googleConfigured: Boolean(googleClientId),
    googleClientId
  });
});


app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, age, email, password, avatar = '🦁' } = req.body;
    const cleanName = (name || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanAge = parseInt(age, 10) || 15;

    if (!cleanName) {
      return res.status(400).json({ error: 'Nama lengkap wajib diisi.' });
    }

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Format email tidak valid.' });
    }

    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'Kata sandi minimal 6 karakter.' });
    }

    // Periksa apakah email sudah terdaftar di Supabase
    const { data: existingUser, error: checkError } = await supabase
      .from('users')
      .select('id')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (checkError) throw checkError;

    if (existingUser) {
      return res.status(409).json({
        error: 'Email sudah terdaftar. Silakan login menggunakan email dan kata sandi Anda.'
      });
    }

    const { salt, hash } = hashPassword(password);
    const now = new Date().toISOString();

    const newUser = {
      id: generateUserIdFromEmailOrName(cleanEmail, cleanName),
      name: cleanName,
      email: cleanEmail,
      age: cleanAge,
      avatar,
      authProvider: 'email',
      passwordSalt: salt,
      passwordHash: hash,
      totalPoints: 0,
      scannedAnimals: [],
      badges: [],
      registeredAt: now,
      lastActive: now,
      sessionsCount: 0
    };

    // Simpan ke format kolom Supabase
    const { data: savedRow, error: insertError } = await supabase
      .from('users')
      .insert({
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        age: newUser.age,
        avatar: newUser.avatar,
        auth_provider: newUser.authProvider,
        password_salt: newUser.passwordSalt,
        password_hash: newUser.passwordHash,
        total_points: newUser.totalPoints,
        scanned_animals: newUser.scannedAnimals,
        badges: newUser.badges,
        registered_at: newUser.registeredAt,
        last_active: newUser.lastActive,
        sessions_count: newUser.sessionsCount
      })
      .select()
      .single();

    if (insertError) {
      if (insertError.code === '23505') {
        return res.status(409).json({
          error: 'Email atau akun sudah terdaftar.'
        });
      }
      throw insertError;
    }

    const savedUser = mapSupabaseUser(savedRow);

    logTerminalAuth(
      'DAFTAR AKUN BARU (EMAIL)',
      savedUser,
      `Umur: ${cleanAge} tahun`
    );

    res.status(201).json({
      isNewUser: true,
      message: 'Akun berhasil didaftarkan dan tersimpan!',
      user: sanitizeUser(savedUser)
    });

  } catch (err) {
    console.error('Error /api/auth/register:', err);
    res.status(500).json({
      error: 'Gagal mendaftarkan akun',
      details: err.message
    });
  }
});



app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const cleanEmail = (email || '').trim().toLowerCase();

    if (!cleanEmail || !password) {
      return res.status(400).json({
        error: 'Email dan kata sandi wajib diisi.'
      });
    }

    const { data: userRow, error: fetchError } = await supabase
      .from('users')
      .select('*')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (fetchError) throw fetchError;

    if (!userRow) {
      return res.status(401).json({
        error: 'Email belum terdaftar. Silakan klik tombol Daftar terlebih dahulu.'
      });
    }

    const user = mapSupabaseUser(userRow);

    if (user.authProvider === 'google' && !user.passwordHash) {
      return res.status(400).json({
        error: 'Akun ini terdaftar via Google. Silakan gunakan tombol Login dengan Google.'
      });
    }

    const isMatch = verifyPassword(
      password,
      user.passwordSalt,
      user.passwordHash
    );

    if (!isMatch) {
      console.log(
        `[AUTH TERMINAL LOG] GAGAL LOGIN (Password salah) untuk email: ${cleanEmail}`
      );

      return res.status(401).json({
        error: 'Kata sandi salah. Silakan periksa kembali.'
      });
    }

    const now = new Date().toISOString();

    const { error: updateError } = await supabase
      .from('users')
      .update({ last_active: now })
      .eq('id', user.id);

    if (updateError) throw updateError;

    user.lastActive = now;

    logTerminalAuth(
      'LOGIN BERHASIL (EMAIL & KATA SANDI)',
      user,
      `Total Poin: ${user.totalPoints || 0}`
    );

    return res.json({
      message: 'Login berhasil! Selamat datang kembali.',
      user: sanitizeUser(user)
    });
  } catch (err) {
    console.error('Error /api/auth/login:', err);

    return res.status(500).json({
      error: 'Gagal melakukan login',
      details: err.message
    });
  }
});



app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, avatar = '🦁' } = req.body || {};

    if (!credential) {
      return res.status(400).json({
        error: 'Token Google tidak ditemukan.'
      });
    }

    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(500).json({
        error: 'Konfigurasi Google Client ID belum tersedia.'
      });
    }

    // Verifikasi token dari Google
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID
    });

    const googlePayload = ticket.getPayload();

    if (
      !googlePayload ||
      !googlePayload.sub ||
      !googlePayload.email ||
      googlePayload.email_verified !== true
    ) {
      return res.status(401).json({
        error: 'Identitas akun Google tidak valid atau belum terverifikasi.'
      });
    }

    const googleSub = googlePayload.sub;
    const cleanEmail = googlePayload.email.trim().toLowerCase();
    const cleanName = googlePayload.name || cleanEmail.split('@')[0];
    const picture = googlePayload.picture || null;
    const now = new Date().toISOString();

    // Cari akun berdasarkan Google ID terlebih dahulu
    const { data: googleUserRow, error: googleSearchError } =
      await supabase
        .from('users')
        .select('*')
        .eq('google_sub', googleSub)
        .maybeSingle();

    if (googleSearchError) throw googleSearchError;

    let savedUser;

    if (googleUserRow) {
      // Akun Google sudah pernah login
      const { data: updatedRow, error: updateError } =
        await supabase
          .from('users')
          .update({
            last_active: now
          })
          .eq('id', googleUserRow.id)
          .select()
          .single();

      if (updateError) throw updateError;

      savedUser = mapSupabaseUser(updatedRow);

    } else {
      // Periksa apakah email sudah terdaftar
      const { data: existingEmailUser, error: emailError } =
        await supabase
          .from('users')
          .select('*')
          .eq('email', cleanEmail)
          .maybeSingle();

      if (emailError) throw emailError;

      if (existingEmailUser) {
        // Hubungkan Google ke akun lama dengan email terverifikasi.
        // Password dan metode login email tetap dipertahankan.
        const { data: updatedRow, error: updateError } =
          await supabase
            .from('users')
            .update({
              google_sub: googleSub,
              picture,
              last_active: now
            })
            .eq('id', existingEmailUser.id)
            .select()
            .single();

        if (updateError) throw updateError;

        savedUser = mapSupabaseUser(updatedRow);

      } else {
        // Buat akun Google baru
        const newUser = {
          id: `google_${googleSub}`,
          name: cleanName,
          email: cleanEmail,
          age: 15,
          avatar,
          picture,
          authProvider: 'google',
          googleSub,
          passwordSalt: null,
          passwordHash: null,
          totalPoints: 0,
          scannedAnimals: [],
          badges: [],
          registeredAt: now,
          lastActive: now,
          sessionsCount: 0
        };

        const { data: insertedRow, error: insertError } =
          await supabase
            .from('users')
            .insert({
              id: newUser.id,
              name: newUser.name,
              email: newUser.email,
              age: newUser.age,
              avatar: newUser.avatar,
              picture: newUser.picture,
              auth_provider: newUser.authProvider,
              google_sub: newUser.googleSub,
              password_salt: null,
              password_hash: null,
              total_points: 0,
              scanned_animals: [],
              badges: [],
              registered_at: now,
              last_active: now,
              sessions_count: 0
            })
            .select()
            .single();

        if (insertError) throw insertError;

        savedUser = mapSupabaseUser(insertedRow);
      }
    }

    logTerminalAuth(
      'LOGIN BERHASIL (GOOGLE)',
      savedUser,
      `Total Poin: ${savedUser.totalPoints || 0}`
    );

    return res.json({
      success: true,
      isNewUser: !googleUserRow,
      message: 'Login dengan Google berhasil!',
      user: sanitizeUser(savedUser)
    });

  } catch (err) {
    console.error('Error /api/auth/google:', err);

    return res.status(401).json({
      error: 'Gagal login dengan Google. Silakan coba kembali.'
    });
  }
});


// =========================================================================
// KERAS MODEL API ENDPOINTS (REPLACES YOLO)
// =========================================================================

app.get('/api/keras/status', (req, res) => {
  res.json(getKerasStatusPayload());
});

app.post('/api/keras/predict', async (req, res) => {
  if (process.env.VERCEL) {
    return res.status(503).json({
      available: false,
      reason: 'Prediksi Python tidak tersedia di Vercel. Gunakan TensorFlow.js di browser.'
    });
  }

  const modelPath = findPythonKerasModel();
  const labelsPath = path.join(kerasPublicDir, 'labels.json');

  if (!modelPath) {
    return res.json({
      available: false,
      reason: 'File model Keras (.h5 / .keras) belum ditemukan di models/keras_raw/ atau public/models/keras/'
    });
  }

  const { imageBase64 } = req.body || {};
  if (!imageBase64 || typeof imageBase64 !== 'string') {
    return res.status(400).json({ error: 'imageBase64 wajib dikirim.' });
  }

  const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, '');
  const tmpFile = path.join(os.tmpdir(), `keras_scan_${Date.now()}_${Math.random().toString(36).slice(2)}.jpg`);

  try {
    fs.writeFileSync(tmpFile, Buffer.from(base64Data, 'base64'));
    const scriptPath = path.join(__dirname, 'scripts', 'keras_predict.py');

    const prediction = await new Promise((resolve) => {
      const py = spawn('python', [scriptPath, modelPath, labelsPath, tmpFile], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';

      py.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
      py.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

      py.on('close', (code) => {
        try {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch (e) { }

        if (code !== 0) {
          return resolve({ available: false, reason: stderr.trim() || stdout.trim() || `Python exited with code ${code}` });
        }

        try {
          const lines = stdout.trim().split(/\r?\n/);
          const parsed = JSON.parse(lines[lines.length - 1]);
          return resolve({ available: true, ...parsed });
        } catch (parseErr) {
          return resolve({ available: false, reason: 'Output prediksi Keras tidak valid JSON.' });
        }
      });

      py.on('error', (err) => {
        try {
          if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
        } catch (e) { }
        resolve({ available: false, reason: err.message });
      });
    });

    res.json(prediction);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch (e) { }
    res.status(500).json({ available: false, error: err.message });
  }
});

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

// API: Generate / get verified quiz questions
app.post('/api/quiz/generate', async (req, res) => {
  try {
    const { animalKey, count = 2 } = req.body;
    const facts = SCIENTIFIC_FACTS[animalKey];

    if (!facts) {
      return res.status(400).json({ error: 'Spesies hewan tidak valid' });
    }

    const fallbackQuestions = FALLBACK_QUIZ_BANK[animalKey] || [];
    const apiKey = process.env.GEMINI_API_KEY ? process.env.GEMINI_API_KEY.trim() : null;

    // Return cached Gemini questions immediately if fresh (< 10 mins)
    const cached = GEMINI_QUIZ_CACHE.get(animalKey);
    if (cached && (Date.now() - cached.createdAt < 10 * 60 * 1000)) {
      const shuffled = [...cached.questions].sort(() => 0.5 - Math.random());
      return res.json({
        source: 'gemini_api_cached',
        animalKey,
        animalName: facts.nama,
        questions: shuffled.slice(0, count)
      });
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
          return res.json({
            source: 'gemini_api',
            animalKey,
            animalName: facts.nama,
            questions: shuffled.slice(0, count)
          });
        }
      } catch (geminiError) {
        clearTimeout(timeoutId);
        console.warn('Gemini API fallback (<2.5s):', geminiError.message);
      }
    }

    // Fast verified fallback: pick 2 random from the curated 5-question bank
    const shuffled = [...fallbackQuestions].sort(() => 0.5 - Math.random());
    res.json({
      source: 'curated_bank',
      animalKey,
      animalName: facts.nama,
      questions: shuffled.slice(0, count)
    });
  } catch (err) {
    console.error('Quiz generation error:', err);
    res.status(500).json({ error: 'Gagal memuat kuis edukasi', details: err.message });
  }
});


// =========================================================================
// REAL-TIME USER & LEADERBOARD DATABASE ENDPOINTS (SUPABASE)
// =========================================================================

// Legacy compatibility endpoint - Register Guest User
app.post('/api/users/register', async (req, res) => {
  try {
    const { name, age, email, avatar = '🦁' } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        error: 'Nama pemain wajib diisi'
      });
    }

    const cleanName = name.trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanAge = parseInt(age, 10) || 12;
    const userId = generateUserIdFromEmailOrName(cleanEmail, cleanName);

    // Ambil data pengguna dari Supabase
    const { data: users, error: fetchError } = await supabase
      .from('users')
      .select('*');

    if (fetchError) throw fetchError;

    // Periksa apakah pengguna sudah terdaftar
    const existingRow = users.find((u) =>
      u.id === userId ||
      (cleanEmail && (u.email || '').toLowerCase() === cleanEmail) ||
      (u.name || '').toLowerCase() === cleanName.toLowerCase()
    );

    if (existingRow) {
      const existingUser = mapSupabaseUser(existingRow);
      const now = new Date().toISOString();

      const { data: updatedRow, error: updateError } = await supabase
        .from('users')
        .update({
          age: cleanAge,
          last_active: now
        })
        .eq('id', existingUser.id)
        .select()
        .single();

      if (updateError) throw updateError;

      const updatedUser = mapSupabaseUser(updatedRow);

      logTerminalAuth('SESI LANJUTAN', updatedUser);

      return res.json({
        isNewUser: false,
        message: 'Selamat datang kembali!',
        user: sanitizeUser(updatedUser)
      });
    }

    const now = new Date().toISOString();

    const newUser = {
      id: userId,
      name: cleanName,
      email: cleanEmail || null,
      age: cleanAge,
      avatar,
      authProvider: 'guest',
      totalPoints: 0,
      scannedAnimals: [],
      badges: [],
      registeredAt: now,
      lastActive: now,
      sessionsCount: 0
    };

    const { data: savedRow, error: insertError } = await supabase
      .from('users')
      .insert({
        id: newUser.id,
        name: newUser.name,
        email: newUser.email,
        age: newUser.age,
        avatar: newUser.avatar,
        auth_provider: newUser.authProvider,
        total_points: newUser.totalPoints,
        scanned_animals: newUser.scannedAnimals,
        badges: newUser.badges,
        registered_at: newUser.registeredAt,
        last_active: newUser.lastActive,
        sessions_count: newUser.sessionsCount
      })
      .select()
      .single();

    if (insertError) {
      if (insertError.code === '23505') {
        return res.status(409).json({
          error: 'Akun sudah terdaftar.'
        });
      }
      throw insertError;
    }

    const savedUser = mapSupabaseUser(savedRow);

    logTerminalAuth(
      'PENGGUNA BARU TERDAFTAR',
      savedUser,
      `Umur: ${cleanAge} tahun`
    );

    return res.status(201).json({
      isNewUser: true,
      message: 'Pengguna baru berhasil didaftarkan!',
      user: sanitizeUser(savedUser)
    });

  } catch (err) {
    console.error('Error /api/users/register:', err);

    return res.status(500).json({
      error: 'Gagal mendaftarkan pengguna',
      details: err.message
    });
  }
});


// API: Update user points and unlock animal badge in Supabase
app.post('/api/users/update-points', async (req, res) => {
  try {
    const {
      userId,
      email,
      name,
      pointsEarned = 0,
      animalKey,
      animalName
    } = req.body;

    const cleanName = (name || '').trim();
    const cleanEmail = (email || '').trim().toLowerCase();
    const cleanId = userId || generateUserIdFromEmailOrName(cleanEmail, cleanName);

    const points = Number(pointsEarned);

    if (!Number.isFinite(points) || points < 0) {
      return res.status(400).json({
        error: 'Jumlah poin tidak valid.'
      });
    }

    // Cari pengguna di Supabase
    const { data: users, error: fetchError } = await supabase
      .from('users')
      .select('*');

    if (fetchError) throw fetchError;

    let userRow = users.find((u) =>
      u.id === cleanId ||
      (cleanEmail && (u.email || '').toLowerCase() === cleanEmail) ||
      (cleanName && (u.name || '').toLowerCase() === cleanName.toLowerCase())
    );

    let user;

    if (userRow) {
      user = mapSupabaseUser(userRow);
    } else {
      const now = new Date().toISOString();

      user = {
        id: cleanId,
        name: cleanName || 'Pemain Satwa',
        email: cleanEmail || null,
        age: 12,
        avatar: '🦁',
        authProvider: 'session',
        totalPoints: 0,
        scannedAnimals: [],
        badges: [],
        registeredAt: now,
        lastActive: now,
        sessionsCount: 0
      };
    }

    // Perbarui poin dan aktivitas pengguna
    user.totalPoints = (user.totalPoints || 0) + points;
    user.lastActive = new Date().toISOString();
    user.sessionsCount = (user.sessionsCount || 0) + 1;

    if (animalKey) {
      if (!Array.isArray(user.scannedAnimals)) {
        user.scannedAnimals = [];
      }

      if (!Array.isArray(user.badges)) {
        user.badges = [];
      }

      if (!user.scannedAnimals.includes(animalKey)) {
        user.scannedAnimals.push(animalKey);
      }

      if (!user.badges.includes(animalKey)) {
        user.badges.push(animalKey);
      }
    }

    // Simpan perubahan pengguna ke Supabase
    const userData = {
      id: user.id,
      name: user.name,
      email: user.email,
      age: user.age,
      avatar: user.avatar,
      picture: user.picture || null,
      auth_provider: user.authProvider,
      google_sub: user.googleSub || null,
      total_points: user.totalPoints,
      scanned_animals: user.scannedAnimals,
      badges: user.badges,
      registered_at: user.registeredAt,
      last_active: user.lastActive,
      sessions_count: user.sessionsCount
    };

    const { data: savedRow, error: saveError } = await supabase
      .from('users')
      .upsert(userData, { onConflict: 'id' })
      .select()
      .single();

    if (saveError) throw saveError;

    const savedUser = mapSupabaseUser(savedRow);

    // Simpan riwayat permainan ke Supabase
    const { error: sessionError } = await supabase
      .from('game_sessions')
      .insert({
        timestamp: new Date().toISOString(),
        user_id: savedUser.id,
        user_name: savedUser.name,
        user_email: savedUser.email || '-',
        user_age: savedUser.age,
        animal_key: animalKey || null,
        animal_name: animalName || null,
        points_earned: points,
        new_total_score: savedUser.totalPoints
      });

    if (sessionError) throw sessionError;

    console.log(
      `[Database Supabase] Poin diperbarui: "${savedUser.name}" (${savedUser.email || '-'}) +${points} Pts (Total: ${savedUser.totalPoints} Pts)`
    );

    return res.json({
      success: true,
      user: sanitizeUser(savedUser)
    });

  } catch (err) {
    console.error('Error /api/users/update-points:', err);

    return res.status(500).json({
      error: 'Gagal memperbarui poin',
      details: err.message
    });
  }
});


// API: Get all users & realtime leaderboard from Supabase
app.get('/api/users/all', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('*')
      .order('total_points', { ascending: false });

    if (error) throw error;

    const users = data.map((row) =>
      sanitizeUser(mapSupabaseUser(row))
    );

    return res.json({
      totalUsers: users.length,
      users
    });

  } catch (err) {
    console.error('Error /api/users/all:', err);

    return res.status(500).json({
      error: 'Gagal memuat daftar pengguna',
      details: err.message
    });
  }
});


// API: Real-time Admin Report from Supabase
app.get('/api/admin/report', async (req, res) => {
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
        registeredAt: u.registeredAt,
        lastActive: u.lastActive
      })),

      recentSessions: sessions.slice(0, 20)
    });

  } catch (err) {
    console.error('Error /api/admin/report:', err);

    return res.status(500).json({
      error: 'Gagal memuat laporan admin',
      details: err.message
    });
  }
});


// Fallback route for Single Page Application
app.use((req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Export Express app untuk Vercel
export default app;

// Jalankan server hanya ketika di localhost
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    const kerasStatus = getKerasStatusPayload();

    const kerasLabel = kerasStatus.tfjsReady
      ? 'TF.js Browser (model.json READY)'
      : kerasStatus.pythonModelReady
        ? `Python Keras (${kerasStatus.pythonModelName})`
        : 'STANDBY (menunggu file model di public/models/keras/)';

    console.log(`=======================================================`);
    console.log(` AI Animal Face Detector & 3D Animal Companion Server`);
    console.log(` Running on    : http://localhost:${PORT}`);
    console.log(` Gemini API    : ${process.env.GEMINI_API_KEY ? 'ACTIVE' : 'INACTIVE (curated bank)'}`);
    console.log(` Google OAuth  : ${process.env.GOOGLE_CLIENT_ID ? 'CONFIGURED' : 'LOCAL MODE (siap GOOGLE_CLIENT_ID)'}`);
    console.log(` Keras Engine  : ${kerasLabel}`);
    console.log(` Animals       : Rusa Tutul, Rusa Biasa, Iguana, Merak, Burung Dara, Angsa`);
    console.log(`=======================================================`);
  });
}
