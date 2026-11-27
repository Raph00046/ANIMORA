# 🐾 AI Animal Face Detector & 3D Animal Companion
> **Web Augmented Reality (Web AR) Edukasi Interaktif Berbasis Keras AI, MediaPipe, Three.js, Gemini API, dan IndexedDB**

Aplikasi Web AR untuk pembelajaran biologi dan sains satwa secara interaktif dengan tema visual **Botanical Naturalist** (`#E2E3DD`, `#F9F7EB`, `#416644`).

---

## 🌟 Fitur Utama & Alur Pengguna

### 0. 🌿 Welcome Screen
- Halaman pembuka interaktif menampilkan 6 spesies satwa nusantara, fitur utama Keras AI & 3D Web AR, serta tombol cepat **Mulai Petualangan** dan **Masuk / Daftar Akun**.

### 1. 🔐 Autentikasi Akun (Email/Kata Sandi, Google Login, & Logout)
- **Tombol Daftar & Login**: Pengguna dapat mendaftar akun baru (Nama, Umur, Avatar, Email, Kata Sandi terenkripsi `scrypt`) atau login dengan Email & Kata Sandi yang tersimpan permanen di `data/users_realtime.json` + IndexedDB.
- **Login dengan Google**: Mendukung Google Identity Services (`GOOGLE_CLIENT_ID` di `.env`) serta mode pemilihan akun Google lokal otomatis saat `GOOGLE_CLIENT_ID` belum dikonfigurasi.
- **Tombol Logout**: Tersedia di navbar atas untuk keluar dari akun kapan saja.
- **Log Terminal Real-time**: Setiap aktivitas **Daftar**, **Login Email**, **Login Google**, dan **Logout** dicetak jelas di terminal server Node.js Anda.

### 2. 🧠 Pemindaian Hewan Berbasis Keras (Pengganti YOLO)
- Mengklasifikasikan 6 spesies target:
  1. 🦌 **Rusa Tutul** (*Axis axis*)
  2. 🦌 **Rusa Biasa / Jawa** (*Rusa timorensis*)
  3. 🦎 **Iguana Hijau** (*Iguana iguana*)
  4. 🦚 **Burung Merak** (*Pavo muticus*)
  5. 🕊️ **Burung Dara / Merpati** (*Columba livia*)
  6. 🦢 **Angsa Putih** (*Cygnus olor*)
- **Dukungan Model Keras**:
  - **TensorFlow.js (`public/models/keras/model.json` + `.bin`)** untuk inferensi langsung di browser.
  - **Python Keras (`models/keras_raw/*.h5` atau `.keras`)** via endpoint `POST /api/keras/predict`.
  - Lihat panduan lengkap di `public/models/keras/README_MODEL_KERAS.md`.
- **MediaPipe Face Guard**: Mendeteksi wajah manusia sebagai `👤 Manusia (Person)` agar tidak salah diklasifikasikan sebagai satwa.

### 3. 🦚 3D Animal Companion (Three.js + MediaPipe) & Kuis Edukasi
- Model 3D satwa hadir di samping wajah pengguna (Companion Mode).
- Mendukung model kustom berformat **`.glb`** (prioritas utama di `public/assets/models/glb/`) maupun `.fbx` (di `public/assets/models/fbx/`), dengan fallback model 3D bawaan.
- Kuis edukatif terverifikasi (Gemini API + bank soal kurasi): jawaban benar mendapat **+10 Poin**, jawaban salah mendapat **+0 Poin** beserta penjelasan ilmiah.
- Leaderboard & koleksi lencana real-time.

---

## 🚀 Cara Menjalankan
```bash
npm start
```
Buka:
- Aplikasi Web AR: `http://localhost:3000`
- Dashboard Admin Real-time: `http://localhost:3000/admin.html`
