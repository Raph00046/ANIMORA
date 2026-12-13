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

// Per-visitor encrypted state. Authentication remains in the HttpOnly cookie.
let activeId = null;
let stateToken = null;
let pending = Promise.resolve();
let queuedStateRequests = 0;
export function isStateQueueBusy() { return queuedStateRequests > 0; }
function enqueueStateRequest(run) {
  queuedStateRequests++;
  const task = pending.then(run, run).finally(() => { queuedStateRequests--; });
  pending = task.catch(() => {});
  return task;
}
const storageKey = id => `animora:v1:state:${id}`;
function activate(id) {
  activeId = String(id);
  stateToken = localStorage.getItem(storageKey(activeId));
}
function saveState(data) {
  if (activeId && typeof data?.stateToken === 'string') {
    localStorage.setItem(storageKey(activeId), data.stateToken);
    stateToken = data.stateToken;
  }
}
// Serialize state-changing requests to avoid overwriting newer state in this tab.
export function stateFetch(url, options = {}) {
  const run = async () => {
    const { timeoutMs, ...fetchOptions } = options;
    const headers = new Headers(options.headers || {});
    if (stateToken) headers.set('X-Animora-State', stateToken);
    const response = await fetch(url, {...fetchOptions, ...(timeoutMs != null && !fetchOptions.signal ? {signal: AbortSignal.timeout(timeoutMs)} : {}), headers, credentials:'same-origin', cache:'no-store'});
    const data = await response.clone().json().catch(() => null);
    if (!/^\/api\/(scanner|keras|ocr)\//.test(url)) saveState(data);
    return response;
  };
  if (/^\/api\/(scanner|keras|ocr)\//.test(url)) return run();
  return enqueueStateRequest(run);
}

function clearLocalSession(){for(const key of ['active_user_id','active_user_name','active_user_email'])localStorage.removeItem(key);}
export async function loginWithNesaMate(token) {
  clearLocalSession();
  activeId = null; stateToken = null;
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
 if(!res.ok)throw new Error('Logout gagal. Coba kembali.');clearLocalSession(); activeId = null; stateToken = null;
}
export async function saveUser(){throw new Error('Gunakan registrasi resmi.');}
export async function getCurrentUser(){
  const run = async () => {
    try {
      // First identify the authenticated visitor without sending another visitor's state.
      if (!activeId) {
        const identity = await fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});
        if (!identity.ok) return null;
        const initial = await identity.json();
        if (!initial.user?.id) return null;
        activate(initial.user.id);
        if (!stateToken) { saveState(initial); return initial.user; }
      }
      const headers = new Headers();
      if (stateToken) headers.set('X-Animora-State',stateToken);
      const res = await fetch('/api/auth/me',{headers,credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(8000)});
      if (!res.ok) return null;
      const data = await res.json();
      if (String(data.user?.id) !== activeId) return null;
      saveState(data);
      return data.user;
    } catch { return null; }
  };
  return enqueueStateRequest(run);
}
export async function addPoints(){throw new Error('Poin hanya dihitung oleh server kuis.');}
export async function getLeaderboard(){
 const res=await fetch('/api/users/all',{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(12000)});
 if(!res.ok) throw new Error('Leaderboard NesaMate belum tersedia.');
 const data=await res.json();
 return (data.users||[]).map(u=>({id:u.id,name:u.name,score:u.score,durationSeconds:u.durationSeconds,completedCount:u.scannedAnimals?.length||0}));
}

export async function fetchExplorationState() {
  const res = await stateFetch('/api/exploration/state', {
    credentials: 'same-origin',
    cache: 'no-store',
    timeoutMs: 10000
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
  const res = await stateFetch('/api/exploration/scan', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ animalKey }),
    timeoutMs: 10000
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
  const res = await stateFetch('/api/nesamate/sync-completed', {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
    timeoutMs: 12000
  });
  if (res.status === 401) {
    window.dispatchEvent(new Event('animora-session-expired'));
    return null;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Gagal menyinkronkan ke NesaMate.');
  return data;
}

export async function selectGameMode(mode) {
 const res = await stateFetch('/api/game/mode',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({mode}),timeoutMs: 20000});
 if(res.status===401){window.dispatchEvent(new Event('animora-session-expired'));return null;}
 const data=await res.json();
 if(!res.ok && !data.exploration?.gameMode) throw new Error(data.error || 'Gagal memilih mode.');
 return data;
}
