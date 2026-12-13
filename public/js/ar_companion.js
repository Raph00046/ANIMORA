/**
 * Web AR 3D Animal Companion
 * Integrates Three.js 3D Rendering with MediaPipe Face Landmarker
 *
 * Capabilities:
 * - Renders 3D Animal Companion BESIDE the user's face (never blocking the face)
 * - Larger, clearer default scale
 * - Touch 1-finger drag & mouse drag to reposition the animal anywhere
 * - Touch 2-finger pinch-to-zoom ("cubit") & mouse wheel to resize the animal
 */

import * as THREE from 'three';
import { createAnimalCompanion } from './models_3d.js';

export class ARCompanionManager {
  constructor(options = {}) {
    this.videoElement = options.videoElement;
    this.canvasElement = options.canvasElement;
    this.containerElement = options.containerElement;
    this.currentAnimalKey = options.animalKey || 'rusa_tutul';
    this.onScaleChange = options.onScaleChange || (() => {});

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.currentModelObj = null;

    this.stream = null;
    this.startGeneration = 0;
    this.animFrameId = null;
    this.clock = new THREE.Clock();

    // Side placement: 'right' (default) or 'left'
    this.companionSide = 'right';
    this.defaultScaleMultiplier = 1.45;
    this.companionScaleMultiplier = this.defaultScaleMultiplier;
    this.minScale = 0.5;
    this.maxScale = 3.5;

    // User touch/mouse drag offset in Three.js world units
    this.userDragOffset = { x: 0, y: 0 };

    // Gesture state
    this.gesture = {
      isDragging: false,
      isPinching: false,
      dragStartX: 0,
      dragStartY: 0,
      dragStartOffsetX: 0,
      dragStartOffsetY: 0,
      pinchStartDist: 0,
      pinchStartScale: this.defaultScaleMultiplier
    };
    this.gesturesBound = false;

    // Face Landmarker tracking state
    this.faceLandmarker = null;
    this.lastVideoTime = -1;
    this.isTracking = false;

    // Smoothed face coordinates (normalized 0 to 1)
    this.targetFace = { x: 0.5, y: 0.5, size: 0.35, yaw: 0, pitch: 0, roll: 0 };
    this.smoothFace = { x: 0.5, y: 0.5, size: 0.35, yaw: 0, pitch: 0, roll: 0 };
  }

  /**
   * Initialize Three.js scene, touch gestures, and MediaPipe Face Landmarker
   */
  async init() {
    if (!this.renderer) {
      this.initThreeScene();
    }
    if (!this.gesturesBound) {
      this.bindTouchAndMouseGestures();
    }
    if (!this.faceLandmarker) {
      await this.initFaceLandmarker();
    }
  }

  /**
   * Set up Three.js overlay scene
   */
  initThreeScene() {
    const width = this.canvasElement.clientWidth || 640;
    const height = this.canvasElement.clientHeight || 480;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    this.camera.position.set(0, 0, 5);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvasElement,
      alpha: true,
      antialias: false
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // Soft Studio Lighting
    const ambientLight = new THREE.AmbientLight(0xffffff, 1.35);
    this.scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0xfffaed, 2.1);
    keyLight.position.set(3, 4, 4);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x93c5fd, 0.85);
    fillLight.position.set(-3, 0, 2);
    this.scene.add(fillLight);

    window.addEventListener('resize', () => this.onResize());
  }

  /**
   * Compute world visible width & height at z = 0
   */
  getWorldViewportDimensions() {
    const vFOV = THREE.MathUtils.degToRad(this.camera ? this.camera.fov : 45);
    const aspect = this.camera ? this.camera.aspect : 1.33;
    const visibleHeight = 2 * Math.tan(vFOV / 2) * 5;
    const visibleWidth = visibleHeight * aspect;
    return { visibleWidth, visibleHeight };
  }

  /**
   * Bind 1-finger drag, 2-finger pinch-to-zoom, mouse drag, and wheel zoom
   */
  bindTouchAndMouseGestures() {
    const target = this.canvasElement;
    if (!target) return;
    this.gesturesBound = true;

    const getTouchDist = (t1, t2) => {
      return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    };

    const clampOffset = () => {
      const { visibleWidth, visibleHeight } = this.getWorldViewportDimensions();
      const maxX = visibleWidth * 0.65;
      const maxY = visibleHeight * 0.55;
      this.userDragOffset.x = Math.max(-maxX, Math.min(maxX, this.userDragOffset.x));
      this.userDragOffset.y = Math.max(-maxY, Math.min(maxY, this.userDragOffset.y));
    };

    // TOUCH START
    target.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        this.gesture.isPinching = false;
        this.gesture.isDragging = true;
        this.gesture.dragStartX = e.touches[0].clientX;
        this.gesture.dragStartY = e.touches[0].clientY;
        this.gesture.dragStartOffsetX = this.userDragOffset.x;
        this.gesture.dragStartOffsetY = this.userDragOffset.y;
      } else if (e.touches.length >= 2) {
        e.preventDefault();
        this.gesture.isDragging = false;
        this.gesture.isPinching = true;
        this.gesture.pinchStartDist = Math.max(10, getTouchDist(e.touches[0], e.touches[1]));
        this.gesture.pinchStartScale = this.companionScaleMultiplier;
      }
    }, { passive: false });

    // TOUCH MOVE
    target.addEventListener('touchmove', (e) => {
      if (e.touches.length >= 2 && this.gesture.isPinching) {
        e.preventDefault();
        const dist = getTouchDist(e.touches[0], e.touches[1]);
        const ratio = dist / this.gesture.pinchStartDist;
        this.setScale(this.gesture.pinchStartScale * ratio);
      } else if (e.touches.length === 1 && this.gesture.isDragging) {
        e.preventDefault();
        const rect = target.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const { visibleWidth, visibleHeight } = this.getWorldViewportDimensions();
        const dxPx = e.touches[0].clientX - this.gesture.dragStartX;
        const dyPx = e.touches[0].clientY - this.gesture.dragStartY;

        this.userDragOffset.x = this.gesture.dragStartOffsetX + (dxPx / rect.width) * visibleWidth;
        this.userDragOffset.y = this.gesture.dragStartOffsetY - (dyPx / rect.height) * visibleHeight;
        clampOffset();
      }
    }, { passive: false });

    // TOUCH END
    target.addEventListener('touchend', (e) => {
      if (e.touches.length === 1) {
        // Transition smoothly from 2-finger pinch back to 1-finger drag without jumping
        this.gesture.isPinching = false;
        this.gesture.isDragging = true;
        this.gesture.dragStartX = e.touches[0].clientX;
        this.gesture.dragStartY = e.touches[0].clientY;
        this.gesture.dragStartOffsetX = this.userDragOffset.x;
        this.gesture.dragStartOffsetY = this.userDragOffset.y;
      } else if (e.touches.length === 0) {
        this.gesture.isDragging = false;
        this.gesture.isPinching = false;
      }
    });

    // MOUSE DRAG (desktop support)
    target.addEventListener('mousedown', (e) => {
      this.gesture.isDragging = true;
      this.gesture.dragStartX = e.clientX;
      this.gesture.dragStartY = e.clientY;
      this.gesture.dragStartOffsetX = this.userDragOffset.x;
      this.gesture.dragStartOffsetY = this.userDragOffset.y;
      target.style.cursor = 'grabbing';
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.gesture.isDragging) return;
      const rect = target.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const { visibleWidth, visibleHeight } = this.getWorldViewportDimensions();
      const dxPx = e.clientX - this.gesture.dragStartX;
      const dyPx = e.clientY - this.gesture.dragStartY;

      this.userDragOffset.x = this.gesture.dragStartOffsetX + (dxPx / rect.width) * visibleWidth;
      this.userDragOffset.y = this.gesture.dragStartOffsetY - (dyPx / rect.height) * visibleHeight;
      clampOffset();
    });

    window.addEventListener('mouseup', () => {
      if (this.gesture.isDragging) {
        this.gesture.isDragging = false;
        target.style.cursor = 'grab';
      }
    });

    // MOUSE WHEEL ZOOM (desktop support)
    target.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.12 : -0.12;
      this.setScale(this.companionScaleMultiplier + delta);
    }, { passive: false });
  }

  /**
   * Load MediaPipe Face Landmarker via CDN / ES module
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
        numFaces: 1
      });

      console.log('✅ MediaPipe Face Landmarker initialized successfully');
    } catch (err) {
      console.warn('MediaPipe Face Landmarker CDN unavailable, using smart face tracking fallback:', err.message);
      this.faceLandmarker = null;
    }
  }

  /**
   * Start Front Camera and Companion Rendering Loop
   */
  async start(animalKey = null) {
    this.stop();
    const generation = this.startGeneration;
    this.lastVideoTime = -1;
    this.lastFaceAt = -Infinity;
    if (animalKey) {
      this.currentAnimalKey = animalKey;
    }

    this.resetTransform();
    this.loadAnimalModel(this.currentAnimalKey);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 24, max: 30 }
        },
        audio: false
      });

      if (generation !== this.startGeneration) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      this.stream = stream;
      this.videoElement.srcObject = stream;
      await this.videoElement.play();
      if (generation !== this.startGeneration) return;

      this.isTracking = true;
      this.onResize();
      this.renderLoop();
    } catch (err) {
      if (generation !== this.startGeneration) return;
      this.stream?.getTracks().forEach(track => track.stop());
      this.stream = null;
      this.videoElement.srcObject = null;
      console.error('Camera access error:', err);
      // Even if camera denied, keep 3D model visible in fallback mode
      this.isTracking = true;
      this.onResize();
      this.renderLoop();
    }
  }

  /**
   * Load or swap the 3D Animal Companion Model
   */
  loadAnimalModel(animalKey) {
    if (this.currentModelObj && this.currentModelObj.group) {
      this.scene.remove(this.currentModelObj.group);
    }

    this.currentAnimalKey = animalKey;
    this.currentModelObj = createAnimalCompanion(animalKey);
    this.scene.add(this.currentModelObj.group);
  }

  /**
   * Main Render and Face-Tracking Loop
   */
  renderLoop() {
    if (!this.isTracking) return;

    this.animFrameId = requestAnimationFrame(() => this.renderLoop());

    const delta = this.clock.getDelta();
    const elapsedTime = this.clock.elapsedTime;

    if (this.videoElement && this.videoElement.readyState >= 2) {
      const now = performance.now();
      if(now-(this.lastFaceAt ?? -Infinity)>=100){this.lastFaceAt=now;this.detectFace();}
    } else {
      this.updateFallbackFace();
    }

    const lerpFactor = 0.15;
    this.smoothFace.x += (this.targetFace.x - this.smoothFace.x) * lerpFactor;
    this.smoothFace.y += (this.targetFace.y - this.smoothFace.y) * lerpFactor;
    this.smoothFace.size += (this.targetFace.size - this.smoothFace.size) * lerpFactor;
    this.smoothFace.yaw += (this.targetFace.yaw - this.smoothFace.yaw) * lerpFactor;
    this.smoothFace.pitch += (this.targetFace.pitch - this.smoothFace.pitch) * lerpFactor;
    this.smoothFace.roll += (this.targetFace.roll - this.smoothFace.roll) * lerpFactor;

    if (this.currentModelObj && this.currentModelObj.group) {
      const model = this.currentModelObj.group;

      const screenX = (1.0 - this.smoothFace.x) * 2 - 1;
      const screenY = -(this.smoothFace.y * 2 - 1);

      const { visibleWidth, visibleHeight } = this.getWorldViewportDimensions();
      const faceWorldX = (screenX * visibleWidth) / 2;
      const faceWorldY = (screenY * visibleHeight) / 2;

      const sideSign = this.companionSide === 'right' ? 1.0 : -1.0;
      const faceRadius = (this.smoothFace.size * visibleWidth) * 0.62;
      const companionOffsetX = sideSign * (faceRadius + 0.52);
      const companionOffsetY = -0.15;

      // Apply user's touch/mouse drag offset on top of companion anchor
      model.position.x = faceWorldX + companionOffsetX + this.userDragOffset.x;
      model.position.y = faceWorldY + companionOffsetY + this.userDragOffset.y;
      model.position.z = 0.35;

      // Larger, clearer scale with pinch-to-zoom multiplier
      const baseScale = Math.max(0.65, this.smoothFace.size * 2.5) * this.companionScaleMultiplier;
      model.scale.set(baseScale, baseScale, baseScale);

      const gazeTowardsFace = sideSign * -0.35;
      model.rotation.y = gazeTowardsFace + this.smoothFace.yaw * 0.5;
      model.rotation.x = this.smoothFace.pitch * 0.3;
      model.rotation.z = this.smoothFace.roll * 0.4;

      if (typeof this.currentModelObj.animate === 'function') {
        this.currentModelObj.animate(elapsedTime, delta);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Detect face landmarks using MediaPipe or smart fallback
   */
  detectFace() {
    if (this.faceLandmarker && this.videoElement.currentTime !== this.lastVideoTime) {
      this.lastVideoTime = this.videoElement.currentTime;
      try {
        const results = this.faceLandmarker.detectForVideo(this.videoElement, performance.now());
        if (results && results.faceLandmarks && results.faceLandmarks.length > 0) {
          const landmarks = results.faceLandmarks[0];
          const nose = landmarks[1];
          const leftCheek = landmarks[234];
          const rightCheek = landmarks[454];
          const forehead = landmarks[10];
          const chin = landmarks[152];

          this.targetFace.x = (leftCheek.x + rightCheek.x) / 2;
          this.targetFace.y = (forehead.y + chin.y) / 2;

          const dx = rightCheek.x - leftCheek.x;
          const dy = rightCheek.y - leftCheek.y;
          this.targetFace.size = Math.sqrt(dx * dx + dy * dy);

          this.targetFace.yaw = (nose.x - this.targetFace.x) * 5.0;
          this.targetFace.pitch = (nose.y - this.targetFace.y) * 4.0;
          this.targetFace.roll = Math.atan2(dy, dx);
          return;
        }
      } catch (err) {
        // Fall through to fallback
      }
    }

    this.updateFallbackFace();
  }

  updateFallbackFace() {
    const t = performance.now() * 0.001;
    this.targetFace.x = 0.5 + Math.sin(t * 0.4) * 0.03;
    this.targetFace.y = 0.48 + Math.cos(t * 0.3) * 0.025;
    this.targetFace.size = 0.38;
    this.targetFace.yaw = Math.sin(t * 0.6) * 0.14;
    this.targetFace.pitch = Math.cos(t * 0.5) * 0.07;
    this.targetFace.roll = Math.sin(t * 0.4) * 0.04;
  }

  toggleSide() {
    this.companionSide = this.companionSide === 'right' ? 'left' : 'right';
    this.userDragOffset.x = 0;
    return this.companionSide;
  }

  setScale(scale) {
    this.companionScaleMultiplier = Math.max(this.minScale, Math.min(this.maxScale, scale));
    this.onScaleChange(this.companionScaleMultiplier);
    return this.companionScaleMultiplier;
  }

  resetTransform() {
    this.userDragOffset = { x: 0, y: 0 };
    this.setScale(this.defaultScaleMultiplier);
  }

  onResize() {
    if (!this.canvasElement || !this.renderer || !this.camera) return;

    const width = this.containerElement ? this.containerElement.clientWidth : window.innerWidth;
    const height = this.containerElement ? this.containerElement.clientHeight : window.innerHeight;
    if (width <= 0 || height <= 0) return;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
  }

  stop() {
    this.startGeneration++;
    this.isTracking = false;
    if (this.animFrameId) {
      cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.videoElement) this.videoElement.srcObject = null;
  }
}
