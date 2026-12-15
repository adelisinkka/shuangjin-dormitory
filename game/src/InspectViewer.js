import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export class InspectViewer {
  constructor(container) {
    this.container = container;
    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(40, 16 / 10, 0.05, 50);
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 0.75;
    this.controls.maxDistance = 5.0;

    // 3-point studio lighting for crisp material & texture detail
    const hemi = new THREE.HemisphereLight(0xedf4ff, 0x3a2f28, 1.35);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff1dc, 1.9);
    key.position.set(2.5, 3.5, 3.0);
    this.scene.add(key);

    const fill = new THREE.DirectionalLight(0xa6c8ff, 0.95);
    fill.position.set(-3.0, 1.5, -2.0);
    this.scene.add(fill);

    const rim = new THREE.DirectionalLight(0xffd9a0, 0.75);
    rim.position.set(0.0, 2.5, -3.5);
    this.scene.add(rim);

    // Subtle turntable pedestal ring
    const ringGeo = new THREE.RingGeometry(0.92, 0.95, 64);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe4c589,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
    });
    this.pedestal = new THREE.Mesh(ringGeo, ringMat);
    this.pedestal.position.y = -0.62;
    this.scene.add(this.pedestal);

    this.pivot = new THREE.Group();
    this.scene.add(this.pivot);

    this.rafId = null;
    this.active = false;
    this.defaultCamPos = new THREE.Vector3(0, 0.7, 2.35);
  }

  mount() {
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    this.resize();
  }

  resize() {
    const w = this.container.clientWidth || 560;
    const h = this.container.clientHeight || 340;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
  }

  showObject(sourceNodes, options = {}) {
    this.mount();
    while (this.pivot.children.length > 0) {
      this.pivot.remove(this.pivot.children[0]);
    }

    const list = Array.isArray(sourceNodes) ? sourceNodes.filter(Boolean) : (sourceNodes ? [sourceNodes] : []);
    if (list.length === 0) return false;

    const assembly = new THREE.Group();

    if (list.length === 1) {
      const clone = list[0].clone(true);
      clone.position.set(0, 0, 0);
      clone.rotation.set(0, 0, 0);
      clone.scale.set(1, 1, 1);
      assembly.add(clone);
    } else {
      // Preserve exact relative world transforms between sibling parts (e.g., pair of slippers, book stack, bottle trio)
      const invRef = new THREE.Matrix4();
      list[0].updateWorldMatrix(true, false);
      const refPos = new THREE.Vector3();
      list[0].getWorldPosition(refPos);
      invRef.makeTranslation(-refPos.x, -refPos.y, -refPos.z);

      for (const src of list) {
        src.updateWorldMatrix(true, true);
        const clone = src.clone(true);
        const worldMat = src.matrixWorld.clone().premultiply(invRef);
        clone.position.set(0, 0, 0);
        clone.rotation.set(0, 0, 0);
        clone.scale.set(1, 1, 1);
        clone.applyMatrix4(worldMat);
        assembly.add(clone);
      }
    }

    // Ensure cloned materials are DoubleSide so flat canvases/paintings never disappear from behind
    assembly.traverse((c) => {
      if (c.isMesh && c.material) {
        if (Array.isArray(c.material)) {
          c.material = c.material.map((m) => {
            const cm = m.clone();
            cm.side = THREE.DoubleSide;
            return cm;
          });
        } else {
          c.material = c.material.clone();
          c.material.side = THREE.DoubleSide;
        }
      }
    });

    if (options.initialRotX) assembly.rotation.x = options.initialRotX;
    if (options.initialRotY) assembly.rotation.y = options.initialRotY;
    if (options.initialRotZ) assembly.rotation.z = options.initialRotZ;

    // Compute world-space bounding box of assembly after orientation fix
    assembly.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(assembly);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const targetScale = 1.55 / maxDim;

    const wrapper = new THREE.Group();
    assembly.position.sub(center);
    wrapper.add(assembly);
    wrapper.scale.setScalar(targetScale);

    this.pivot.add(wrapper);

    // Position pedestal just below object
    const scaledHeight = size.y * targetScale;
    this.pedestal.position.y = -scaledHeight * 0.5 - 0.08;

    // Camera framing: front-on for wall art, top-angled for flat documents, 3/4 view for 3D props
    const isFlat = size.y < Math.max(size.x, size.z) * 0.25;
    if (options.frontView) {
      this.defaultCamPos.set(0, 0.05, 2.35);
    } else if (options.topView || isFlat) {
      this.defaultCamPos.set(0, 1.85, 1.15);
    } else {
      this.defaultCamPos.set(0.35, 0.65, 2.25);
    }

    this.resetView();
    this.active = true;
    this._loop();
    return true;
  }

  resetView() {
    this.camera.position.copy(this.defaultCamPos);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  hide() {
    this.active = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  _loop() {
    if (!this.active) return;
    this.rafId = requestAnimationFrame(() => this._loop());
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }
}
