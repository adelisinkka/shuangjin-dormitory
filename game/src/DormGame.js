import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { DATES, INTERACTABLES } from './sceneData.js';

export class DormGame {
  constructor(canvas, sound, callbacks) {
    this.canvas = canvas;
    this.sound = sound;
    this.cb = callbacks;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.05, 80);
    this.targetFov = 48;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.loader = new GLTFLoader();
    this.glbCache = new Map();

    this.currentDateId = null;
    this.currentModelGroup = null;
    this.backdropGroup = new THREE.Group();
    this.scene.add(this.backdropGroup);
    this.corridorGroup = new THREE.Group();
    this.scene.add(this.corridorGroup);
    this.mirrorGroup = new THREE.Group();
    this.scene.add(this.mirrorGroup);

    // Subtle procedural room environment map so metals & brass have realistic sheen
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.25;
    pmrem.dispose();

    // Lighting rig (supplementing GLB punctual lights)
    this.hemiLight = new THREE.HemisphereLight(0xdbe8ff, 0x3b322c, 0.7);
    this.scene.add(this.hemiLight);

    this.deskWarmLight = new THREE.PointLight(0xffcb88, 1.8, 4.5, 1.6);
    this.deskWarmLight.position.set(0.82, 1.08, -2.02);
    this.scene.add(this.deskWarmLight);

    this.mainCeilingLight = new THREE.PointLight(0xffe6bf, 1.6, 8.5, 1.4);
    this.mainCeilingLight.position.set(1.44, 2.05, 0.26);
    this.scene.add(this.mainCeilingLight);

    this.bathLight = new THREE.PointLight(0xfff0d4, 1.2, 4.5, 1.5);
    this.bathLight.position.set(-2.25, 2.35, 1.65);
    this.scene.add(this.bathLight);

    this.bedLampLight = new THREE.PointLight(0xffd296, 0.0, 3.8, 1.6);
    this.bedLampLight.position.set(-1.62, 1.40, -2.32);
    this.scene.add(this.bedLampLight);

    this.floorLampLight = new THREE.PointLight(0xffd699, 0.0, 5.2, 1.5);
    this.floorLampLight.position.set(2.48, 1.42, -1.25);
    this.scene.add(this.floorLampLight);

    this.windowFillLight = new THREE.DirectionalLight(0xdbeaff, 0.8);
    this.windowFillLight.position.set(1.2, 3.2, -5.5);
    this.scene.add(this.windowFillLight);

    // Player state (defaults to Shuangjin 175cm true standing eye height = 1.63m)
    this.player = {
      pos: new THREE.Vector3(0.45, 1.63, 1.15),
      yaw: -0.35,
      pitch: -0.08,
      baseEyeY: 1.63,
      walkPhase: 0,
      stepAccum: 0,
      targetTeleport: null,
    };

    // Input state
    this.keys = {};
    this.isPointerLocked = false;
    this.isDragging = false;
    this.dragStart = { x: 0, y: 0 };
    this.dragMoved = false;
    this.started = false;

    // Interactive state for current loaded scene
    this.rig = {};
    this.state = {
      deskLampOn: true,
      mainLightOn: true,
      drawerOpen: true,
      receiptMoved: false,
      curtainStep: 0, // 0=open, 1=half, 2=closed
      windowsOpen: false,
      bathDoorOpen: false,
      showerDoorOpen: false,
      entranceDoorOpen: false,
      wardrobeOpen: false,
    };

    // Psychic ripple effects
    this.ripples = [];
    this.flickerTimer = 0;
    this.youyingBobTimer = 0;

    // Raycasting & occlusion
    this.raycaster = new THREE.Raycaster();
    this.occlusionRay = new THREE.Raycaster();
    this.hoveredInteractable = null;
    this.activeInteractables = [];
    this.showHotspots = true;
    this.realMirrorsEnabled = false;
    this.inspecting = false;
    this.occludedSet = new Set();
    this.occlusionTimer = 0;

    this.clock = new THREE.Clock();
    this._bindEvents();
    this._animate();
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener('keydown', (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || this.inspecting) return;
      this.keys[e.code] = true;
      if (this.started && e.code === 'KeyE') {
        if (this.hoveredInteractable) {
          this.triggerInteraction(this.hoveredInteractable);
        }
      }
      if (this.started && e.code === 'KeyH') {
        this.showHotspots = !this.showHotspots;
        this.cb.onHotspotToggle?.(this.showHotspots);
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    document.addEventListener('pointerlockchange', () => {
      this.isPointerLocked = document.pointerLockElement === this.canvas;
      this.cb.onPointerLockChange?.(this.isPointerLocked);
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.started) return;
      if (this.isPointerLocked) {
        if (e.button === 0 && this.hoveredInteractable) {
          this.triggerInteraction(this.hoveredInteractable);
        }
        return;
      }
      this.isDragging = true;
      this.dragMoved = false;
      this.dragStart = { x: e.clientX, y: e.clientY };
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.started) return;
      if (this.isPointerLocked) {
        this.player.yaw -= e.movementX * 0.0022;
        this.player.pitch = THREE.MathUtils.clamp(
          this.player.pitch - e.movementY * 0.0022,
          -1.25,
          1.2
        );
      } else if (this.isDragging) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
        this.player.yaw -= e.movementX * 0.0038;
        this.player.pitch = THREE.MathUtils.clamp(
          this.player.pitch - e.movementY * 0.0038,
          -1.25,
          1.2
        );
      }
    });

    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });

    this.canvas.addEventListener('click', (e) => {
      if (!this.started || this.isPointerLocked || this.dragMoved) return;
      // Raycast from mouse click in non-pointer-lock mode
      const rect = this.canvas.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1
      );
      const hit = this._findInteractableFromRay(ndc);
      if (hit) {
        this.triggerInteraction(hit);
      }
    });
  }

  requestPointerLock() {
    if (this.canvas.requestPointerLock) {
      this.canvas.requestPointerLock();
    }
  }

  exitPointerLock() {
    if (document.pointerLockElement && document.exitPointerLock) {
      document.exitPointerLock();
    }
  }

  async loadDate(dateId, spawnOverride = null) {
    const cfg = DATES[dateId];
    if (!cfg) return;

    this.cb.onLoadStart?.(cfg);

    let gltf;
    if (this.glbCache.has(dateId)) {
      gltf = this.glbCache.get(dateId);
      this.cb.onLoadProgress?.(100);
    } else {
      gltf = await new Promise((resolve, reject) => {
        this.loader.load(
          cfg.glbUrl,
          (g) => resolve(g),
          (xhr) => {
            if (xhr.total > 0) {
              this.cb.onLoadProgress?.(Math.min(99, Math.round((xhr.loaded / xhr.total) * 100)));
            }
          },
          (err) => reject(err)
        );
      });
      this.glbCache.set(dateId, gltf);
    }

    // Remove previous model
    if (this.currentModelGroup) {
      this.scene.remove(this.currentModelGroup);
    }

    this.currentDateId = dateId;
    this.currentModelGroup = gltf.scene;
    this.scene.add(this.currentModelGroup);

    // Calibrate GLB embedded lights & glass materials
    this._calibrateSceneMaterialsAndLights(this.currentModelGroup, cfg);

    // Build painterly window vista, 3D dormitory corridor, and real-time planar mirrors
    this._buildWindowBackdrop(cfg.isNight);
    this._buildCorridor(cfg.isNight);
    this._buildRealMirrors(this.currentModelGroup);

    // Reset state for date
    this.state = {
      deskLampOn: cfg.isNight,
      mainLightOn: !cfg.isNight,
      bedLampOn: cfg.isNight,
      floorLampOn: cfg.isNight,
      drawerOpen: dateId === '0930',
      receiptMoved: false,
      curtainStep: 0,
      windowsOpen: false,
      bathDoorOpen: false,
      showerDoorOpen: false,
      entranceDoorOpen: false,
      wardrobeOpen: false,
      chairTurned: false,
      nightstandOpen: false,
      dresserOpen: false,
    };

    // Bind interactive 3D nodes in the loaded GLB
    this._bindRigNodes(this.currentModelGroup, dateId);

    // Active interactables for this date
    this.activeInteractables = INTERACTABLES.filter(
      (item) => !item.onlyDates || item.onlyDates.includes(dateId)
    );

    // Apply spawn
    const sp = spawnOverride || cfg.defaultSpawn;
    this.teleportTo(sp, true);

    // Update sound ambience
    this.sound.setAmbience(cfg.isNight);

    this.cb.onLoadComplete?.(cfg, this.state);
  }

  _calibrateSceneMaterialsAndLights(root, cfg) {
    this.scene.background = new THREE.Color(cfg.skyColor);
    this.scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.isNight ? 0.025 : 0.012);

    this.hemiLight.intensity = cfg.isNight ? 0.48 : 1.15;
    this.hemiLight.color.setHex(cfg.isNight ? 0x6f8fc9 : 0xeef5ff);
    this.hemiLight.groundColor.setHex(cfg.isNight ? 0x2a1f18 : 0x6e5f50);

    this.windowFillLight.intensity = cfg.isNight ? 0.25 : 1.35;
    this.windowFillLight.color.setHex(cfg.isNight ? 0x5c7ec2 : 0xfff7ea);

    this.renderer.toneMappingExposure = cfg.isNight ? 1.08 : 1.02;
    this.scene.environmentIntensity = cfg.isNight ? 0.22 : 0.42;

    this.embeddedLights = [];
    root.traverse((obj) => {
      if (obj.isLight) {
        // Blender KHR_lights_punctual exports high candela values; normalize nicely for Three.js
        if (!obj.userData.baseIntensity) {
          obj.userData.baseIntensity = obj.intensity;
        }
        const scaled = Math.min(obj.userData.baseIntensity * 0.0032, 3.5);
        obj.intensity = scaled;
        obj.decay = 1.6;
        obj.distance = 9.0;
        this.embeddedLights.push(obj);
      }
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m) => {
          if (m.name && (m.name.includes('玻璃') || m.name.toLowerCase().includes('glass'))) {
            m.transparent = true;
            if (m.opacity > 0.6) m.opacity = 0.24;
            m.roughness = 0.08;
          }
        });
      }
    });
  }

  _buildWindowBackdrop(isNight) {
    while (this.backdropGroup.children.length > 0) {
      const child = this.backdropGroup.children[0];
      this.backdropGroup.remove(child);
    }

    // High-resolution 2048x1024 painterly curved cyclorama behind north window
    const W = 2048;
    const H = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // 1. Atmospheric sky gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    if (isNight) {
      skyGrad.addColorStop(0.0, '#070d1c');
      skyGrad.addColorStop(0.32, '#0e1b35');
      skyGrad.addColorStop(0.62, '#1a2e50');
      skyGrad.addColorStop(0.84, '#243a5e');
      skyGrad.addColorStop(1.0, '#131d30');
    } else {
      skyGrad.addColorStop(0.0, '#72aee4');
      skyGrad.addColorStop(0.35, '#a8d0f2');
      skyGrad.addColorStop(0.68, '#d9eaf8');
      skyGrad.addColorStop(0.88, '#eef4f8');
      skyGrad.addColorStop(1.0, '#cfdce6');
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, H);

    // Deterministic pseudo-random for consistent tasteful composition
    let seed = isNight ? 1030 : 903;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    if (isNight) {
      // Soft nebula mist band
      const neb = ctx.createRadialGradient(W * 0.52, H * 0.28, 30, W * 0.52, H * 0.28, 520);
      neb.addColorStop(0, 'rgba(130, 175, 240, 0.14)');
      neb.addColorStop(0.5, 'rgba(95, 130, 200, 0.06)');
      neb.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, W, H);

      // Subtle crescent moon glow
      const mx = W * 0.36;
      const my = H * 0.22;
      const moonHalo = ctx.createRadialGradient(mx, my, 8, mx, my, 120);
      moonHalo.addColorStop(0, 'rgba(240, 245, 255, 0.28)');
      moonHalo.addColorStop(0.4, 'rgba(180, 210, 255, 0.08)');
      moonHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(mx, my, 120, 0, Math.PI * 2);
      ctx.fill();

      // Delicate stars
      for (let i = 0; i < 340; i++) {
        const sx = rand() * W;
        const sy = rand() * H * 0.58;
        const r = rand() < 0.12 ? 1.8 + rand() * 1.1 : 0.6 + rand() * 1.0;
        const alpha = 0.28 + rand() * 0.72;
        ctx.fillStyle = `rgba(235, 243, 255, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Soft morning clouds
      for (let i = 0; i < 24; i++) {
        const cx = rand() * W;
        const cy = H * (0.12 + rand() * 0.36);
        const rx = 90 + rand() * 180;
        const ry = 22 + rand() * 38;
        const cg = ctx.createRadialGradient(cx, cy, 10, cx, cy, rx);
        cg.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
        cg.addColorStop(0.6, 'rgba(245, 250, 255, 0.22)');
        cg.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = cg;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(1, ry / rx);
        ctx.beginPath();
        ctx.arc(0, 0, rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 2. Distant misty mountain ridge
    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 64) {
      const y = H * 0.64 - Math.sin(x * 0.0032) * 48 - Math.cos(x * 0.0075) * 24;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fillStyle = isNight ? 'rgba(18, 30, 52, 0.78)' : 'rgba(148, 178, 206, 0.45)';
    ctx.fill();

    // 3. Layered Nebula Academy campus skyline (atmospheric, graceful proportions)
    const drawSkylineLayer = (baseY, count, minH, maxH, fill, drawLitWindows, winScale) => {
      const step = W / count;
      for (let i = 0; i < count; i++) {
        const bw = step * (0.58 + rand() * 0.55);
        const bx = i * step + (rand() - 0.5) * 30;
        const bh = minH + rand() * (maxH - minH);
        const by = baseY - bh;

        ctx.fillStyle = fill;
        ctx.fillRect(bx, by, bw, H - by);

        // Occasional pitched academy roof or clocktower spire
        if (rand() < 0.32) {
          ctx.beginPath();
          ctx.moveTo(bx - 4, by);
          ctx.lineTo(bx + bw * 0.5, by - (18 + rand() * 34));
          ctx.lineTo(bx + bw + 4, by);
          ctx.closePath();
          ctx.fill();
        }

        // Soft glowing distant dorm windows
        if (drawLitWindows) {
          const cols = Math.max(2, Math.floor(bw / (26 * winScale)));
          const rows = Math.max(2, Math.floor(bh / (34 * winScale)));
          for (let r = 1; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              if (rand() > (isNight ? 0.24 : 0.35)) continue;
              const wx = bx + 12 + c * ((bw - 24) / Math.max(1, cols - 0.3));
              const wy = by + 14 + r * ((bh - 28) / rows);
              const ww = 7 * winScale;
              const wh = 11 * winScale;
              if (isNight) {
                // Soft warm glow halo
                const halo = ctx.createRadialGradient(wx + ww / 2, wy + wh / 2, 2, wx + ww / 2, wy + wh / 2, 22 * winScale);
                halo.addColorStop(0, 'rgba(255, 224, 158, 0.45)');
                halo.addColorStop(1, 'rgba(255, 200, 120, 0)');
                ctx.fillStyle = halo;
                ctx.fillRect(wx - 18, wy - 18, ww + 36, wh + 36);
                ctx.fillStyle = rand() < 0.7 ? 'rgba(255, 232, 178, 0.88)' : 'rgba(215, 234, 255, 0.65)';
              } else {
                ctx.fillStyle = 'rgba(210, 230, 248, 0.5)';
              }
              ctx.fillRect(wx, wy, ww, wh);
            }
          }
        }
      }
    };

    // Far campus silhouettes
    drawSkylineLayer(H * 0.74, 18, 70, 180, isNight ? '#111c33' : '#9cb5cc', isNight, 0.75);
    // Mid-ground academy buildings
    drawSkylineLayer(H * 0.82, 12, 95, 210, isNight ? '#0c1526' : '#6c849c', true, 1.0);

    // Soft atmospheric ground mist
    const mistGrad = ctx.createLinearGradient(0, H * 0.62, 0, H * 0.92);
    mistGrad.addColorStop(0, 'rgba(0,0,0,0)');
    mistGrad.addColorStop(1, isNight ? 'rgba(18, 30, 52, 0.55)' : 'rgba(225, 238, 248, 0.55)');
    ctx.fillStyle = mistGrad;
    ctx.fillRect(0, H * 0.62, W, H * 0.32);

    // 4. Delicate painted tree foliage framing edges (soft layered leaf clusters)
    const drawFoliageCluster = (cx, cy, radius, color) => {
      ctx.fillStyle = color;
      for (let i = 0; i < 42; i++) {
        const ang = rand() * Math.PI * 2;
        const dist = rand() * radius;
        const lx = cx + Math.cos(ang) * dist;
        const ly = cy + Math.sin(ang) * dist * 0.75;
        const lr = 8 + rand() * 18;
        ctx.beginPath();
        ctx.ellipse(lx, ly, lr, lr * 0.58, rand() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    };
    const leafDark = isNight ? 'rgba(10, 22, 24, 0.92)' : 'rgba(62, 96, 72, 0.85)';
    const leafMid = isNight ? 'rgba(18, 36, 38, 0.72)' : 'rgba(92, 134, 96, 0.75)';
    drawFoliageCluster(W * 0.24, H * 0.34, 150, leafDark);
    drawFoliageCluster(W * 0.28, H * 0.42, 110, leafMid);
    drawFoliageCluster(W * 0.76, H * 0.36, 155, leafDark);
    drawFoliageCluster(W * 0.72, H * 0.68, 130, leafMid);
    drawFoliageCluster(W * 0.26, H * 0.76, 140, leafDark);

    const panoTex = new THREE.CanvasTexture(canvas);
    panoTex.colorSpace = THREE.SRGBColorSpace;
    panoTex.anisotropy = 4;

    // Curved panorama arc behind the north window
    const panoGeo = new THREE.CylinderGeometry(
      12.5, 12.5, 9.5, 48, 1, true,
      Math.PI * 0.62, Math.PI * 0.76
    );
    const panoMat = new THREE.MeshBasicMaterial({
      map: panoTex,
      side: THREE.BackSide,
      fog: false,
    });
    const panoMesh = new THREE.Mesh(panoGeo, panoMat);
    panoMesh.position.set(1.18, 1.9, 1.8);
    this.backdropGroup.add(panoMesh);
  }

  _buildCorridor(isNight) {
    while (this.corridorGroup.children.length > 0) {
      this.corridorGroup.remove(this.corridorGroup.children[0]);
    }

    const g = this.corridorGroup;

    // Materials matching the dorm's warm cream + walnut + smoky-blue + champagne gold palette
    const wallMat = new THREE.MeshStandardMaterial({
      color: isNight ? 0xc8c3b8 : 0xe4e0d8,
      roughness: 0.88,
      metalness: 0.02,
    });
    const accentWallMat = new THREE.MeshStandardMaterial({
      color: 0x4b5f78,
      roughness: 0.82,
    });
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xbfb3a2,
      roughness: 0.72,
    });
    const rugMat = new THREE.MeshStandardMaterial({
      color: 0x3b495c,
      roughness: 0.92,
    });
    const rugBorderMat = new THREE.MeshStandardMaterial({
      color: 0xc9a96e,
      roughness: 0.75,
    });
    const walnutMat = new THREE.MeshStandardMaterial({
      color: 0x3c2c22,
      roughness: 0.58,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd4b475,
      roughness: 0.32,
      metalness: 0.72,
    });
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: 0xeceae4,
      roughness: 0.95,
    });
    const downlightMat = new THREE.MeshBasicMaterial({
      color: isNight ? 0xffe4b5 : 0xfff5e0,
    });

    // Corridor extents: X in [-5.2, 4.2], Z in [2.68, 4.65], Y in [0, 2.70]
    const cw = 9.4;
    const cd = 1.97;
    const ch = 2.7;
    const cx = -0.5;
    const cz = 2.68 + cd / 2; // 3.665

    // Floor & Ceiling
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(cw, cd), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0.0, cz);
    g.add(floor);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(cw, cd), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(cx, ch, cz);
    g.add(ceiling);

    // Corridor runner carpet
    const runner = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.8, 0.008, 0.92), rugMat);
    runner.position.set(cx, 0.004, cz);
    g.add(runner);
    const runnerTrim1 = new THREE.Mesh(new THREE.BoxGeometry(cw - 0.8, 0.009, 0.03), rugBorderMat);
    runnerTrim1.position.set(cx, 0.0045, cz - 0.43);
    g.add(runnerTrim1);
    const runnerTrim2 = runnerTrim1.clone();
    runnerTrim2.position.z = cz + 0.43;
    g.add(runnerTrim2);

    // Opposite corridor wall (Z = 4.65)
    const oppWall = new THREE.Mesh(new THREE.BoxGeometry(cw, ch, 0.08), wallMat);
    oppWall.position.set(cx, ch / 2, 4.67);
    g.add(oppWall);

    // Baseboard & gold wainscot rail on opposite wall
    const oppBase = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.1, 0.025), walnutMat);
    oppBase.position.set(cx, 0.05, 4.62);
    g.add(oppBase);
    const oppRail = new THREE.Mesh(new THREE.BoxGeometry(cw, 0.02, 0.02), goldMat);
    oppRail.position.set(cx, 1.05, 4.62);
    g.add(oppRail);

    // Decorative walnut slats flanking opposite door
    for (const sideX of [-1.45, 0.45]) {
      for (let i = 0; i < 7; i++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.032, ch - 0.12, 0.035), walnutMat);
        slat.position.set(sideX + i * 0.065, ch / 2 + 0.04, 4.61);
        g.add(slat);
      }
    }

    // Opposite Dorm Room Door (STVN3 · 304) centered at X = -0.50, Z = 4.61
    const oppDoorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.12, 0.05), walnutMat);
    oppDoorFrame.position.set(-0.5, 1.06, 4.61);
    g.add(oppDoorFrame);

    const oppDoorLeaf = new THREE.Mesh(
      new THREE.BoxGeometry(0.82, 2.04, 0.04),
      new THREE.MeshStandardMaterial({ color: 0x4b382c, roughness: 0.55 })
    );
    oppDoorLeaf.position.set(-0.5, 1.02, 4.59);
    g.add(oppDoorLeaf);

    // Champagne gold inlay rectangle on opposite door
    const inlayTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.014, 0.01), goldMat);
    inlayTop.position.set(-0.5, 1.82, 4.568);
    g.add(inlayTop);
    const inlayBot = inlayTop.clone();
    inlayBot.position.y = 0.34;
    g.add(inlayBot);
    const inlayL = new THREE.Mesh(new THREE.BoxGeometry(0.014, 1.48, 0.01), goldMat);
    inlayL.position.set(-0.79, 1.08, 4.568);
    g.add(inlayL);
    const inlayR = inlayL.clone();
    inlayR.position.x = -0.21;
    g.add(inlayR);

    // Handle on opposite door
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.022, 0.05), goldMat);
    handle.position.set(-0.82, 1.02, 4.55);
    g.add(handle);

    // Room number plaque (CanvasTexture: "304")
    const pCanvas = document.createElement('canvas');
    pCanvas.width = 256;
    pCanvas.height = 96;
    const pCtx = pCanvas.getContext('2d');
    pCtx.fillStyle = '#1b2436';
    pCtx.fillRect(0, 0, 256, 96);
    pCtx.strokeStyle = '#d4b475';
    pCtx.lineWidth = 5;
    pCtx.strokeRect(5, 5, 246, 86);
    pCtx.fillStyle = '#e8cf97';
    pCtx.font = 'bold 40px sans-serif';
    pCtx.textAlign = 'center';
    pCtx.textBaseline = 'middle';
    pCtx.fillText('304', 128, 50);
    const plaqueTex = new THREE.CanvasTexture(pCanvas);
    plaqueTex.colorSpace = THREE.SRGBColorSpace;
    const plaque = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.09, 0.014),
      new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.4 })
    );
    plaque.position.set(-0.5, 1.56, 4.565);
    g.add(plaque);

    // Exterior corridor face of our south dorm wall (flanking the doorway cleanly)
    const southLeft = new THREE.Mesh(new THREE.BoxGeometry(4.25, ch, 0.06), wallMat);
    southLeft.position.set(-3.08, ch / 2, 2.71);
    g.add(southLeft);
    const southRight = new THREE.Mesh(new THREE.BoxGeometry(4.25, ch, 0.06), wallMat);
    southRight.position.set(2.08, ch / 2, 2.71);
    g.add(southRight);
    const southTop = new THREE.Mesh(new THREE.BoxGeometry(1.0, ch - 2.12, 0.06), wallMat);
    southTop.position.set(-0.5, 2.12 + (ch - 2.12) / 2, 2.71);
    g.add(southTop);

    // Corridor end walls with subtle smoky-blue accent & warm end-wall sconce
    const endWallL = new THREE.Mesh(new THREE.BoxGeometry(0.08, ch, cd), accentWallMat);
    endWallL.position.set(-5.18, ch / 2, cz);
    g.add(endWallL);
    const endWallR = new THREE.Mesh(new THREE.BoxGeometry(0.08, ch, cd), accentWallMat);
    endWallR.position.set(4.18, ch / 2, cz);
    g.add(endWallR);

    // Recessed ceiling downlights
    for (const lx of [-2.8, -0.5, 1.8]) {
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.02, 24), goldMat);
      bezel.position.set(lx, ch - 0.01, cz);
      g.add(bezel);
      const bulb = new THREE.Mesh(new THREE.CircleGeometry(0.068, 24), downlightMat);
      bulb.rotation.x = Math.PI / 2;
      bulb.position.set(lx, ch - 0.022, cz);
      g.add(bulb);
    }

    // Warm corridor point lights
    const corrLight1 = new THREE.PointLight(0xffdfb0, isNight ? 1.8 : 2.2, 6.5, 1.5);
    corrLight1.position.set(-0.5, 2.42, cz);
    g.add(corrLight1);

    const corrLight2 = new THREE.PointLight(0xffdfb0, isNight ? 1.1 : 1.5, 5.5, 1.5);
    corrLight2.position.set(-3.0, 2.42, cz);
    g.add(corrLight2);

    const corrLight3 = new THREE.PointLight(0xffdfb0, isNight ? 1.1 : 1.5, 5.5, 1.5);
    corrLight3.position.set(2.0, 2.42, cz);
    g.add(corrLight3);
  }

  setRealMirrors(enabled) {
    this.realMirrorsEnabled = Boolean(enabled);
    if (this.currentModelGroup) {
      this._buildRealMirrors(this.currentModelGroup);
    }
  }

  _buildRealMirrors(root) {
    // Dispose previous reflectors cleanly
    while (this.mirrorGroup.children.length > 0) {
      const m = this.mirrorGroup.children[0];
      if (m.dispose) m.dispose();
      this.mirrorGroup.remove(m);
    }

    root.updateMatrixWorld(true);

    const createOvalGeo = (w, h) => {
      const shape = new THREE.Shape();
      shape.absellipse(0, 0, w * 0.495, h * 0.495, 0, Math.PI * 2, false, 0);
      return new THREE.ShapeGeometry(shape, 48);
    };

    const createArchGeo = (w, h) => {
      const hw = w * 0.495;
      const hh = h * 0.495;
      const r = hw;
      const straightTop = Math.max(-hh + 0.02, hh - r);
      const shape = new THREE.Shape();
      shape.moveTo(-hw, -hh);
      shape.lineTo(hw, -hh);
      shape.lineTo(hw, straightTop);
      shape.absarc(0, straightTop, r, 0, Math.PI, false);
      shape.lineTo(-hw, -hh);
      return new THREE.ShapeGeometry(shape, 40);
    };

    root.traverse((obj) => {
      if (!obj.isMesh || !obj.name) return;
      const isOval = obj.name.includes('圆镜');
      const isArch = obj.name.includes('拱形银镜');
      if (!isOval && !isArch) return;

      if (!this.realMirrorsEnabled) {
        // Lightweight bright silver-glass fallback (uses RoomEnvironment, zero extra render passes!)
        obj.visible = true;
        if (!obj.userData.lightMirrorMat) {
          obj.userData.lightMirrorMat = new THREE.MeshStandardMaterial({
            color: 0xd6dfe8,
            metalness: 0.85,
            roughness: 0.09,
            envMapIntensity: 1.5,
          });
        }
        obj.material = obj.userData.lightMirrorMat;
        return;
      }

      const box = new THREE.Box3().setFromObject(obj);
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(center);

      obj.visible = false;

      const geo = isOval ? createOvalGeo(size.x, size.y) : createArchGeo(size.x, size.y);
      const reflector = new Reflector(geo, {
        clipBias: 0.003,
        textureWidth: 256,
        textureHeight: 256,
        color: 0xd0d8e0,
      });

      if (isOval) {
        reflector.position.set(center.x, center.y, box.min.z - 0.003);
        reflector.rotation.y = Math.PI;
      } else {
        reflector.position.set(center.x, center.y, box.max.z + 0.003);
        reflector.rotation.y = 0;
      }

      this.mirrorGroup.add(reflector);
    });
  }

  _bindRigNodes(root, dateId) {
    this.rig = {};
    const sanitize = (s) => THREE.PropertyBinding.sanitizeNodeName(s);
    const find = (substr) => {
      const target = sanitize(substr);
      let found = null;
      root.traverse((o) => {
        if (!found && o.name && (o.name.includes(target) || o.name.includes(substr))) {
          found = o;
        }
      });
      return found;
    };

    const capture = (key, substr) => {
      const node = find(substr);
      if (node) {
        if (!node.userData.origPos) node.userData.origPos = node.position.clone();
        if (!node.userData.origRot) node.userData.origRot = node.rotation.clone();
        if (!node.userData.origScale) node.userData.origScale = node.scale.clone();
        // Reset to original
        node.position.copy(node.userData.origPos);
        node.rotation.copy(node.userData.origRot);
        node.scale.copy(node.userData.origScale);
        this.rig[key] = node;
      }
    };

    capture('drawer', '抽屉 · 滑轨');
    capture('receipt', '回执与上层薄纸');
    capture('bathDoor', '卫生间门 / 合页');
    capture('entranceDoor', '入户门 / 合页');
    capture('showerDoor', '淋浴门 · 仅外开');
    capture('wardrobeL', '衣柜合页 -1');
    capture('wardrobeR', '衣柜合页 1');
    capture('windowL', '外开窗 0');
    capture('windowR', '外开窗 2');
    capture('curtainL', '左帘');
    capture('curtainR', '右帘');
    capture('youying', '幽影  /  Munchkin');
    capture('deskLamp', '台灯 · 方位');
    capture('chandelier', '六曜 · 黄铜与蛋白玻璃');
    capture('bedLamp', '床头灯');
    capture('floorLamp', '落地阅读灯');
    capture('studyChair', '▶ 学习椅');
    capture('nightstandDrawer', '小抽屉');
    capture('dresserDrawerL', '▶ 收纳抽屉.005');
    capture('dresserDrawerR', '▶ 收纳抽屉.006');
    capture('flushBtn', '冲水按键');

    // Collect emissive materials on desk lamp & chandelier so toggling actually turns bulbs on/off
    this.lampEmissives = { desk: [], main: [] };
    const collectEmissive = (node, list) => {
      if (!node) return;
      node.traverse((c) => {
        if (c.isMesh && c.material) {
          const mats = Array.isArray(c.material) ? c.material : [c.material];
          mats.forEach((m) => {
            if (m.emissive && (m.emissive.r + m.emissive.g + m.emissive.b > 0.05 || m.emissiveIntensity > 0.1)) {
              if (m.userData.origEmissiveIntensity === undefined) {
                m.userData.origEmissiveIntensity = m.emissiveIntensity ?? 1.0;
              }
              list.push(m);
            }
          });
        }
      });
    };
    collectEmissive(this.rig.deskLamp, this.lampEmissives.desk);
    collectEmissive(this.rig.chandelier, this.lampEmissives.main);

    // Remember drawer closed/open Z coordinates
    // In A/B GLB drawer starts closed (~ -1.811); in C GLB drawer starts open (~ -1.363)
    if (this.rig.drawer) {
      const baseZ = this.rig.drawer.userData.origPos.z;
      this.rig.drawerClosedZ = dateId === '0930' ? baseZ - 0.448 : baseZ;
      this.rig.drawerOpenZ = dateId === '0930' ? baseZ : baseZ + 0.448;
    }

    // Tag meshes with their interactable ID for direct clicking
    const sanitizedMatchers = INTERACTABLES.map((item) => ({
      id: item.id,
      patterns: item.nodeMatch.map((m) => sanitize(m)),
    }));
    root.traverse((obj) => {
      if (!obj.name) return;
      for (const entry of sanitizedMatchers) {
        if (entry.patterns.some((p) => obj.name.includes(p))) {
          obj.traverse((child) => {
            if (child.isMesh) {
              child.userData.interactableId = entry.id;
            }
          });
        }
      }
    });
  }

  setCameraHeight(y) {
    const clamped = THREE.MathUtils.clamp(Number(y) || 1.63, 0.18, 2.25);
    this.player.baseEyeY = clamped;
    this.player.pos.y = clamped;
    if (this.player.targetTeleport) {
      this.player.targetTeleport.pos.y = clamped;
    }
  }

  setCameraFov(fov) {
    this.targetFov = THREE.MathUtils.clamp(Number(fov) || 48, 36, 68);
  }

  teleportTo(vp, instant = false) {
    const y = vp.y ?? this.player.baseEyeY;
    this.player.baseEyeY = y;
    this.cb.onHeightChange?.(y);
    if (instant) {
      this.player.pos.set(vp.x, y, vp.z);
      this.player.yaw = vp.yaw;
      this.player.pitch = vp.pitch;
      this.player.targetTeleport = null;
    } else {
      this.player.targetTeleport = {
        pos: new THREE.Vector3(vp.x, y, vp.z),
        yaw: vp.yaw,
        pitch: vp.pitch,
      };
    }
  }

  triggerInteraction(item) {
    if (!item) return;
    this.sound.init();

    let toast = '';
    switch (item.type) {
      case 'youying':
        this._spawnPsychicRipple();
        this.flickerTimer = 0.85;
        this.youyingBobTimer = 1.6;
        this.sound.playRipple();
        toast = '幽影抬起前爪，暗色意念波纹在桌面扩散，台灯随之短暂闪烁……';
        if (item.clueId) this.cb.onClueDiscovered?.(item.clueId, true);
        break;

      case 'drawer':
        this.state.drawerOpen = !this.state.drawerOpen;
        this.sound.playDrawer();
        toast = this.state.drawerOpen ? '拉开了书桌抽屉。' : '推回了书桌抽屉。';
        break;

      case 'receipt':
        if (!this.state.drawerOpen) {
          this.state.drawerOpen = true;
          this.sound.playDrawer();
        }
        this.state.receiptMoved = !this.state.receiptMoved;
        this.sound.playClick(true);
        toast = this.state.receiptMoved
          ? '移开百层塔登记回执，封存文件袋上的旧名「霜镜」显露出来。'
          : '将回执放回旧文件袋上方。';
        if (item.clueId) this.cb.onClueDiscovered?.(item.clueId, true);
        break;

      case 'lamp':
        if (item.lightKey === 'desk') {
          this.state.deskLampOn = !this.state.deskLampOn;
          this.sound.playClick(this.state.deskLampOn);
          toast = this.state.deskLampOn ? '打开了北窗台灯。' : '关闭了北窗台灯。';
        } else if (item.lightKey === 'bed') {
          this.state.bedLampOn = !this.state.bedLampOn;
          this.sound.playClick(this.state.bedLampOn);
          toast = this.state.bedLampOn ? '点亮了床头阅读壁灯。' : '熄灭了床头阅读壁灯。';
        } else if (item.lightKey === 'floor') {
          this.state.floorLampOn = !this.state.floorLampOn;
          this.sound.playClick(this.state.floorLampOn);
          toast = this.state.floorLampOn ? '点亮了沙发旁的落地阅读灯。' : '熄灭了落地阅读灯。';
        } else {
          this.state.mainLightOn = !this.state.mainLightOn;
          this.sound.playClick(this.state.mainLightOn);
          toast = this.state.mainLightOn ? '点亮了六曜星轨吊灯。' : '熄灭了六曜星轨吊灯。';
        }
        break;

      case 'chair':
        this.state.chairTurned = !this.state.chairTurned;
        this.sound.playDrawer();
        toast = this.state.chairTurned ? '拉出并转开了书桌学习椅。' : '将学习椅推回了书桌前。';
        break;

      case 'nightstandDrawer':
        this.state.nightstandOpen = !this.state.nightstandOpen;
        this.sound.playDrawer();
        toast = this.state.nightstandOpen ? '拉开了床头柜小抽屉。' : '推回了床头柜小抽屉。';
        break;

      case 'dresserDrawer':
        this.state.dresserOpen = !this.state.dresserOpen;
        this.sound.playDrawer();
        toast = this.state.dresserOpen ? '拉开了更衣区五斗柜抽屉。' : '推回了五斗柜收纳抽屉。';
        break;

      case 'flush':
        this.sound.playFlush();
        toast = '按下了冲水按键，水流声缓缓响起。';
        break;

      case 'curtains':
        this.state.curtainStep = (this.state.curtainStep + 1) % 3;
        this.sound.playDrawer();
        toast = ['窗帘已完全敞开。', '窗帘已拉至半闭。', '窗帘已完全闭合。'][this.state.curtainStep];
        break;

      case 'windows':
        this.state.windowsOpen = !this.state.windowsOpen;
        this.sound.playDoor(this.state.windowsOpen);
        toast = this.state.windowsOpen ? '推开了北窗，夜风拂入。' : '合上了北窗窗扇。';
        break;

      case 'door':
        if (item.doorKey === 'bath') {
          this.state.bathDoorOpen = !this.state.bathDoorOpen;
          this.sound.playDoor(this.state.bathDoorOpen);
          toast = this.state.bathDoorOpen ? '打开了卫生间木门，现在可以走进去查看卫浴间。' : '关上了卫生间木门。';
        } else if (item.doorKey === 'shower') {
          this.state.showerDoorOpen = !this.state.showerDoorOpen;
          this.sound.playDoor(this.state.showerDoorOpen);
          toast = this.state.showerDoorOpen ? '向干区外拉 88° 打开了淋浴玻璃门。' : '合上了淋浴玻璃门。';
          if (item.clueId) this.cb.onClueDiscovered?.(item.clueId, false);
        } else if (item.doorKey === 'entrance') {
          this.state.entranceDoorOpen = !this.state.entranceDoorOpen;
          this.sound.playDoor(this.state.entranceDoorOpen);
          toast = this.state.entranceDoorOpen ? '拉开了宿舍入户门。' : '关上了宿舍入户门。';
        }
        break;

      case 'wardrobe':
        this.state.wardrobeOpen = !this.state.wardrobeOpen;
        this.sound.playDoor(this.state.wardrobeOpen);
        toast = this.state.wardrobeOpen ? '打开了双开衣柜门。' : '关上了双开衣柜门。';
        if (item.clueId) this.cb.onClueDiscovered?.(item.clueId, false);
        break;

      case 'inspect':
        this.sound.playDiscovery();
        if (item.clueId) this.cb.onClueDiscovered?.(item.clueId, true);
        break;
    }

    if (toast) this.cb.onToast?.(toast);
    this.cb.onStateChange?.(this.state);
  }

  toggleQuickControl(action) {
    const map = {
      deskLamp: { type: 'lamp', lightKey: 'desk' },
      mainLight: { type: 'lamp', lightKey: 'main' },
      curtains: { type: 'curtains' },
      drawer: { type: 'drawer' },
      bathDoor: { type: 'door', doorKey: 'bath' },
      showerDoor: { type: 'door', doorKey: 'shower' },
    };
    if (map[action]) this.triggerInteraction(map[action]);
  }

  _spawnPsychicRipple() {
    for (let i = 0; i < 3; i++) {
      const geo = new THREE.RingGeometry(0.03, 0.055, 48);
      geo.rotateX(-Math.PI / 2);
      const mat = new THREE.MeshBasicMaterial({
        color: i === 1 ? 0xd9b778 : 0x5c4a8a,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(geo, mat);
      ring.position.set(1.66, 0.758 + i * 0.004, -1.96);
      this.scene.add(ring);
      this.ripples.push({ mesh: ring, age: -i * 0.16, maxAge: 1.6 });
    }
  }

  setInspecting(flag) {
    this.inspecting = flag;
    if (flag) {
      this.keys = {};
      this.isDragging = false;
      this.exitPointerLock();
    }
  }

  getNodeByName(substr) {
    if (!this.currentModelGroup || !substr) return null;
    const sanitized = THREE.PropertyBinding.sanitizeNodeName(substr);
    let found = null;
    this.currentModelGroup.traverse((o) => {
      if (!found && o.name && (o.name.includes(sanitized) || o.name.includes(substr))) {
        found = o;
      }
    });
    return found;
  }

  _isInBathroom() {
    return this.player.pos.x < -1.27 && this.player.pos.z > 0.88;
  }

  _isZoneAllowed(item) {
    const inBath = this._isInBathroom();
    if (item.zone === 'bath') return inBath;
    if (item.zone === 'main') return !inBath;
    return true; // 'any' (e.g., bathroom door)
  }

  _checkOccluded(item) {
    if (!this.currentModelGroup) return false;
    const origin = this.camera.position;
    const target = new THREE.Vector3(...item.pos);
    const dir = target.clone().sub(origin);
    const dist = dir.length();
    if (dist < 0.25) return false;
    dir.normalize();

    this.occlusionRay.set(origin, dir);
    this.occlusionRay.far = dist - 0.16;
    const hits = this.occlusionRay.intersectObject(this.currentModelGroup, true);
    for (const h of hits) {
      // Ignore hits on the target item itself
      if (h.object.userData?.interactableId === item.id) continue;
      // Ignore transparent glass
      const mat = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
      if (mat && mat.transparent && mat.opacity < 0.65) continue;
      return true;
    }
    return false;
  }

  _findInteractableFromRay(ndc) {
    if (!this.currentModelGroup || this.inspecting) return null;
    this.raycaster.setFromCamera(ndc, this.camera);
    this.raycaster.far = 4.2;

    // 1. Exact mesh raycast FIRST so walls naturally block anything behind them!
    const hits = this.raycaster.intersectObject(this.currentModelGroup, true);
    for (const h of hits) {
      const mat = Array.isArray(h.object.material) ? h.object.material[0] : h.object.material;
      const id = h.object.userData?.interactableId;
      if (id) {
        const item = this.activeInteractables.find((i) => i.id === id);
        if (item && this._isZoneAllowed(item)) return item;
      }
      // Stop at first opaque non-interactable blocker (wall, partition, cabinet)
      if (!mat || !mat.transparent || mat.opacity >= 0.65) {
        break;
      }
    }

    // 2. Tight anchor fallback ONLY for unobstructed, zone-allowed items
    let bestAnchor = null;
    let bestScore = Infinity;
    const ray = this.raycaster.ray;
    for (const item of this.activeInteractables) {
      if (!this._isZoneAllowed(item)) continue;
      if (this.occludedSet.has(item.id)) continue;
      const p = new THREE.Vector3(...item.pos);
      const distToPlayer = p.distanceTo(this.camera.position);
      if (distToPlayer > 3.6) continue;
      const dir = p.clone().sub(this.camera.position).normalize();
      if (dir.dot(ray.direction) < 0.94) continue;
      const distToRay = ray.distanceToPoint(p);
      if (distToRay < 0.24 && distToRay < bestScore) {
        if (!this._checkOccluded(item)) {
          bestScore = distToRay;
          bestAnchor = item;
        }
      }
    }
    return bestAnchor;
  }

  _canMoveTo(nx, nz) {
    // Outer room bounds
    if (nx < -2.92 || nx > 2.92 || nz < -2.26 || nz > 2.38) return false;

    // Bathroom wall X = -1.27 (for z >= 0.88)
    const curX = this.player.pos.x;
    const curZ = this.player.pos.z;
    const crossingBathX = (curX >= -1.27 && nx < -1.27) || (curX < -1.27 && nx >= -1.27);
    if (crossingBathX && nz >= 0.84) {
      const inDoorway = nz >= 1.66 && nz <= 2.34;
      if (!inDoorway || !this.state.bathDoorOpen) return false;
    }

    // Bathroom north wall Z = 0.88 (for x <= -1.22)
    const crossingBathZ = (curZ <= 0.90 && nz > 0.90) || (curZ > 0.90 && nz <= 0.90);
    if (crossingBathZ && nx <= -1.22) return false;

    // Solid furniture footprints (gentle padding)
    // Desk along north wall
    if (nx > 0.25 && nx < 2.25 && nz < -1.52) return false;
    // Sofa along east wall
    if (nx > 2.18 && nz > -0.82 && nz < 1.25) return false;
    // Bed in northwest corner
    if (nx < -1.78 && nz < -0.45) return false;

    return true;
  }

  _updateMovement(dt) {
    // Smooth teleport interpolation
    if (this.player.targetTeleport) {
      const t = this.player.targetTeleport;
      const k = 1 - Math.exp(-7 * dt);
      this.player.pos.lerp(t.pos, k);
      // Shortest angle lerp for yaw
      let dyaw = ((t.yaw - this.player.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
      this.player.yaw += dyaw * k;
      this.player.pitch += (t.pitch - this.player.pitch) * k;
      if (this.player.pos.distanceTo(t.pos) < 0.02) {
        this.player.pos.copy(t.pos);
        this.player.yaw = t.yaw;
        this.player.pitch = t.pitch;
        this.player.targetTeleport = null;
      }
      return;
    }

    if (!this.started) return;

    const forward = new THREE.Vector3(-Math.sin(this.player.yaw), 0, -Math.cos(this.player.yaw));
    const right = new THREE.Vector3(Math.cos(this.player.yaw), 0, -Math.sin(this.player.yaw));

    const move = new THREE.Vector3();
    if (this.keys['KeyW'] || this.keys['ArrowUp']) move.add(forward);
    if (this.keys['KeyS'] || this.keys['ArrowDown']) move.sub(forward);
    if (this.keys['KeyD'] || this.keys['ArrowRight']) move.add(right);
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) move.sub(right);

    if (move.lengthSq() > 0) {
      move.normalize();
      const speed = (this.keys['ShiftLeft'] || this.keys['ShiftRight']) ? 2.55 : 1.55;
      const stepX = move.x * speed * dt;
      const stepZ = move.z * speed * dt;

      let moved = false;
      if (this._canMoveTo(this.player.pos.x + stepX, this.player.pos.z)) {
        this.player.pos.x += stepX;
        moved = true;
      }
      if (this._canMoveTo(this.player.pos.x, this.player.pos.z + stepZ)) {
        this.player.pos.z += stepZ;
        moved = true;
      }

      if (moved) {
        this.player.walkPhase += dt * (speed > 2 ? 10.5 : 7.5);
        this.player.stepAccum += dt * speed;
        if (this.player.stepAccum > 0.72) {
          this.player.stepAccum = 0;
          const inBath = this.player.pos.x < -1.27 && this.player.pos.z > 0.9;
          this.sound.playFootstep(inBath);
        }
      }
    } else {
      this.player.walkPhase *= 0.9;
    }
  }

  _updateRigAnimations(dt) {
    const k = 1 - Math.exp(-7.5 * dt);

    // Desk drawer
    if (this.rig.drawer) {
      const targetZ = this.state.drawerOpen ? this.rig.drawerOpenZ : this.rig.drawerClosedZ;
      this.rig.drawer.position.z += (targetZ - this.rig.drawer.position.z) * k;
    }

    // Receipt slide to reveal "霜镜"
    if (this.rig.receipt) {
      const orig = this.rig.receipt.userData.origPos;
      const tx = this.state.receiptMoved ? orig.x - 0.085 : orig.x;
      const tz = this.state.receiptMoved ? orig.z - 0.115 : orig.z;
      this.rig.receipt.position.x += (tx - this.rig.receipt.position.x) * k;
      this.rig.receipt.position.z += (tz - this.rig.receipt.position.z) * k;
    }

    // Bathroom door (swings inward into bathroom)
    if (this.rig.bathDoor) {
      const base = this.rig.bathDoor.userData.origRot.y;
      const target = this.state.bathDoorOpen ? base + 1.52 : base;
      this.rig.bathDoor.rotation.y += (target - this.rig.bathDoor.rotation.y) * k;
    }

    // Entrance door (swings inward into dorm)
    if (this.rig.entranceDoor) {
      const base = this.rig.entranceDoor.userData.origRot.y;
      const target = this.state.entranceDoorOpen ? base + 1.45 : base;
      this.rig.entranceDoor.rotation.y += (target - this.rig.entranceDoor.rotation.y) * k;
    }

    // Shower glass door (88° outward into dry zone)
    if (this.rig.showerDoor) {
      const base = this.rig.showerDoor.userData.origRot.y;
      const target = this.state.showerDoorOpen ? base - 1.53 : base;
      this.rig.showerDoor.rotation.y += (target - this.rig.showerDoor.rotation.y) * k;
    }

    // Wardrobe double doors (swing outward toward +Z)
    if (this.rig.wardrobeL) {
      const base = this.rig.wardrobeL.userData.origRot.y;
      const target = this.state.wardrobeOpen ? base - 1.45 : base;
      this.rig.wardrobeL.rotation.y += (target - this.rig.wardrobeL.rotation.y) * k;
    }
    if (this.rig.wardrobeR) {
      const base = this.rig.wardrobeR.userData.origRot.y;
      const target = this.state.wardrobeOpen ? base + 1.45 : base;
      this.rig.wardrobeR.rotation.y += (target - this.rig.wardrobeR.rotation.y) * k;
    }

    // Windows (swing outward toward -Z)
    if (this.rig.windowL) {
      const base = this.rig.windowL.userData.origRot.y;
      const target = this.state.windowsOpen ? base + 0.65 : base;
      this.rig.windowL.rotation.y += (target - this.rig.windowL.rotation.y) * k;
    }
    if (this.rig.windowR) {
      const base = this.rig.windowR.userData.origRot.y;
      const target = this.state.windowsOpen ? base - 0.65 : base;
      this.rig.windowR.rotation.y += (target - this.rig.windowR.rotation.y) * k;
    }

    // Curtains (scale along X from side anchors)
    const curtainMult = [1.0, 2.2, 3.4][this.state.curtainStep];
    if (this.rig.curtainL) {
      const sx = this.rig.curtainL.userData.origScale.x * curtainMult;
      this.rig.curtainL.scale.x += (sx - this.rig.curtainL.scale.x) * k;
    }
    if (this.rig.curtainR) {
      const sx = this.rig.curtainR.userData.origScale.x * curtainMult;
      this.rig.curtainR.scale.x += (sx - this.rig.curtainR.scale.x) * k;
    }

    // Youying gentle reaction animation when petted
    if (this.rig.youying) {
      const baseY = this.rig.youying.userData.origPos.y;
      const baseRotY = this.rig.youying.userData.origRot.y;
      if (this.youyingBobTimer > 0) {
        this.youyingBobTimer = Math.max(0, this.youyingBobTimer - dt);
        const p = Math.sin(this.youyingBobTimer * Math.PI * 2.2);
        this.rig.youying.position.y = baseY + Math.max(0, p) * 0.018;
        this.rig.youying.rotation.y = baseRotY + Math.sin(this.youyingBobTimer * Math.PI * 1.5) * 0.16;
      } else {
        this.rig.youying.position.y += (baseY - this.rig.youying.position.y) * k;
        this.rig.youying.rotation.y += (baseRotY - this.rig.youying.rotation.y) * k;
      }
    }

    // Study chair swivel & slide
    if (this.rig.studyChair) {
      const origP = this.rig.studyChair.userData.origPos;
      const origR = this.rig.studyChair.userData.origRot;
      const tz = this.state.chairTurned ? origP.z + 0.24 : origP.z;
      const tryaw = this.state.chairTurned ? origR.y + 0.85 : origR.y;
      this.rig.studyChair.position.z += (tz - this.rig.studyChair.position.z) * k;
      this.rig.studyChair.rotation.y += (tryaw - this.rig.studyChair.rotation.y) * k;
    }

    // Nightstand small drawer
    if (this.rig.nightstandDrawer) {
      const origZ = this.rig.nightstandDrawer.userData.origPos.z;
      const tz = this.state.nightstandOpen ? origZ + 0.22 : origZ;
      this.rig.nightstandDrawer.position.z += (tz - this.rig.nightstandDrawer.position.z) * k;
    }

    // Dressing chest drawers
    if (this.rig.dresserDrawerL) {
      const origZ = this.rig.dresserDrawerL.userData.origPos.z;
      const tz = this.state.dresserOpen ? origZ + 0.26 : origZ;
      this.rig.dresserDrawerL.position.z += (tz - this.rig.dresserDrawerL.position.z) * k;
    }
    if (this.rig.dresserDrawerR) {
      const origZ = this.rig.dresserDrawerR.userData.origPos.z;
      const tz = this.state.dresserOpen ? origZ + 0.20 : origZ;
      this.rig.dresserDrawerR.position.z += (tz - this.rig.dresserDrawerR.position.z) * k;
    }

    // Bedside lamp & Floor lamp lights
    const bedTarget = this.state.bedLampOn ? 1.45 : 0.0;
    this.bedLampLight.intensity += (bedTarget - this.bedLampLight.intensity) * k;
    const floorTarget = this.state.floorLampOn ? 1.65 : 0.0;
    this.floorLampLight.intensity += (floorTarget - this.floorLampLight.intensity) * k;

    // Dynamic lighting + lamp flicker + emissive bulb sync
    let deskTarget = this.state.deskLampOn ? 2.1 : 0.0;
    let deskFlickMult = 1.0;
    if (this.flickerTimer > 0) {
      this.flickerTimer = Math.max(0, this.flickerTimer - dt);
      const flick = Math.sin(this.flickerTimer * 48) * Math.cos(this.flickerTimer * 29);
      deskFlickMult = flick > -0.15 ? 1.15 : 0.18;
      deskTarget *= deskFlickMult;
    }
    this.deskWarmLight.intensity += (deskTarget - this.deskWarmLight.intensity) * Math.min(1, dt * 18);

    const mainTarget = this.state.mainLightOn ? (DATES[this.currentDateId]?.isNight ? 2.2 : 1.4) : 0.05;
    this.mainCeilingLight.intensity += (mainTarget - this.mainCeilingLight.intensity) * k;

    if (this.lampEmissives) {
      const deskRatio = this.state.deskLampOn ? deskFlickMult : 0.0;
      for (const m of this.lampEmissives.desk) {
        m.emissiveIntensity = (m.userData.origEmissiveIntensity ?? 1.0) * deskRatio;
      }
      const mainRatio = this.state.mainLightOn ? 1.0 : 0.05;
      for (const m of this.lampEmissives.main) {
        m.emissiveIntensity = (m.userData.origEmissiveIntensity ?? 1.0) * mainRatio;
      }
    }

    // Update psychic ripple rings
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i];
      r.age += dt;
      if (r.age < 0) continue;
      const t = r.age / r.maxAge;
      if (t >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this.ripples.splice(i, 1);
      } else {
        const s = 1 + t * 14;
        r.mesh.scale.set(s, 1, s);
        r.mesh.material.opacity = (1 - t) * 0.72;
      }
    }
  }

  _updateCameraAndHUD(dt = 0.016) {
    // Smooth FOV interpolation when switching perspective presets
    if (Math.abs(this.camera.fov - this.targetFov) > 0.05) {
      this.camera.fov += (this.targetFov - this.camera.fov) * (1 - Math.exp(-8 * dt));
      this.camera.updateProjectionMatrix();
    }

    const bobScale = this.player.pos.y < 0.4 ? 0.008 : 0.022;
    const bob = Math.sin(this.player.walkPhase) * bobScale;
    this.camera.position.set(this.player.pos.x, this.player.pos.y + bob, this.player.pos.z);

    const euler = new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ');
    this.camera.quaternion.setFromEuler(euler);

    // Refresh wall occlusion cache periodically (10 Hz) so hotspots never show through walls
    this.occlusionTimer += dt;
    if (this.occlusionTimer > 0.1 && this.started && !this.inspecting) {
      this.occlusionTimer = 0;
      this.occludedSet.clear();
      for (const item of this.activeInteractables) {
        if (!this._isZoneAllowed(item)) {
          this.occludedSet.add(item.id);
          continue;
        }
        const worldPos = new THREE.Vector3(...item.pos);
        if (worldPos.distanceTo(this.camera.position) > 4.8) continue;
        const proj = worldPos.clone().project(this.camera);
        if (proj.z > 1 || Math.abs(proj.x) > 1.15 || Math.abs(proj.y) > 1.15) continue;
        if (this._checkOccluded(item)) {
          this.occludedSet.add(item.id);
        }
      }
    }

    // Center-screen hover check
    const hovered = this._findInteractableFromRay(new THREE.Vector2(0, 0));
    if (hovered?.id !== this.hoveredInteractable?.id) {
      this.hoveredInteractable = hovered;
      this.cb.onHoverChange?.(hovered);
    }

    // Project visible, unobstructed hotspot markers to 2D screen coordinates
    const markers = [];
    if (this.showHotspots && this.started && !this.inspecting) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      for (const item of this.activeInteractables) {
        if (!this._isZoneAllowed(item)) continue;
        if (this.occludedSet.has(item.id)) continue;
        const worldPos = new THREE.Vector3(...item.pos);
        const dist = worldPos.distanceTo(this.camera.position);
        if (dist > 3.6) continue;
        const proj = worldPos.clone().project(this.camera);
        if (proj.z > 1) continue;
        const sx = (proj.x * 0.5 + 0.5) * w;
        const sy = (-proj.y * 0.5 + 0.5) * h;
        if (sx < -40 || sx > w + 40 || sy < -40 || sy > h + 40) continue;
        markers.push({
          id: item.id,
          label: item.label,
          x: sx,
          y: sy,
          dist,
          active: this.hoveredInteractable?.id === item.id,
          item,
        });
      }
    }
    this.cb.onFrameUpdate?.({
      markers,
      playerX: this.player.pos.x,
      playerZ: this.player.pos.z,
      playerYaw: this.player.yaw,
    });
  }

  _animate() {
    requestAnimationFrame(() => this._animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    if (!this.inspecting) {
      this._updateMovement(dt);
    }
    this._updateRigAnimations(dt);
    this._updateCameraAndHUD(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
