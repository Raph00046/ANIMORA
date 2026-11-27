# Panduan Integrasi Model Keras (Pengganti YOLO)

Folder ini disiapkan untuk menampung model **Keras** hasil training teman Anda.

## Opsi 1 (Direkomendasikan): Format TensorFlow.js (`model.json` + `.bin`)
Berjalan langsung secara *real-time* di browser (60 FPS tanpa perlu Python di server):

1. Konversi file `.h5` atau `.keras` teman Anda menggunakan Python `tensorflowjs`:
   ```bash
   pip install tensorflowjs
   tensorflowjs_converter --input_format=keras model_satwa.h5 public/models/keras/
   ```
   *(Atau jika memakai Teachable Machine, ekspor sebagai **TensorFlow.js** dan salin `model.json`, `metadata.json` / `weights.bin` ke folder ini).*
2. Pastikan hasil konversi menghasilkan:
   - `public/models/keras/model.json`
   - `public/models/keras/group1-shard1of1.bin` (atau `weights.bin`)
3. Sesuaikan urutan kelas pada `public/models/keras/labels.json` (array `classes`) agar cocok persis dengan urutan index output model Keras teman Anda (`0, 1, 2, ...`), serta `inputSize` (misal `224` atau `150` atau `128`) dan `normalization` (`"0_to_1"` atau `"-1_to_1"`).

---

## Opsi 2: Format Keras Python Asli (`.h5` atau `.keras`)
Jika Anda langsung menaruh file `model.h5` atau `model.keras`:

1. Taruh file `.h5` atau `.keras` Anda di salah satu lokasi berikut:
   - `public/models/keras/model.h5` (atau `model.keras`)
   - atau folder `models/keras_raw/model.h5` (atau `model.keras`)
2. Pastikan Python environment memiliki `tensorflow` dan `pillow` terpasang:
   ```bash
   pip install tensorflow pillow numpy
   ```
3. Server Node.js (`POST /api/keras/predict`) akan otomatis mendeteksi model `.h5`/`.keras` dan menjalankan prediksi melalui `scripts/keras_predict.py`.
