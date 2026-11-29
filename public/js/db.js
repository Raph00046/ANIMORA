/**
 * Database & Auth Management for AI Animal Face Detector & 3D Animal Companion
 * Integrates:
 * 1. Server-Side Realtime Database & Auth (data/users_realtime.json & data/sessions_history.json)
 * 2. Client-Side IndexedDB (AI_Animal_Companion_DB)
 */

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
async function persistUserLocally(user){clearLocalSession();return user;}
/**
 * Register a new account with Email & Password
 */
export async function registerWithEmail({ name, age, email, password, avatar = '🦁' }) {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, age, email, password, avatar })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal mendaftar akun');
  }

  await persistUserLocally(data.user);
  return data.user;
}

/**
 * Login existing account with Email & Password
 */
export async function loginWithEmail({ email, password }) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password })
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal login');
  }

  await persistUserLocally(data.user);
  return data.user;
}

/**
 * Login / Register with Google (OAuth credential OR local Google picker fallback)
 */
export async function loginWithGoogle(payload) {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Gagal login dengan Google');
  }

  await persistUserLocally(data.user);
  return data.user;
}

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
