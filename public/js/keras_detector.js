import { stateFetch } from './db.js';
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

    // Scanning & locking state
    this.isScanning = false;
    this.animFrameId = null;
    this.isLocked = false;
    this.activeAnimalKey = null;
    this.currentDetection = null;

    // Prediction smoothing state (Section 6)
    this.inferenceIntervalMs = 300;
    this.lastInferenceAt = 0;
    this.inferenceInFlight = false;
    this.predictionBuffer = [];
    this.bufferSize = 3;
    this.minConsensus = 2;
    this.consensusExpiryMs = 5000;
    this.visualHoldMs = 700;
    this.lastTargetCenter = null;
    this.missedPredictions = 0;

    this.confidenceThreshold = 0.65;
    this.generation = 0;
    this.nextRequestAt = 0;
    this.guardReady = false;
    this.guardMode = 'VIDEO';
    this.uploading = false;


  // Model readiness & error state (Section 7: no fallback guessing)
    this.modelState = 'loading'; // 'loading' | 'ready' | 'error'
    this.modelError = null;

    // MediaPipe Face Guard
    this.faceLandmarker = null;
    this.lastVideoTime = -1;
    this.guardPromise = null;

    this.initPromise = null;

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden || !this.isScanning || this.isLocked || this.uploading) return;
      this.generation++;
      this.resetSmoothingBuffer();
      this.currentDetection = null;
      this.lastVideoTime = -1;
      this.lastHuman = null;
      this.drawDetectionBox(null);
    });

    // Tap/Click on canvas only works when a stable or locked detection exists; never forces unstable guess
    if (this.overlayCanvas) {
      this.overlayCanvas.style.pointerEvents = 'auto';
      this.overlayCanvas.style.cursor = 'crosshair';
      this.overlayCanvas.addEventListener('click', () => {
        this.instantLockCurrentTarget();
      });
    }
  }

  loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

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
    } catch (err) {
      console.warn('MediaPipe Face Landmarker unavailable:', err.message);
      this.faceLandmarker = null;
    }
    this.guardReady = !!this.faceLandmarker;
    return this.guardReady;
  }

  async initModels() {
    this.modelState = 'loading';
    try {
      const res = await fetch('/api/scanner/status', {cache:'no-store', signal:AbortSignal.timeout(5000)});
      const data = await res.json();
      if (!res.ok || !data.ready) throw new Error('AI server offline');
      this.modelState = 'ready';
      this.onModelStatusChange({mode:'ready',label:'Pemindai siap',detail:'Arahkan kamera ke satwa'});
      return true;
    } catch {
      this.modelState = 'error';
      this.modelError = 'Pemindai belum tersedia. Mencoba kembali...';
      this.onModelStatusChange({mode:'standby',label:'Pemindai tidak tersedia',detail:this.modelError});
      return false;
    }
  }


  getSourceDimensions(source) {
    if (!source) return { width: 0, height: 0 };
    return {
      width: source.videoWidth || source.naturalWidth || source.width || 0,
      height: source.videoHeight || source.naturalHeight || source.height || 0
    };
  }

  async predict(source) {
    const {width,height} = this.getSourceDimensions(source);
    if (!width || !height) throw new Error('Gambar belum siap');
    const canvas = this.encodeCanvas ||= document.createElement('canvas');
    const scale = Math.min(1, 1280 / Math.max(width,height));
    canvas.width = Math.max(1,Math.round(width*scale));
    canvas.height = Math.max(1,Math.round(height*scale));
    canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
    const requestStart=performance.now();
    // Keep the original aspect ratio and respect the server's decoded 2 MiB limit.
    let quality = 0.90;
    let imageBase64, imageBytes;
    const maxBytes = 2 * 1024 * 1024;
    for (;;) {
      imageBase64 = canvas.toDataURL('image/jpeg', quality);
      if (!imageBase64.startsWith('data:image/jpeg;base64,')) throw new Error('JPEG encoding failed');
      const encoded = imageBase64.split(',')[1];
      imageBytes = encoded.length * 3 / 4 - (encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0);
      if (imageBytes <= maxBytes) break;
      if (quality > 0.71) { quality = Math.max(0.70, quality - 0.05); continue; }
      if (Math.max(canvas.width, canvas.height) <= 320) throw new Error('Gambar terlalu besar');
      canvas.width = Math.max(1, Math.round(canvas.width * 0.8));
      canvas.height = Math.max(1, Math.round(canvas.height * 0.8));
      canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
      quality = 0.90;
    }
    const encode_ms = Math.round(performance.now()-requestStart);
    const res = await stateFetch('/api/scanner/predict', {method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({imageBase64}),signal:AbortSignal.timeout(20000)});
    if (!res.ok) {
      const e = new Error('AI request gagal'); e.status=res.status;
      e.retryAfter = res.headers.get('Retry-After');
      if (res.status === 429) console.warn('[SCAN_BUSY]', {retryAfter:e.retryAfter, response:await res.text().catch(()=> '')});
      throw e;
    }
    const d = await res.json();
    console.info('[SCAN_TIMING]', {roundtrip_ms:Math.round(performance.now()-requestStart),...d.timing,gpu_pipeline_ms:d.total_ms,queue_ms:d.queue_ms,detected:d.detected,predicted_label:d.predicted_label,confidence:d.confidence,accepted:d.accepted,source_width:width,source_height:height,input_width:canvas.width,input_height:canvas.height,image_kb:Math.round(imageBytes/1024),jpeg_quality:Math.round(quality*100),encode_ms});
    const b = d.bbox;
    const bbox = b && d.image_width>0 && d.image_height>0 ? {x:b.x1/d.image_width,y:b.y1/d.image_height,width:(b.x2-b.x1)/d.image_width,height:(b.y2-b.y1)/d.image_height} : null;
    const key = d.accepted && d.confidence>=this.confidenceThreshold && ANIMALS[d.animalKey] ? d.animalKey : null;
    return {bbox,key,name:key?ANIMALS[key].name:'Satwa Terdeteksi',confidence:d.confidence,yoloConfidence:d.detection_confidence,isHuman:false,engine:'YOLOv8n + EfficientNetB0 (Server)'};
  }

  reportError(e) {
    if (e.status === 429) {
      const now = performance.now();
      this.predictionBuffer = this.predictionBuffer.filter(v => now - v.capturedAt <= this.consensusExpiryMs);
      if (!this.predictionBuffer.length) this.resetSmoothingBuffer();
      const seconds = Number(e.retryAfter);
      const delay = e.retryAfter && Number.isFinite(seconds) && seconds >= 0 ? Math.max(400, seconds * 1000) : 1000;
      this.nextRequestAt = now + delay + Math.random()*350;
      this.currentDetection = null;
      this.handleDetectionResult({modelError:'Pemindai sedang sibuk. Mencoba kembali...'});
      return;
    }
    this.resetSmoothingBuffer(); this.currentDetection=null;
    this.nextRequestAt=performance.now()+2000;
    if(e.status===401) { this.stopCamera(); window.dispatchEvent(new Event('animora-session-expired')); }
    this.handleDetectionResult({modelError:e.status===429?'Pemindai sedang sibuk. Mencoba kembali...':e.status===401?'Sesi berakhir. Silakan login.':'Koneksi terganggu. Mencoba kembali...'});
  }


  /**
   * Reset prediction smoothing buffer
   */
  resetSmoothingBuffer() {
    this.updateAnimalProgress(0, 'Mencari satwa...');
    this.predictionBuffer = [];
    this.lastTargetCenter = null;
    this.missedPredictions = 0;
  }

  /**
   * Resume scanning (called on camera start or when user triggers another scan)
   */
  resumeScanning() {
    this.generation++;
    this.isLocked = false;
    this.activeAnimalKey = null;
    this.currentDetection = null;
    this.resetSmoothingBuffer();
    this.drawDetectionBox(null);
  }

  /**
   * Start camera stream
   */
  // Only switch when the browser explicitly identifies a rear main lens.
  async openPreferredCamera(constraints, generation) {
    const media = navigator.mediaDevices;
    let stream = await media.getUserMedia(constraints);
    const stop = s => s.getTracks().forEach(t => t.stop());
    if (generation !== this.generation) { stop(stream); return null; }
    if (this.facingMode !== 'environment') return stream;
    let devices = [];
    try { devices = (await media.enumerateDevices()).filter(d => d.kind === 'videoinput'); }
    catch { return stream; }
    if (generation !== this.generation) { stop(stream); return null; }
    const isMain = label => /\b(back|rear|environment|world)\b/i.test(label) &&
      /\b(main|primary|standard|1x|1×)\b/i.test(label) &&
      !/ultra|tele|macro|depth|front|selfie/i.test(label);
    const track = stream.getVideoTracks()[0];
    const currentId = track.getSettings?.().deviceId;
    const candidates = devices.filter(d => d.deviceId && isMain(d.label));
    const preferred = candidates.length === 1 ? candidates[0] : null;
    console.info('[CAMERA_SELECTION]', {
      available: devices.map(d => d.label || 'Unknown camera'),
      initial: track.label, preferred: preferred?.label || null
    });
    if (!preferred || preferred.deviceId === currentId || isMain(track.label)) return stream;
    // Android may require releasing the first camera before opening another.
    stop(stream);
    try {
      stream = await media.getUserMedia({audio:false, video:{
        ...constraints.video, deviceId:{exact:preferred.deviceId}
      }});
    } catch (error) {
      if (generation !== this.generation) return null;
      console.warn('Main camera unavailable; using browser default:', error.message);
      stream = await media.getUserMedia(constraints);
    }
    if (generation !== this.generation) { stop(stream); return null; }
    return stream;
  }

  async startCamera() {
    this.stopCamera();
    this.resumeScanning();
    const generation = this.generation;
    this.hasHardwareZoom=false; this.minZoom=1; this.maxZoom=3;
    this.zoomLevel=1;
    this.applyCSSZoom(1);
    this.initPromise=this.initModels();
    if (!this.guardPromise) this.guardPromise=this.initFaceLandmarker();

    try {
      const constraints = {
        video: {
          facingMode: { ideal: this.facingMode },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
          frameRate: { ideal: 30, max: 30 }
        },
        audio: false
      };

      const stream = await this.openPreferredCamera(constraints, generation);
      if (!stream) return false;
      if(generation!==this.generation){stream.getTracks().forEach(t=>t.stop());return false;}
      this.stream=stream;
      this.videoElement.srcObject = this.stream;
      await this.videoElement.play();
      if(generation!==this.generation)return false;

      this.videoTrack = this.stream.getVideoTracks()[0];
      if (this.videoTrack && typeof this.videoTrack.getCapabilities === 'function') {
        const capabilities = this.videoTrack.getCapabilities();
        if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
          try { await this.videoTrack.applyConstraints({advanced:[{focusMode:'continuous'}]}); }
          catch (error) { console.warn('Continuous autofocus unavailable:', error.message); }
          if (generation !== this.generation) return false;
        }
        if (capabilities.zoom && Number.isFinite(capabilities.zoom.min) && Number.isFinite(capabilities.zoom.max)) {
          this.hasHardwareZoom = true;
          this.minZoom = capabilities.zoom.min || 1.0;
          this.maxZoom = Math.min(capabilities.zoom.max || 3.0, 4.0);
        }
      }

      this.zoomLevel = Math.max(this.minZoom, Math.min(this.maxZoom, 1));
      if (this.hasHardwareZoom) {
        try { await this.videoTrack.applyConstraints({advanced:[{zoom:this.zoomLevel}]}); }
        catch (error) { console.warn('Initial hardware zoom unavailable:', error.message); }
        if (generation !== this.generation) return false;
      }
      console.info('[CAMERA_SETTINGS]', {
        label: this.videoTrack?.label,
        facingMode: this.videoTrack?.getSettings?.().facingMode,
        zoom: this.videoTrack?.getSettings?.().zoom,
        width: this.videoElement.videoWidth,
        height: this.videoElement.videoHeight,
        frameRate: this.videoTrack?.getSettings?.().frameRate,
        focusMode: this.videoTrack?.getSettings?.().focusMode
      });
      this.isScanning = true;
      this.scanLoop();
      return true;
    } catch (err) {
      if (generation === this.generation) this.stopCamera();
      console.warn('Camera access failed:', err);
      return false;
    }
  }

  async toggleCamera() {
    this.facingMode = this.facingMode === 'environment' ? 'user' : 'environment';
    return await this.startCamera();
  }

  zoomIn() { this.setZoom(this.zoomLevel + 0.25); }
  zoomOut() { this.setZoom(this.zoomLevel - 0.25); }
  resetZoom() { this.setZoom(1.0); }

  setZoom(val) {
    this.zoomLevel = Math.max(this.minZoom, Math.min(this.maxZoom, val));
    this.applyZoom(this.zoomLevel);
    return this.zoomLevel;
  }

  applyZoom(val) {
    if (this.hasHardwareZoom && this.videoTrack && typeof this.videoTrack.applyConstraints === 'function') {
      this.videoTrack.applyConstraints({ advanced: [{ zoom: val }] })
        .catch(() => this.applyCSSZoom(val));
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
   * Scan uploaded photo using YOLOv8n -> Crop (+10%) -> EfficientNetB0 (>= 65%)
   */
  async scanUploadedFile(file) {
    if (this.uploading) return null;
    this.uploading = true;
    this.resumeScanning();
    const generation = this.generation;
    const active = () => generation === this.generation;
    const status = message => this.handleDetectionResult({uploadStatus: message, uploadWorking: ['Menyiapkan foto...', 'Memeriksa foto...', 'Mengenali satwa...'].includes(message)});
    let url, ownsInference = false, stage = 'wait';
    try {
      status('Menyiapkan foto...');
      const deadline = performance.now() + 22000;
      while (this.inferenceInFlight) {
        if (!active()) return null;
        if (performance.now() > deadline) throw new Error('Pemindaian belum selesai. Coba lagi.');
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      if (!active()) return null;
      this.inferenceInFlight = ownsInference = true;
      if (file.size > 25 * 1024 * 1024) throw new Error('Foto terlalu besar. Maksimal 25 MB.');
      stage = 'decode';
      const signature = new Uint8Array(await file.slice(0,12).arrayBuffer());
      const mime = signature[0]===255 && signature[1]===216 && signature[2]===255 ? 'image/jpeg' : signature[0]===137 && signature[1]===80 && signature[2]===78 && signature[3]===71 ? 'image/png' : file.type;
      const photo = mime ? file.slice(0,file.size,mime) : file;
      url = URL.createObjectURL(photo);
      let decoded;
      try {
        decoded = await new Promise((resolve,reject) => {
          const image = new Image();
          image.onload = () => resolve(image);
          image.onerror = reject;
          image.src = url;
        });
      } catch {
        try { decoded = await createImageBitmap(photo); }
        catch { throw new Error('Format foto tidak dapat dibaca. Simpan ulang sebagai JPG atau PNG.'); }
      }
      const img = document.createElement('canvas');
      const {width,height} = this.getSourceDimensions(decoded);
      const scale = Math.min(1,1280/Math.max(width,height));
      img.width = Math.max(1,Math.round(width*scale));
      img.height = Math.max(1,Math.round(height*scale));
      try { img.getContext('2d').drawImage(decoded,0,0,img.width,img.height); }
      finally { decoded.close?.(); }
      stage = 'guard';
      if (!active()) return null;
      status('Memeriksa foto...');
      // Separate CPU image detector avoids changing the live GPU video graph.
      if (!this.imageGuardPromise) {
        this.imageGuardPromise = (async () => {
          const {FaceLandmarker,FilesetResolver} = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/+esm');
          const fileset = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
          return FaceLandmarker.createFromOptions(fileset, {
            baseOptions:{modelAssetPath:'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',delegate:'CPU'},
            runningMode:'IMAGE',numFaces:2,outputFaceBlendshapes:false
          });
        })().catch(error=>{this.imageGuardPromise=null;throw error;});
      }
      const imageGuard = await this.imageGuardPromise;
      if (!active()) return null;
      const result = imageGuard.detect(img);
      if (!Array.isArray(result?.faceLandmarks)) throw new Error('Invalid face check result');
      const human = result.faceLandmarks.length;
      if (!active()) return null;
      if (human) { status('Wajah manusia terdeteksi. Gunakan foto hewan.'); return null; }
      stage = 'predict';
      status('Mengenali satwa...');
      const d = await this.predict(img);
      if (!active()) return null;
      if (!d.key) {
        status(d.bbox ? 'Satwa belum dapat dikenali. Coba foto yang lebih jelas.' : 'Tidak ada hewan terdeteksi pada foto.');
        return null;
      }
      this.isLocked = true;
      this.activeAnimalKey = d.key;
      this.currentDetection = null;
      this.handleDetectionResult(d);
      return d;
    } catch (e) {
      if (active()) {
        if (e.status === 401) this.reportError(e);
        else { console.warn('Upload failed',stage,e); status(e.status === 429 ? 'Pemindai sedang sibuk. Coba lagi.' : stage === 'decode' ? 'Foto tidak dapat dibaca. Coba simpan ulang sebagai JPG atau PNG.' : stage === 'guard' ? 'Pemeriksaan foto gagal. Coba lagi.' : stage === 'wait' ? e.message : 'Foto gagal dikirim atau diproses. Coba lagi.'); }
      }
      return null;
    } finally {
      if (url) URL.revokeObjectURL(url);
      // Keep the upload result visible briefly before live scanning resumes.
      if (active() && !this.isLocked) await new Promise(resolve => setTimeout(resolve, 3000));
      if (ownsInference) this.inferenceInFlight = false;
      this.uploading = false;
    }
  }

  simulateScanAnimal() { this.handleDetectionResult({modelError:'Gunakan kamera atau unggah foto satwa.'}); }


  /**
   * Lock target only if already locked/stable (never locks unstable guesses)
   */
  instantLockCurrentTarget() {
    if (this.isLocked && this.currentDetection && !this.currentDetection.isHuman && this.currentDetection.key) {
      this.handleDetectionResult(this.currentDetection);
    }
  }

  /**
   * Real-time Video Scan Loop
   */
  scanLoop() {
    if(!this.isScanning)return;
    this.animFrameId=requestAnimationFrame(()=>this.scanLoop());
    if(document.hidden || this.uploading || this.videoElement.readyState<2)return;
    if(this.isLocked)return;
    if(!this.guardReady){this.handleDetectionResult({modelError:'Pemindai sedang disiapkan atau tidak tersedia.'});return;}
    const now=performance.now();
    if(now-(this.lastGuardAt ?? -Infinity)<100){this.drawDetectionBox(this.currentDetection);return;}
    this.lastGuardAt=now;
    const human=this.detectHumanWithMediaPipe();
    if(human){this.generation++;this.resetSmoothingBuffer();this.currentDetection=human;this.handleDetectionResult(human);this.drawDetectionBox(human);return;}
    if(this.currentDetection?.isHuman)this.currentDetection=null;
    if(!this.ocrBusy && !this.sharedUpload && !this.inferenceInFlight && now>=this.nextRequestAt && now-this.lastInferenceAt>=400){
      this.inferenceInFlight=true;this.lastInferenceAt=now;
      this.runSinglePipelineInference().finally(()=>{this.inferenceInFlight=false;});
    }
    this.drawDetectionBox(this.currentDetection);
  }

  async runSinglePipelineInference(){
    const generation=this.generation;
    try{
      const capturedAt = performance.now();
      const d=await this.predict(this.videoElement);
      if(document.hidden || generation!==this.generation || !this.isScanning || this.isLocked)return;
      if(this.modelState!=='ready'){this.modelState='ready';this.onModelStatusChange({mode:'ready',label:'Pemindai siap',detail:'Siap mengenali satwa'});}
      const now = performance.now();
      this.predictionBuffer = this.predictionBuffer.filter(v => now - v.capturedAt <= this.consensusExpiryMs);
      if (!this.predictionBuffer.length) this.resetSmoothingBuffer();
      if (!d.bbox || !d.key) {
        if (++this.missedPredictions > 1) this.resetSmoothingBuffer();
        this.currentDetection = d.bbox ? {...d, key:null, unstable:true, lockProgress:0, visualAt:now} :
          (this.currentDetection?.bbox && !this.currentDetection.isHuman && now - (this.currentDetection.visualAt ?? -Infinity) <= this.visualHoldMs
            ? {...this.currentDetection,key:null,unstable:true,lockProgress:0,visualOnly:true} : null);
        this.handleDetectionResult(d.bbox ? {scanning:true,validCount:0} : {noObject:true});
        return;
      }
      const cx = d.bbox.x + d.bbox.width/2, cy = d.bbox.y + d.bbox.height/2;
      const size = Math.hypot(d.bbox.width,d.bbox.height);
      const previous = this.lastTargetCenter;
      const tolerance = previous ? Math.min(0.35, Math.max(0.15, 0.65*Math.max(size,previous.size))) : 0.15;
      if ((previous && Math.hypot(cx-previous.cx,cy-previous.cy)>tolerance) ||
          this.predictionBuffer.some(v => v.key !== d.key)) this.resetSmoothingBuffer();
      this.lastTargetCenter = {cx,cy,size};
      this.missedPredictions = 0;
      // Evidence is timed from capture, not response arrival.
      if (now - capturedAt > this.consensusExpiryMs) { this.resetSmoothingBuffer(); this.currentDetection=null; return; }
      this.predictionBuffer.push({...d,capturedAt});
      if (this.predictionBuffer.length > this.bufferSize) this.predictionBuffer.shift();
      const matches = this.predictionBuffer;
      const required = matches.some(v => v.confidence < 0.85) ? 3 : 2;
      const count = matches.length;
      if (count >= required) {
        if (!this.guardReady || this.videoElement.readyState<2 || this.detectHumanWithMediaPipe()) {this.resetSmoothingBuffer();return;}
        this.currentDetection = {...d,confidence:matches.reduce((a,v)=>a+v.confidence,0)/count,lockProgress:1};
        this.isLocked=true;this.activeAnimalKey=d.key;this.drawDetectionBox(this.currentDetection);this.handleDetectionResult(this.currentDetection);
      } else {
        this.currentDetection={...d,key:null,unstable:true,lockProgress:count/required,visualAt:now};
        this.handleDetectionResult({scanning:true,validCount:count,requiredCount:required});
      }
    }catch(e){if(generation===this.generation)this.reportError(e);}
  }


  /**
   * Detect human faces using MediaPipe Face Landmarker
   */
  detectHumanWithMediaPipe() {
    if(this.videoElement.currentTime === this.lastVideoTime) return this.lastHuman || null;
    this.lastHuman=null;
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

          return this.lastHuman = {
            key: 'person',
            name: 'Manusia',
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
      } catch {
        this.guardReady=false;
        return {isHuman:true,name:"Pemindai tidak tersedia",confidence:0};
      }
    }
    return null;
  }

  /**
   * Draw Botanical HUD Bounding Box & Lock Progress
   */
  drawDetectionBox(detection) {
    if (!this.ctx || !this.overlayCanvas) return;

    const w = this.overlayCanvas.clientWidth;
    const h = this.overlayCanvas.clientHeight;
    if(this.overlayCanvas.width!==w)this.overlayCanvas.width=w;
    if(this.overlayCanvas.height!==h)this.overlayCanvas.height=h;
    this.ctx.clearRect(0, 0, w, h);

    if (!detection || !detection.bbox || (detection.visualOnly && performance.now() - detection.visualAt > this.visualHoldMs)) { this.visualBox = null; return; }

    // Visual interpolation only; never used as evidence for recognition.
    const now = performance.now();
    const target = detection.bbox;
    const previous = this.visualBox;
    const human = Boolean(detection.isHuman);
    const unstable = Boolean(detection.unstable);
    const jump = previous && Math.hypot(target.x + target.width/2 - previous.x - previous.width/2, target.y + target.height/2 - previous.y - previous.height/2);
    if (!previous || human || !unstable || previous.human !== human || jump > 0.3) {
      this.visualBox = {...target, human, time: now};
    } else {
      const alpha = 1 - Math.exp(-Math.max(0, now - previous.time)/85);
      this.visualBox = {...previous, human, time: now};
      for (const k of ['x','y','width','height']) this.visualBox[k] += (target[k]-previous[k])*alpha;
    }
    const { x, y, width, height } = this.visualBox;
    const boxX = x * w;
    const boxY = y * h;
    const boxW = width * w;
    const boxH = height * h;

    const isHuman = Boolean(detection.isHuman);
    const isUnstable = Boolean(detection.unstable);
    const lockProgress = detection.lockProgress !== undefined ? detection.lockProgress : 1.0;

    const primaryColor = isHuman ? '#d97706' : (!isUnstable && lockProgress >= 1.0 ? '#416644' : '#F9F7EB');
    const glowColor = isHuman ? 'rgba(217, 119, 6, 0.7)' : 'rgba(65, 102, 68, 0.75)';
    const labelBg = isHuman ? '#78350f' : (!isUnstable && lockProgress >= 1.0 ? '#416644' : '#263d28');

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

    if (!isHuman && isUnstable && boxW > 2 && boxH > 2) {
      const phase = (now % 1800) / 1800;
      const scanY = boxY + boxH * (0.5 - 0.5 * Math.cos(phase * Math.PI * 2));
      const band = Math.min(36, boxH * 0.3);
      this.ctx.save();
      this.ctx.beginPath();
      this.ctx.rect(boxX, boxY, boxW, boxH);
      this.ctx.clip();
      this.ctx.shadowBlur = 0;
      const gradient = this.ctx.createLinearGradient(0, scanY-band, 0, scanY+band);
      gradient.addColorStop(0, 'rgba(168,229,173,0)');
      gradient.addColorStop(0.5, 'rgba(168,229,173,0.22)');
      gradient.addColorStop(1, 'rgba(168,229,173,0)');
      this.ctx.fillStyle = gradient;
      this.ctx.fillRect(boxX, scanY-band, boxW, band*2);
      this.ctx.strokeStyle = '#a8e5ad';
      this.ctx.lineWidth = 2;
      this.ctx.beginPath();
      this.ctx.moveTo(boxX, scanY);
      this.ctx.lineTo(boxX+boxW, scanY);
      this.ctx.stroke();
      this.ctx.restore();
    }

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

    let label;
    if (isHuman) {
      label = `👤 ${detection.name}`;
    } else if (isUnstable) {
      label = 'Mengenali satwa...';
    } else {
      label = `🐾 ${detection.name}`;
    }

    this.ctx.font = 'bold 12px "Plus Jakarta Sans", sans-serif';
    const textWidth = this.ctx.measureText(label).width;

    this.ctx.fillStyle = labelBg;
    this.ctx.fillRect(boxX, Math.max(0, boxY - 30), Math.min(w - boxX, textWidth + 26), 28);

    this.ctx.fillStyle = '#F9F7EB';
    this.ctx.beginPath();
    this.ctx.arc(boxX + 12, Math.max(14, boxY - 15), 4, 0, Math.PI * 2);
    this.ctx.fill();

    this.ctx.fillStyle = '#F9F7EB';
    this.ctx.fillText(label, boxX + 22, Math.max(18, boxY - 11));
  }

  updateAnimalProgress(value, label) {
    const bar = document.getElementById('animal-scan-progress');
    const text = document.getElementById('animal-scan-progress-label');
    const percent = document.getElementById('animal-scan-progress-percent');
    if (bar) { if (value === null) bar.removeAttribute('value'); else bar.value = value; }
    if (text) text.textContent = label;
    if (percent) percent.textContent = value === null ? '…' : `${value}%`;
  }

  handleDetectionResult(detection) {
    if (!detection) return;
    if (detection.uploadStatus) this.updateAnimalProgress(detection.uploadWorking ? null : 0, detection.uploadStatus);
    else if (detection.modelError) this.updateAnimalProgress(0, detection.modelError);
    else if (detection.isHuman) this.updateAnimalProgress(0, 'Arahkan kamera ke satwa');
    else if (detection.scanning) {
      const count = detection.validCount || 0;
      const required = detection.requiredCount || 3;
      this.updateAnimalProgress(Math.round(100 * count / required), count ? `Validasi satwa (${count}/${required})` : 'Mengenali satwa...');
    } else if (detection.key && this.isLocked) this.updateAnimalProgress(100, 'Satwa dikenali');
    else this.updateAnimalProgress(0, 'Mencari satwa...');
    this.onAnimalDetected(detection);
  }

  stopCamera() {
    this.updateAnimalProgress(0, 'Mencari satwa...');
    this.visualBox = null;
    this.resetSmoothingBuffer();
    this.currentDetection = null;
    this.generation++;
    this.lastVideoTime=-1; this.lastHuman=null;
    this.isScanning = false;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    this.videoTrack = null;
    this.hasHardwareZoom = false;
    if (this.videoElement) this.videoElement.srcObject = null;
    this.drawDetectionBox(null);
  }
}
