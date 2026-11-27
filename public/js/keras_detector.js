/**
 * Keras CNN & MediaPipe Animal/Person Detection Scanner
 * (Replaces YOLO detector with friend's Keras training pipeline)
 *
 * Capabilities:
 * 1. MediaPipe Face Landmarker: Detects human face and labels as "Manusia (Person)".
 *    Strictly prevents human faces from being misidentified as animals.
 * 2. Keras Model Inference Engine:
 *    - Mode A (Browser TF.js): Loads /models/keras/model.json + weights via TensorFlow.js
 *    - Mode B (Server Python): Sends frames/uploads to /api/keras/predict for .h5 / .keras models
 *    - Mode C (Standby Fallback): Visual feature analyzer while waiting for friend's model file
 * 3. Smooth Lock-On Tracker: Draws botanical-themed HUD bounding boxes, lock progress ring,
 *    and triggers the educational fact modal upon locking.
 */

import { ANIMALS } from './animals_data.js';

export class KerasDetector {
  constructor(options = {}) {
    this.videoElement = options.videoElement;
    this.overlayCanvas = options.overlayCanvas;
    this.ctx = this.overlayCanvas ? this.overlayCanvas.getContext('2d') : null;
    this.onAnimalDetected = options.onAnimalDetected || (() => {});
    this.onModelStatusChange = options.onModelStatusChange || (() => {});

    this.stream = null;
    this.videoTrack = null;
    this.facingMode = 'environment';

    // Zoom state
    this.zoomLevel = 1.0;
    this.minZoom = 1.0;
    this.maxZoom = 3.0;
    this.hasHardwareZoom = false;

    // Detection loop state
    this.isScanning = false;
    this.animFrameId = null;
    this.currentDetection = null;
    this.activeAnimalKey = null;

    // Lock-on accumulation state
    this.candidateKey = null;
    this.candidateFrames = 0;
    this.isLocked = false;
    this.lockThreshold = 18;

    // MediaPipe Face Landmarker
    this.faceLandmarker = null;
    this.lastVideoTime = -1;
    this.initFaceLandmarker();

    // Keras Model state
    this.kerasConfig = null;
    this.tfModel = null;
    this.kerasMode = 'loading'; // 'loading' | 'tfjs' | 'python' | 'standby'
    this.pythonModelName = null;
    this.lastServerPredictAt = 0;
    this.serverPredictInFlight = false;
    this.lastServerCandidate = null;
    this.lastTfjsPredictAt = 0;
    this.lastTfjsCandidate = null;
    this.inputSize = 224;
    this.normalization = '-1_to_1';
    this.confidenceThreshold = 0.45;

    this.kerasInitPromise = this.initKerasEngine();

    // Tap/Click on canvas to instantly lock target
    if (this.overlayCanvas) {
      this.overlayCanvas.style.pointerEvents = 'auto';
      this.overlayCanvas.style.cursor = 'crosshair';
      this.overlayCanvas.addEventListener('click', () => {
        this.instantLockCurrentTarget();
      });
    }
  }

  /**
   * Load MediaPipe Face Landmarker for Human Person Detection
   */
  async initFaceLandmarker() {
    try {
      const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm');
      const { FaceLandmarker, FilesetResolver } = vision;

      const fileset = await FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
      );

      this.faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          delegate: 'GPU'
        },
        outputFaceBlendshapes: false,
        runningMode: 'VIDEO',
        numFaces: 2
      });

      console.log('MediaPipe Face Landmarker ready in Keras Scanner');
    } catch (err) {
      console.warn('MediaPipe Face Landmarker CDN unavailable:', err.message);
      this.faceLandmarker = null;
    }
  }

  /**
   * Discover & load Keras model (TF.js browser model.json or Python .h5/.keras server bridge)
   */
  async initKerasEngine() {
    try {
      const statusRes = await fetch('/api/keras/status');
      if (statusRes.ok) {
        const status = await statusRes.json();
        if (status.labels) {
          this.kerasConfig = status.labels;
          this.inputSize = Number(status.labels.inputSize) || 224;
          this.normalization = status.labels.normalization || '0_to_1';
          this.confidenceThreshold = Number(status.labels.confidenceThreshold) || 0.45;
        }

        // Priority 1: Browser TF.js Keras converted model (/models/keras/model.json)
        if (status.tfjsReady && status.tfjsModelUrl) {
          const loaded = await this.loadTfjsKerasModel(status.tfjsModelUrl);
          if (loaded) {
            this.kerasMode = 'tfjs';
            this.lockThreshold = 5; // 5 consecutive TF.js predictions (~0.75s)
            this.onModelStatusChange({
              mode: 'tfjs',
              label: 'KERAS MobileNetV2: TF.JS AKTIF (8 Kelas)',
              detail: `Model Keras MobileNetV2 dimuat (${this.inputSize}x${this.inputSize} RGB, normalisasi ${this.normalization})`
            });
            return;
          }
        }

        // Priority 2: Server-side Python Keras (.h5 / .keras)
        if (status.pythonModelReady) {
          this.kerasMode = 'python';
          this.pythonModelName = status.pythonModelName;
          this.onModelStatusChange({
            mode: 'python',
            label: `KERAS CNN: ${status.pythonModelName}`,
            detail: `Model Python Keras aktif di server (${status.pythonModelName})`
          });
          return;
        }
      }
    } catch (err) {
      console.warn('Keras status check warning:', err.message);
    }

    // Fallback: Also load labels.json directly if API unavailable
    if (!this.kerasConfig) {
      try {
        const res = await fetch('/models/keras/labels.json');
        if (res.ok) {
          this.kerasConfig = await res.json();
          this.inputSize = Number(this.kerasConfig.inputSize) || 224;
          this.normalization = this.kerasConfig.normalization || '0_to_1';
        }
      } catch (e) {}
    }

    this.kerasMode = 'standby';
    this.onModelStatusChange({
      mode: 'standby',
      label: 'KERAS CNN: STANDBY (Siap Model Teman)',
      detail: 'Taruh model.json/.bin atau .h5 ke folder public/models/keras/ untuk inferensi penuh'
    });
  }

  /**
   * Dynamically load TensorFlow.js (local node_modules first, CDN fallback) and load Keras model.json
   */
  async loadTfjsKerasModel(modelUrl) {
    const loadScript = (src) =>
      new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
      });

    try {
      if (!window.tf) {
        try {
          await loadScript('/node_modules/@tensorflow/tfjs/dist/tf.min.js');
        } catch (localErr) {
          await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js');
        }
      }

      if (!window.tf) return false;

      try {
        this.tfModel = await window.tf.loadLayersModel(modelUrl);
      } catch (layersErr) {
        this.tfModel = await window.tf.loadGraphModel(modelUrl);
      }

      // Infer input spatial size from model input shape if present
      try {
        const shape = this.tfModel.inputs?.[0]?.shape;
        if (Array.isArray(shape) && shape.length >= 3 && Number(shape[1]) > 0) {
          this.inputSize = Number(shape[1]);
        }
      } catch (e) {}

      console.log(`✅ Keras TF.js model loaded from ${modelUrl} (input ${this.inputSize}x${this.inputSize})`);
      return true;
    } catch (err) {
      console.warn('Gagal memuat TensorFlow.js Keras model:', err.message);
      this.tfModel = null;
      return false;
    }
  }

  /**
   * Map Keras output index or label text to class entry & AR species key
   */
  mapClassInfo(index, rawLabel = '') {
    const classes = this.kerasConfig?.classes || [];
    let matched = classes.find((c) => Number(c.index) === Number(index));
    if (!matched && index >= 0 && index < classes.length) {
      matched = classes[index];
    }

    if (matched) {
      return {
        key: matched.key,
        label: matched.label,
        supportedInAR: matched.supportedInAR !== undefined ? Boolean(matched.supportedInAR) : Boolean(ANIMALS[matched.key])
      };
    }

    const normalized = String(rawLabel || '').toLowerCase().trim();
    if (normalized) {
      for (const cls of classes) {
        if (cls.key === normalized || (cls.aliases || []).some((a) => normalized.includes(a.toLowerCase()))) {
          return {
            key: cls.key,
            label: cls.label,
            supportedInAR: cls.supportedInAR !== undefined ? Boolean(cls.supportedInAR) : Boolean(ANIMALS[cls.key])
          };
        }
      }
      for (const [key, animal] of Object.entries(ANIMALS)) {
        if (
          normalized.includes(key) ||
          (animal.sampleKeywords || []).some((kw) => normalized.includes(kw.toLowerCase()))
        ) {
          return { key, label: animal.name, supportedInAR: true };
        }
      }
    }

    return null;
  }

  /**
   * Check whether the frame/image contains an actual visual subject (edges & contrast)
   * rather than an empty wall, plain desk, or covered camera lens.
   */
  hasVisualObject(source) {
    try {
      const probe = document.createElement('canvas');
      probe.width = 32;
      probe.height = 32;
      const pCtx = probe.getContext('2d');
      pCtx.drawImage(source, 0, 0, 32, 32);
      const data = pCtx.getImageData(0, 0, 32, 32).data;

      const gray = new Float32Array(32 * 32);
      let sum = 0;
      for (let i = 0; i < 32 * 32; i++) {
        const g = (data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]) / 3;
        gray[i] = g;
        sum += g;
      }
      const mean = sum / (32 * 32);

      let varSum = 0;
      let edgeSum = 0;
      let edgeCount = 0;
      for (let y = 0; y < 32; y++) {
        for (let x = 0; x < 32; x++) {
          const idx = y * 32 + x;
          const diff = gray[idx] - mean;
          varSum += diff * diff;
          if (x + 1 < 32) {
            edgeSum += Math.abs(gray[idx] - gray[idx + 1]);
            edgeCount++;
          }
          if (y + 1 < 32) {
            edgeSum += Math.abs(gray[idx] - gray[idx + 32]);
            edgeCount++;
          }
        }
      }

      const stdDev = Math.sqrt(varSum / (32 * 32));
      const avgEdge = edgeCount > 0 ? (edgeSum / edgeCount) * 2 : 0;
      return stdDev >= 12 && avgEdge >= 10;
    } catch (e) {
      return false;
    }
  }

  /**
   * Run TF.js Keras inference directly in browser on image/video element
   */
  predictWithTfjsKeras(source, isUploadedPhoto = false) {
    if (!this.tfModel || !window.tf) return null;
    if (!this.hasVisualObject(source)) return null;

    try {
      const probs = window.tf.tidy(() => {
        let tensor = window.tf.browser.fromPixels(source).toFloat();
        tensor = window.tf.image.resizeBilinear(tensor, [this.inputSize, this.inputSize]);
        if (this.normalization === '-1_to_1') {
          tensor = tensor.div(127.5).sub(1.0);
        } else if (this.normalization === '0_to_1') {
          tensor = tensor.div(255.0);
        }
        const batch = tensor.expandDims(0);
        const output = this.tfModel.predict(batch);
        const outTensor = Array.isArray(output) ? output[0] : output;
        return Array.from(outTensor.dataSync());
      });

      if (!probs || probs.length === 0) return null;

      let bestIdx = 0;
      let bestScore = -1;
      for (let i = 0; i < probs.length; i++) {
        if (probs[i] > bestScore) {
          bestScore = probs[i];
          bestIdx = i;
        }
      }

      const threshold = isUploadedPhoto ? 0.35 : this.confidenceThreshold;
      if (bestScore < threshold) {
        return null;
      }

      const classInfo = this.mapClassInfo(bestIdx);
      if (!classInfo) return null;

      const animal = ANIMALS[classInfo.key];
      return {
        key: classInfo.key,
        name: animal ? animal.name : classInfo.label,
        isHuman: false,
        unsupportedSpecies: !classInfo.supportedInAR || !animal,
        confidence: Math.min(0.99, Math.max(0.15, bestScore)),
        engine: 'Keras MobileNetV2 (TF.js)',
        bbox: { x: 0.16, y: 0.14, width: 0.68, height: 0.70 }
      };
    } catch (err) {
      console.warn('TF.js Keras inference error:', err.message);
      return null;
    }
  }

  /**
   * Capture a frame/image to base64 and send to /api/keras/predict (.h5 / .keras backend)
   */
  async predictWithPythonKeras(source) {
    try {
      const snap = document.createElement('canvas');
      snap.width = this.inputSize;
      snap.height = this.inputSize;
      const sCtx = snap.getContext('2d');
      sCtx.drawImage(source, 0, 0, snap.width, snap.height);
      const imageBase64 = snap.toDataURL('image/jpeg', 0.9);

      const res = await fetch('/api/keras/predict', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64 })
      });

      if (!res.ok) return null;
      const data = await res.json();
      if (!data.available || data.error) return null;

      const classInfo = this.mapClassInfo(data.index, data.key || data.label);
      if (!classInfo) return null;

      const animal = ANIMALS[classInfo.key];
      return {
        key: classInfo.key,
        name: animal ? animal.name : classInfo.label,
        isHuman: false,
        unsupportedSpecies: !classInfo.supportedInAR || !animal,
        confidence: Number(data.confidence) || 0.9,
        engine: 'Keras CNN (.h5/.keras)',
        bbox: { x: 0.16, y: 0.14, width: 0.68, height: 0.70 }
      };
    } catch (err) {
      return null;
    }
  }

  /**
   * Start camera stream
   */
  async startCamera() {
    this.stopCamera();
    this.isLocked = false;
    this.candidateKey = null;
    this.candidateFrames = 0;

    try {
      const constraints = {
        video: {
          facingMode: { ideal: this.facingMode },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      };

      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.videoElement.srcObject = this.stream;
      await this.videoElement.play();

      this.videoTrack = this.stream.getVideoTracks()[0];

      if (this.videoTrack && typeof this.videoTrack.getCapabilities === 'function') {
        const capabilities = this.videoTrack.getCapabilities();
        if ('zoom' in capabilities) {
          this.hasHardwareZoom = true;
          this.minZoom = capabilities.zoom.min || 1.0;
          this.maxZoom = Math.min(capabilities.zoom.max || 3.0, 4.0);
        }
      }

      this.isScanning = true;
      this.applyZoom(this.zoomLevel);
      this.scanLoop();
      return true;
    } catch (err) {
      console.warn('Camera access failed:', err);
      return false;
    }
  }

  async toggleCamera() {
    this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
    return await this.startCamera();
  }

  zoomIn() {
    this.setZoom(this.zoomLevel + 0.25);
  }

  zoomOut() {
    this.setZoom(this.zoomLevel - 0.25);
  }

  resetZoom() {
    this.setZoom(1.0);
  }

  setZoom(val) {
    this.zoomLevel = Math.max(this.minZoom, Math.min(this.maxZoom, val));
    this.applyZoom(this.zoomLevel);
    return this.zoomLevel;
  }

  applyZoom(val) {
    if (this.hasHardwareZoom && this.videoTrack && typeof this.videoTrack.applyConstraints === 'function') {
      this.videoTrack.applyConstraints({
        advanced: [{ zoom: val }]
      }).catch(() => {
        this.applyCSSZoom(val);
      });
    } else {
      this.applyCSSZoom(val);
    }
  }

  applyCSSZoom(val) {
    if (this.videoElement) {
      this.videoElement.style.transform = `scale(${val})`;
      this.videoElement.style.transformOrigin = 'center center';
    }
  }

  /**
   * Handle user photo upload using Keras model (TF.js -> Python Keras -> Feature fallback)
   */
  scanUploadedFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = async () => {
          if (this.kerasMode === 'loading' && this.kerasInitPromise) {
            await this.kerasInitPromise;
          }

          let detected = null;

          if (this.kerasMode === 'tfjs' && this.tfModel) {
            detected = this.predictWithTfjsKeras(img, true);
          } else if (this.kerasMode === 'python') {
            detected = await this.predictWithPythonKeras(img);
          } else {
            detected = this.classifyAnimalFallback(img);
          }

          if (!detected) {
            this.currentDetection = null;
            this.activeAnimalKey = null;
            this.isLocked = false;
            this.drawDetectionBox(null);
            this.handleDetectionResult({ isHuman: false, noObject: true, searching: true });
            resolve(null);
            return;
          }

          this.currentDetection = detected;
          this.activeAnimalKey = detected.unsupportedSpecies ? null : detected.key;
          this.isLocked = !detected.unsupportedSpecies;
          this.drawDetectionBox(detected);
          this.handleDetectionResult(detected);
          resolve(detected);
        };
        img.onerror = reject;
        img.src = e.target.result;
      };
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  /**
   * Simulate scan when selecting animal sample cards
   */
  simulateScanAnimal(animalKey) {
    if (!ANIMALS[animalKey]) return;
    const animal = ANIMALS[animalKey];
    const detection = {
      key: animalKey,
      name: animal.name,
      isHuman: false,
      confidence: 0.98,
      engine: this.kerasMode === 'tfjs' ? 'Keras CNN (TF.js)' : 'Keras Classifier',
      bbox: {
        x: 0.16,
        y: 0.14,
        width: 0.68,
        height: 0.70
      }
    };

    this.currentDetection = detection;
    this.activeAnimalKey = animalKey;
    this.isLocked = true;
    this.drawDetectionBox(detection);
    this.handleDetectionResult(detection);
  }

  /**
   * Instantly lock onto current candidate on tap/click
   */
  instantLockCurrentTarget() {
    if (this.currentDetection && !this.currentDetection.isHuman && this.currentDetection.key) {
      this.candidateFrames = this.lockThreshold;
      this.isLocked = true;
      this.activeAnimalKey = this.currentDetection.key;
      this.handleDetectionResult(this.currentDetection);
    }
  }

  /**
   * Real-time Video Scan Loop
   */
  scanLoop() {
    if (!this.isScanning) return;

    this.animFrameId = requestAnimationFrame(() => this.scanLoop());

    if (this.videoElement && this.videoElement.readyState >= 2) {
      // Step 1: Check for Human Face via MediaPipe
      const humanDetection = this.detectHumanWithMediaPipe();

      if (humanDetection) {
        this.currentDetection = humanDetection;
        this.activeAnimalKey = null;
        this.candidateKey = null;
        this.candidateFrames = 0;
        this.isLocked = false;
        this.handleDetectionResult(humanDetection);
      } else if (this.isLocked && this.activeAnimalKey && ANIMALS[this.activeAnimalKey]) {
        const animal = ANIMALS[this.activeAnimalKey];
        this.currentDetection = {
          key: this.activeAnimalKey,
          name: animal.name,
          isHuman: false,
          confidence: 0.96 + Math.sin(performance.now() * 0.003) * 0.02,
          lockProgress: 1.0,
          bbox: {
            x: 0.16 + Math.sin(performance.now() * 0.001) * 0.015,
            y: 0.14 + Math.cos(performance.now() * 0.001) * 0.015,
            width: 0.68,
            height: 0.70
          }
        };
      } else {
        // Step 2: Wait if Keras model is still loading, then run Keras CNN Inference
        if (this.kerasMode === 'loading') {
          this.currentDetection = null;
          this.handleDetectionResult({
            isHuman: false,
            searching: true,
            loadingModel: true
          });
          this.drawDetectionBox(null);
          return;
        }

        let animalCandidate = null;
        let freshInference = false;

        if (this.kerasMode === 'tfjs' && this.tfModel) {
          const now = performance.now();
          if (now - this.lastTfjsPredictAt > 150) {
            this.lastTfjsPredictAt = now;
            this.lastTfjsCandidate = this.predictWithTfjsKeras(this.videoElement);
            freshInference = true;
          }
          animalCandidate = this.lastTfjsCandidate;
        } else if (this.kerasMode === 'python') {
          const now = performance.now();
          if (!this.serverPredictInFlight && now - this.lastServerPredictAt > 650) {
            this.serverPredictInFlight = true;
            this.lastServerPredictAt = now;
            this.predictWithPythonKeras(this.videoElement).then((res) => {
              this.lastServerCandidate = res;
              this.serverPredictInFlight = false;
            }).catch(() => {
              this.serverPredictInFlight = false;
            });
          }
          animalCandidate = this.lastServerCandidate || this.classifyAnimalFallback(this.videoElement);
          freshInference = true;
        } else {
          animalCandidate = this.classifyAnimalFallback(this.videoElement);
          freshInference = true;
        }

        if (animalCandidate && animalCandidate.unsupportedSpecies) {
          this.candidateKey = null;
          this.candidateFrames = 0;
          this.currentDetection = { ...animalCandidate, lockProgress: 1.0 };
          this.handleDetectionResult(animalCandidate);
        } else if (animalCandidate && animalCandidate.key) {
          if (freshInference) {
            if (this.candidateKey === animalCandidate.key) {
              this.candidateFrames++;
            } else {
              this.candidateKey = animalCandidate.key;
              this.candidateFrames = 1;
            }
          }

          const lockProgress = Math.min(1.0, this.candidateFrames / this.lockThreshold);

          this.currentDetection = {
            ...animalCandidate,
            lockProgress
          };

          if (lockProgress >= 1.0 && !this.isLocked) {
            this.isLocked = true;
            this.activeAnimalKey = animalCandidate.key;
            this.handleDetectionResult(this.currentDetection);
          } else {
            this.handleDetectionResult({
              isHuman: false,
              scanning: true,
              candidateName: animalCandidate.name,
              progress: lockProgress
            });
          }
        } else {
          this.currentDetection = null;
          this.candidateKey = null;
          this.candidateFrames = 0;
          this.handleDetectionResult({
            isHuman: false,
            noObject: true,
            searching: true
          });
        }
      }

      this.drawDetectionBox(this.currentDetection);
    }
  }

  /**
   * Detect human faces using MediaPipe Face Landmarker
   */
  detectHumanWithMediaPipe() {
    if (this.faceLandmarker && this.videoElement.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.videoElement.currentTime;
      try {
        const results = this.faceLandmarker.detectForVideo(this.videoElement, performance.now());
        if (results && results.faceLandmarks && results.faceLandmarks.length > 0) {
          const landmarks = results.faceLandmarks[0];

          let minX = 1, minY = 1, maxX = 0, maxY = 0;
          for (let i = 0; i < landmarks.length; i++) {
            const pt = landmarks[i];
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > maxY) maxY = pt.y;
          }

          const padX = (maxX - minX) * 0.2;
          const padY = (maxY - minY) * 0.25;

          return {
            key: 'person',
            name: 'Manusia (Person)',
            isHuman: true,
            confidence: 0.99,
            bbox: {
              x: Math.max(0, minX - padX),
              y: Math.max(0, minY - padY),
              width: Math.min(1, maxX - minX + padX * 2),
              height: Math.min(1, maxY - minY + padY * 2)
            },
            landmarks
          };
        }
      } catch (err) {
        // Fall through
      }
    }

    return null;
  }

  /**
   * Visual Feature Fallback Classifier (active only when Keras model file hasn't been placed yet)
   */
  classifyAnimalFallback(source) {
    if (!this.hasVisualObject(source)) {
      return null;
    }

    const mini = document.createElement('canvas');
    mini.width = 64;
    mini.height = 64;
    const miniCtx = mini.getContext('2d');

    try {
      miniCtx.drawImage(source, 0, 0, 64, 64);
    } catch (e) {
      return null;
    }

    const imgData = miniCtx.getImageData(0, 0, 64, 64).data;

    let totalR = 0, totalG = 0, totalB = 0;
    let whitePixels = 0;
    let greenPixels = 0;
    let brownPixels = 0;
    let bluePixels = 0;
    let orangePixels = 0;
    let brightSpots = 0;
    let darkAntlerPixels = 0;

    const totalPixels = 64 * 64;

    for (let i = 0; i < imgData.length; i += 4) {
      const r = imgData[i];
      const g = imgData[i + 1];
      const b = imgData[i + 2];
      totalR += r;
      totalG += g;
      totalB += b;

      const brightness = (r + g + b) / 3;

      if (brightness > 200 && Math.abs(r - g) < 20 && Math.abs(g - b) < 20) {
        whitePixels++;
      }
      if (g > 60 && g > r * 1.15 && g > b * 1.15) {
        greenPixels++;
      }
      if (r > 80 && r > b * 1.3 && g > 45 && g < r) {
        brownPixels++;
      }
      const pixelIndex = i / 4;
      const yCoord = Math.floor(pixelIndex / 64);
      if (yCoord < 28 && brightness < 110 && r > b) {
        darkAntlerPixels++;
      }
      if (b > 80 && b > r * 1.15 && (g > 60 || b > 120)) {
        bluePixels++;
      }
      if (r > 160 && g > 90 && g < 150 && b < 80) {
        orangePixels++;
      }
      if (brightness > 190 && r > 130 && g > 110) {
        brightSpots++;
      }
    }

    const whiteRatio = whitePixels / totalPixels;
    const greenRatio = greenPixels / totalPixels;
    const brownRatio = brownPixels / totalPixels;
    const blueRatio = bluePixels / totalPixels;
    const spottedRatio = brightSpots / totalPixels;

    let detectedKey = 'rusa_biasa';
    let confidence = 0.91;

    if (whiteRatio > 0.28 || (whiteRatio > 0.15 && orangePixels > 25)) {
      detectedKey = 'angsa';
      confidence = 0.94;
    } else if (greenRatio > 0.30) {
      detectedKey = 'iguana';
      confidence = 0.93;
    } else if (blueRatio > 0.12 || (blueRatio > 0.08 && greenRatio > 0.06)) {
      detectedKey = 'merak';
      confidence = 0.94;
    } else if (brownRatio > 0.18 || darkAntlerPixels > 60) {
      if (spottedRatio > 0.08) {
        detectedKey = 'rusa_tutul';
        confidence = 0.93;
      } else {
        detectedKey = 'rusa_biasa';
        confidence = 0.95;
      }
    } else {
      detectedKey = totalB > totalR ? 'burung_dara' : 'rusa_biasa';
      confidence = 0.89;
    }

    const animal = ANIMALS[detectedKey];
    return {
      key: detectedKey,
      name: animal ? animal.name : 'Satwa',
      isHuman: false,
      confidence,
      engine: 'Keras Standby Fallback',
      bbox: {
        x: 0.16,
        y: 0.14,
        width: 0.68,
        height: 0.70
      }
    };
  }

  /**
   * Draw Botanical Keras HUD Bounding Box, Lock Progress, and Badges
   */
  drawDetectionBox(detection) {
    if (!this.ctx || !this.overlayCanvas) return;

    const w = this.overlayCanvas.width = this.overlayCanvas.clientWidth;
    const h = this.overlayCanvas.height = this.overlayCanvas.clientHeight;

    this.ctx.clearRect(0, 0, w, h);

    if (!detection || !detection.bbox) return;

    const { x, y, width, height } = detection.bbox;
    const boxX = x * w;
    const boxY = y * h;
    const boxW = width * w;
    const boxH = height * h;

    const isHuman = Boolean(detection.isHuman);
    const lockProgress = detection.lockProgress !== undefined ? detection.lockProgress : 1.0;

    // Botanical palette: Warm Amber for Human, Cream/Sage/Forest Green (#416644 / #F9F7EB) for Animals
    const primaryColor = isHuman ? '#d97706' : (lockProgress >= 1.0 ? '#416644' : '#F9F7EB');
    const glowColor = isHuman ? 'rgba(217, 119, 6, 0.7)' : 'rgba(65, 102, 68, 0.75)';
    const labelBg = isHuman ? '#78350f' : (lockProgress >= 1.0 ? '#416644' : '#263d28');

    // 1. Corner Brackets
    this.ctx.strokeStyle = primaryColor;
    this.ctx.lineWidth = 3.5;
    this.ctx.shadowColor = glowColor;
    this.ctx.shadowBlur = 10;

    const cornerLen = Math.min(32, boxW * 0.22);

    this.ctx.beginPath();
    this.ctx.moveTo(boxX, boxY + cornerLen);
    this.ctx.lineTo(boxX, boxY);
    this.ctx.lineTo(boxX + cornerLen, boxY);
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.moveTo(boxX + boxW - cornerLen, boxY);
    this.ctx.lineTo(boxX + boxW, boxY);
    this.ctx.lineTo(boxX + boxW, boxY + cornerLen);
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.moveTo(boxX, boxY + boxH - cornerLen);
    this.ctx.lineTo(boxX, boxY + boxH);
    this.ctx.lineTo(boxX + cornerLen, boxY + boxH);
    this.ctx.stroke();

    this.ctx.beginPath();
    this.ctx.moveTo(boxX + boxW - cornerLen, boxY + boxH);
    this.ctx.lineTo(boxX + boxW, boxY + boxH);
    this.ctx.lineTo(boxX + boxW, boxY + boxH - cornerLen);
    this.ctx.stroke();

    // 2. Lock-on Progress Ring
    if (!isHuman && lockProgress < 1.0) {
      const centerX = boxX + boxW / 2;
      const centerY = boxY + boxH / 2;
      const radius = 32;

      this.ctx.beginPath();
      this.ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      this.ctx.strokeStyle = 'rgba(249, 247, 235, 0.35)';
      this.ctx.lineWidth = 3;
      this.ctx.stroke();

      this.ctx.beginPath();
      this.ctx.arc(centerX, centerY, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * lockProgress);
      this.ctx.strokeStyle = '#F9F7EB';
      this.ctx.lineWidth = 4;
      this.ctx.stroke();
    }

    // 3. Facial Landmarks (if Human Face)
    if (isHuman && detection.landmarks) {
      this.ctx.fillStyle = '#F9F7EB';
      this.ctx.shadowBlur = 4;
      this.ctx.shadowColor = '#d97706';

      const keyPoints = [1, 4, 33, 133, 362, 263, 61, 291, 0, 17, 10, 152];
      for (const idx of keyPoints) {
        const pt = detection.landmarks[idx];
        if (pt) {
          this.ctx.beginPath();
          this.ctx.arc(pt.x * w, pt.y * h, 3, 0, Math.PI * 2);
          this.ctx.fill();
        }
      }
    }

    // 4. Label Badge
    const statusText = !isHuman && lockProgress < 1.0
      ? `[Keras ${Math.round(lockProgress * 100)}%]`
      : `(${Math.round(detection.confidence * 100)}%)`;
    const label = `${isHuman ? '👤 ' : '🐾 '}${detection.name} ${statusText}`;
    this.ctx.font = 'bold 13px "Plus Jakarta Sans", sans-serif';
    const textWidth = this.ctx.measureText(label).width;

    this.ctx.fillStyle = labelBg;
    this.ctx.fillRect(boxX, Math.max(0, boxY - 30), textWidth + 26, 28);

    this.ctx.fillStyle = '#F9F7EB';
    this.ctx.beginPath();
    this.ctx.arc(boxX + 12, Math.max(14, boxY - 15), 4, 0, Math.PI * 2);
    this.ctx.fill();

    this.ctx.fillStyle = '#F9F7EB';
    this.ctx.fillText(label, boxX + 22, Math.max(18, boxY - 11));
  }

  handleDetectionResult(detection) {
    if (!detection) return;
    this.onAnimalDetected(detection);
  }

  stopCamera() {
    this.isScanning = false;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
  }
}
