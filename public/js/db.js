/**
 * Database & Auth Management for AI Animal Face Detector & 3D Animal Companion
 * Integrates:
 * 1. Server-Side Realtime Database & Auth (data/users_realtime.json & data/sessions_history.json)
 * 2. Client-Side IndexedDB (AI_Animal_Companion_DB)
 */

// Translate terminal database states into presentation states without changing the raw status.
export function explorationUIStatus(exploration) {
  if (exploration?.status === 'completed' && exploration.completionReason === 'timeout') return 'expired';
  return exploration?.status;
}

export function explorationEndCode(data) {
  const status = explorationUIStatus(data?.exploration);
  if (status === 'expired') return 'EXPLORATION_EXPIRED';
  if (status === 'completed') return 'EXPLORATION_COMPLETED';
  return data?.code;
}

const DB_NAME = 'AI_Animal_Companion_DB';
const DB_VERSION = 2;

let dbInstance = null;

export async function openDB() {
  if (dbInstance) return dbInstance;

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains('users')) {
        db.createObjectStore('users', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('history')) {
        const historyStore = db.createObjectStore('history', { keyPath: 'id', autoIncrement: true });
        historyStore.createIndex('userId', 'userId', { unique: false });
        historyStore.createIndex('timestamp', 'timestamp', { unique: false });
      }

      if (!db.objectStoreNames.contains('leaderboard')) {
        const leaderStore = db.createObjectStore('leaderboard', { keyPath: 'id', autoIncrement: true });
        leaderStore.createIndex('score', 'score', { unique: false });
      }
    };

    request.onsuccess = (event) => {
      dbInstance = event.target.result;
      resolve(dbInstance);
    };

    request.onerror = (event) => {
      console.error('IndexedDB open error:', event.target.error);
      reject(event.target.error);
    };
  });
}

function clearLocalSession(){for(const key of ['active_user_id','active_user_name','active_user_email'])localStorage.removeItem(key);}
export async function loginWithNesaMate(token) {
  clearLocalSession();
  if (typeof token !== 'string' || !/^[A-Za-z0-9._~-]{1,8192}$/.test(token)) {
    throw new Error('Token tidak valid. Buka kembali Pos 5 melalui NesaMate.');
  }
  const res = await fetch('/api/auth/nesamate', {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }), signal: AbortSignal.timeout(20000)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success !== true) throw new Error(data.error || 'Gagal masuk melalui NesaMate.');
}
export async function registerWithEmail(){throw new Error('Silakan masuk melalui aplikasi NesaMate');}
export async function loginWithEmail(){throw new Error('Silakan masuk melalui aplikasi NesaMate');}
export async function loginWithGoogle(){throw new Error('Silakan masuk melalui aplikasi NesaMate');}

export async function logoutUser(){
 const res=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:'{}'});
 if(!res.ok)throw new Error('Logout gagal. Coba kembali.');clearLocalSession();
}
export async function saveUser(){throw new Error('Gunakan registrasi resmi.');}
export async function getCurrentUser(){
 clearLocalSession();
 try{const res=await fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});if(!res.ok)return null;return (await res.json()).user||null;}catch{return null;}
}
export async function addPoints(){throw new Error('Poin hanya dihitung oleh server kuis.');}
export async function getLeaderboard(){
 try{const res=await fetch('/api/users/all',{credentials:'same-origin',cache:'no-store'});if(!res.ok)return [];const data=await res.json();return (data.users||[]).map(u=>({name:u.name,avatar:u.avatar,age:'-',score:u.totalPoints||0,animalName:u.scannedAnimals?.at(-1)||'-',date:'-'}));}catch{return [];}
}

export async function fetchExplorationState() {
  const res = await fetch('/api/exploration/state', {
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(10000)
  });
  if (res.status === 401) {
    window.dispatchEvent(new Event('animora-session-expired'));
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Gagal memuat status eksplorasi.');
  return data;
}

export async function recordAnimalScan(animalKey) {
  const res = await fetch('/api/exploration/scan', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ animalKey }),
    signal: AbortSignal.timeout(10000)
  });
  if (res.status === 401) {
    window.dispatchEvent(new Event('animora-session-expired'));
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Gagal mencatat pemindaian.');
  return data;
}

export async function syncCompletedToNesaMate() {
  const res = await fetch('/api/nesamate/sync-completed', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(12000)
  });
  if (res.status === 401) {
    window.dispatchEvent(new Event('animora-session-expired'));
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Gagal menyinkronkan ke NesaMate.');
  return data;
}
