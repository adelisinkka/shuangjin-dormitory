import { DormGame } from './DormGame.js';
import { InspectViewer } from './InspectViewer.js';
import { SoundEngine } from './audio.js';
import { DATES, VIEWPOINTS, CLUES } from './sceneData.js';

const sound = new SoundEngine();

// DOM elements
const canvas = document.getElementById('game-canvas');
const titleScreen = document.getElementById('title-screen');
const btnStart = document.getElementById('btn-start');
const loadingOverlay = document.getElementById('loading-overlay');
const loadingTitle = document.getElementById('loading-title');
const loadingBarFill = document.getElementById('loading-bar-fill');
const loadingPercent = document.getElementById('loading-percent');
const hud = document.getElementById('hud');
const hudDateSub = document.getElementById('hud-date-sub');
const hotspotsLayer = document.getElementById('hotspots-layer');
const crosshair = document.getElementById('crosshair');
const interactPrompt = document.getElementById('interact-prompt');
const promptLabel = document.getElementById('prompt-label');
const promptHint = document.getElementById('prompt-hint');
const toastEl = document.getElementById('toast');
const viewpointBtns = document.getElementById('viewpoint-btns');
const btnFps = document.getElementById('btn-fps');
const btnJournal = document.getElementById('btn-journal');
const btnHotspots = document.getElementById('btn-hotspots');
const btnMirrors = document.getElementById('btn-mirrors');
const btnMute = document.getElementById('btn-mute');
const clueCountEl = document.getElementById('clue-count');
const heightSlider = document.getElementById('camera-height-slider');
const heightValueEl = document.getElementById('height-value');
const minimapCanvas = document.getElementById('minimap');
const minimapCtx = minimapCanvas.getContext('2d');

// Modals & 3D Inspector
const clueModal = document.getElementById('clue-modal');
const clueModalClose = document.getElementById('clue-modal-close');
const clueModalOk = document.getElementById('clue-modal-ok');
const clueModalDate = document.getElementById('clue-modal-date');
const clueModalTitle = document.getElementById('clue-modal-title');
const clueModalMedia = document.getElementById('clue-modal-media');
const clueModalDesc = document.getElementById('clue-modal-desc');
const inspect3dContainer = document.getElementById('inspect-3d-container');
const inspectControlsOverlay = document.getElementById('inspect-controls-overlay');
const inspectTabs = document.getElementById('inspect-tabs');
const tab3d = document.getElementById('tab-3d');
const tabVideo = document.getElementById('tab-video');
const btnResetInspect = document.getElementById('btn-reset-inspect');

const inspectViewer = new InspectViewer(inspect3dContainer);
let currentInspectClue = null;

const journalModal = document.getElementById('journal-modal');
const journalClose = document.getElementById('journal-close');
const journalList = document.getElementById('journal-list');

let selectedStartDate = '0903';
const discoveredClues = new Set();
let toastTimeout = null;
const pinElements = new Map();

function showToast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    toastEl.classList.add('hidden');
  }, 4200);
}

function updateClueCounter() {
  const total = Object.keys(CLUES).length;
  clueCountEl.textContent = `${discoveredClues.size}/${total}`;
}

function getClue3dNodes(clue) {
  if (!clue) return [];
  if (Array.isArray(clue.inspectNodes)) {
    return clue.inspectNodes.map((n) => game.getNodeByName(n)).filter(Boolean);
  }
  const single = game.getNodeByName(clue.inspectNode);
  return single ? [single] : [];
}

function showInspectMode(mode) {
  if (!currentInspectClue) return;
  if (mode === '3d') {
    const nodes = getClue3dNodes(currentInspectClue);
    if (nodes.length > 0) {
      clueModalMedia.classList.add('hidden');
      clueModalMedia.innerHTML = '';
      inspect3dContainer.classList.remove('hidden');
      inspectControlsOverlay.classList.remove('hidden');
      tab3d.classList.add('on');
      tabVideo.classList.remove('on');
      inspectViewer.showObject(nodes, currentInspectClue.inspectOptions || {});
      return;
    }
  }
  // Fallback or video tab
  inspectViewer.hide();
  inspect3dContainer.classList.add('hidden');
  inspectControlsOverlay.classList.add('hidden');
  clueModalMedia.classList.remove('hidden');
  clueModalMedia.innerHTML = '';
  tab3d.classList.remove('on');
  tabVideo.classList.add('on');

  if (mode === 'video' && currentInspectClue.video) {
    const vid = document.createElement('video');
    vid.src = currentInspectClue.video;
    vid.controls = true;
    vid.autoplay = true;
    vid.loop = true;
    vid.playsInline = true;
    vid.style.width = '100%';
    vid.style.height = '100%';
    vid.style.objectFit = 'contain';
    clueModalMedia.appendChild(vid);
  } else if (currentInspectClue.image) {
    const img = document.createElement('img');
    img.src = currentInspectClue.image;
    img.alt = currentInspectClue.title;
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'contain';
    clueModalMedia.appendChild(img);
  }
}

function openClueModal(clueId) {
  const clue = CLUES[clueId];
  if (!clue) return;
  currentInspectClue = clue;
  game.setInspecting(true);

  clueModalDate.textContent = clue.dateTag;
  clueModalTitle.textContent = clue.title;
  clueModalDesc.textContent = clue.summary;

  const has3dNode = getClue3dNodes(clue).length > 0;
  inspectTabs.classList.toggle('hidden', !(has3dNode && clue.video));

  clueModal.classList.remove('hidden');
  // Mount 3D object after modal is visible so container has exact dimensions
  requestAnimationFrame(() => {
    showInspectMode(has3dNode ? '3d' : (clue.video ? 'video' : 'image'));
  });
}

function closeClueModal() {
  clueModal.classList.add('hidden');
  clueModalMedia.innerHTML = '';
  inspectViewer.hide();
  currentInspectClue = null;
  game.setInspecting(false);
}

function openJournal() {
  game.exitPointerLock();
  journalList.innerHTML = '';
  Object.values(CLUES).forEach((clue) => {
    const found = discoveredClues.has(clue.id);
    const card = document.createElement('div');
    card.className = `journal-item ${found ? 'found' : 'locked'}`;
    if (found) {
      card.innerHTML = `
        <img class="journal-thumb" src="${clue.image}" alt="${clue.title}" />
        <div class="journal-item-date">${clue.dateTag}</div>
        <div class="journal-item-title">${clue.title}</div>
      `;
      card.addEventListener('click', () => {
        journalModal.classList.add('hidden');
        openClueModal(clue.id);
      });
    } else {
      card.innerHTML = `
        <div class="journal-thumb" style="display:flex;align-items:center;justify-content:center;color:#6c7d99;font-size:22px;">?</div>
        <div class="journal-item-date">${clue.dateTag}</div>
        <div class="journal-item-title">未发现线索</div>
      `;
    }
    journalList.appendChild(card);
  });
  journalModal.classList.remove('hidden');
}

function renderViewpoints(dateId) {
  viewpointBtns.innerHTML = '';
  VIEWPOINTS.forEach((vp) => {
    if (vp.onlyDate && vp.onlyDate !== dateId) return;
    const btn = document.createElement('button');
    btn.className = 'mini-btn';
    btn.textContent = vp.name;
    btn.addEventListener('click', () => {
      sound.init();
      sound.playClick(true);
      // If teleporting into bath, ensure bath door opens
      if (vp.id === 'bath' && !game.state.bathDoorOpen) {
        game.toggleQuickControl('bathDoor');
      }
      game.teleportTo(vp);
    });
    viewpointBtns.appendChild(btn);
  });
}

function syncQuickControlButtons(st) {
  const map = {
    deskLamp: st.deskLampOn,
    mainLight: st.mainLightOn,
    curtains: st.curtainStep > 0,
    drawer: st.drawerOpen,
    bathDoor: st.bathDoorOpen,
    showerDoor: st.showerDoorOpen,
  };
  document.querySelectorAll('[data-ctrl]').forEach((btn) => {
    const key = btn.dataset.ctrl;
    btn.classList.toggle('on', Boolean(map[key]));
  });
}

function drawMinimap(px, pz, yaw) {
  const w = minimapCanvas.width;
  const h = minimapCanvas.height;
  minimapCtx.clearRect(0, 0, w, h);

  // Background
  minimapCtx.fillStyle = '#111a2d';
  minimapCtx.fillRect(0, 0, w, h);

  // Convert room coords x: [-3.2, 3.2], z: [-2.6, 2.6] -> canvas
  const pad = 10;
  const toX = (x) => pad + ((x + 3.2) / 6.4) * (w - pad * 2);
  const toY = (z) => pad + ((z + 2.6) / 5.2) * (h - pad * 2);

  // Room outline
  minimapCtx.strokeStyle = 'rgba(228, 197, 137, 0.55)';
  minimapCtx.lineWidth = 1.5;
  minimapCtx.strokeRect(toX(-3.2), toY(-2.6), toX(3.2) - toX(-3.2), toY(2.6) - toY(-2.6));

  // Zones: Bed, Bathroom, Desk, Sofa
  minimapCtx.fillStyle = 'rgba(146, 188, 224, 0.16)';
  // Bed (NW)
  minimapCtx.fillRect(toX(-3.1), toY(-2.5), toX(-1.8) - toX(-3.1), toY(-0.5) - toY(-2.5));
  // Desk (N)
  minimapCtx.fillRect(toX(0.3), toY(-2.5), toX(2.15) - toX(0.3), toY(-1.75) - toY(-2.5));
  // Sofa (E)
  minimapCtx.fillRect(toX(2.25), toY(-0.8), toX(3.1) - toX(2.25), toY(1.2) - toY(-0.8));

  // Bathroom walls (SW)
  minimapCtx.fillStyle = 'rgba(110, 175, 165, 0.18)';
  minimapCtx.fillRect(toX(-3.2), toY(0.9), toX(-1.27) - toX(-3.2), toY(2.6) - toY(0.9));
  minimapCtx.strokeStyle = 'rgba(228, 197, 137, 0.45)';
  minimapCtx.beginPath();
  minimapCtx.moveTo(toX(-3.2), toY(0.9));
  minimapCtx.lineTo(toX(-1.27), toY(0.9));
  minimapCtx.lineTo(toX(-1.27), toY(1.66));
  minimapCtx.stroke();

  // Player dot & facing cone
  const cx = toX(px);
  const cy = toY(pz);
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);

  minimapCtx.fillStyle = 'rgba(228, 197, 137, 0.28)';
  minimapCtx.beginPath();
  minimapCtx.moveTo(cx, cy);
  const ang = Math.atan2(fz, fx);
  minimapCtx.arc(cx, cy, 16, ang - 0.55, ang + 0.55);
  minimapCtx.closePath();
  minimapCtx.fill();

  minimapCtx.fillStyle = '#e4c589';
  minimapCtx.beginPath();
  minimapCtx.arc(cx, cy, 3.6, 0, Math.PI * 2);
  minimapCtx.fill();
}

function updateHotspotPins(markers) {
  const seen = new Set();
  for (const m of markers) {
    seen.add(m.id);
    let el = pinElements.get(m.id);
    if (!el) {
      el = document.createElement('button');
      el.className = 'hotspot-pin';
      el.innerHTML = `<span class="hotspot-dot"></span><span>${m.label}</span>`;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        game.triggerInteraction(m.item);
      });
      hotspotsLayer.appendChild(el);
      pinElements.set(m.id, el);
    }
    el.style.left = `${m.x}px`;
    el.style.top = `${m.y}px`;
    el.style.opacity = Math.max(0.35, 1 - m.dist / 6.2).toFixed(2);
    el.classList.toggle('active', m.active);
    el.classList.remove('hidden');
  }
  for (const [id, el] of pinElements.entries()) {
    if (!seen.has(id)) {
      el.classList.add('hidden');
    }
  }
}

// Initialize 3D Engine
const game = new DormGame(canvas, sound, {
  onLoadStart(cfg) {
    loadingTitle.textContent = `正在加载 ${cfg.label}…`;
    loadingBarFill.style.width = '5%';
    loadingPercent.textContent = '5%';
    loadingOverlay.classList.remove('hidden');
  },
  onLoadProgress(pct) {
    loadingBarFill.style.width = `${pct}%`;
    loadingPercent.textContent = `${pct}%`;
  },
  onLoadComplete(cfg, st) {
    loadingBarFill.style.width = '100%';
    loadingPercent.textContent = '100%';
    setTimeout(() => loadingOverlay.classList.add('hidden'), 220);

    hudDateSub.textContent = cfg.label;
    document.querySelectorAll('#date-pills .pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.date === cfg.id);
    });
    renderViewpoints(cfg.id);
    syncQuickControlButtons(st);
    // Clear old pins
    hotspotsLayer.innerHTML = '';
    pinElements.clear();
    if (game.started) {
      showToast(cfg.introToast);
    }
  },
  onHoverChange(item) {
    if (item) {
      crosshair.classList.add('active');
      promptLabel.textContent = item.label;
      promptHint.textContent = item.actionHint || '';
      interactPrompt.classList.remove('hidden');
    } else {
      crosshair.classList.remove('active');
      interactPrompt.classList.add('hidden');
    }
  },
  onToast(msg) {
    showToast(msg);
  },
  onStateChange(st) {
    syncQuickControlButtons(st);
  },
  onClueDiscovered(clueId, openNow) {
    const isNew = !discoveredClues.has(clueId);
    discoveredClues.add(clueId);
    updateClueCounter();
    if (isNew) {
      sound.playDiscovery();
    }
    if (openNow) {
      setTimeout(() => openClueModal(clueId), clueId === 'youying' ? 950 : 350);
    }
  },
  onPointerLockChange(locked) {
    btnFps.classList.toggle('active', locked);
    btnFps.innerHTML = locked ? '<span>🎯</span> 漫游中 (Esc退出)' : '<span>🎯</span> 第一人称漫游';
  },
  onHotspotToggle(show) {
    btnHotspots.classList.toggle('active', show);
  },
  onHeightChange(y) {
    heightSlider.value = y.toFixed(2);
    heightValueEl.textContent = `${y.toFixed(2)}m`;
  },
  onFrameUpdate({ markers, playerX, playerZ, playerYaw }) {
    updateHotspotPins(markers);
    drawMinimap(playerX, playerZ, playerYaw);
  },
});

// UI Event Listeners
document.querySelectorAll('.date-card').forEach((card) => {
  card.addEventListener('click', () => {
    selectedStartDate = card.dataset.date;
    document.querySelectorAll('.date-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
  });
});

btnStart.addEventListener('click', async () => {
  sound.init();
  sound.playClick(true);
  titleScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  game.started = true;
  await game.loadDate(selectedStartDate);
});

document.querySelectorAll('#date-pills .pill').forEach((pill) => {
  pill.addEventListener('click', async () => {
    const d = pill.dataset.date;
    if (d === game.currentDateId) return;
    sound.init();
    sound.playClick(true);
    await game.loadDate(d);
  });
});

document.querySelectorAll('[data-ctrl]').forEach((btn) => {
  btn.addEventListener('click', () => {
    game.toggleQuickControl(btn.dataset.ctrl);
  });
});

btnFps.addEventListener('click', () => {
  sound.init();
  if (game.isPointerLocked) {
    game.exitPointerLock();
  } else {
    game.requestPointerLock();
  }
});

btnHotspots.addEventListener('click', () => {
  game.showHotspots = !game.showHotspots;
  btnHotspots.classList.toggle('active', game.showHotspots);
});

btnMirrors.addEventListener('click', () => {
  sound.init();
  sound.playClick(true);
  const next = !game.realMirrorsEnabled;
  game.setRealMirrors(next);
  btnMirrors.classList.toggle('active', next);
  showToast(next ? '已开启实时镜面反射（如觉卡顿可随时关闭）。' : '已关闭实时镜面反射，切换为轻量化银镜材质。');
});

const VIEW_PRESETS = {
  shuangjin: { y: 1.63, fov: 48, toast: '已切换为「霜进 175cm」真实站立视线（眼高 1.63m · 自然人眼焦距）。' },
  seated: { y: 1.18, fov: 50, toast: '已切换为「坐姿视角」（眼高 1.18m）。' },
  youying: { y: 0.20, fov: 58, toast: '已切换为「幽影视角」（曼基康矮脚猫真实眼高 0.20m）。' },
  wide: { y: 1.52, fov: 58, toast: '已切换为「广角巡览」（眼高 1.52m · 58° 广角）。' },
};

heightSlider.addEventListener('input', (e) => {
  const y = parseFloat(e.target.value);
  heightValueEl.textContent = `${y.toFixed(2)}m`;
  game.setCameraHeight(y);
  document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
});

document.querySelectorAll('.preset-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = VIEW_PRESETS[btn.dataset.preset];
    if (!preset) return;
    sound.init();
    sound.playClick(true);
    heightSlider.value = preset.y.toFixed(2);
    heightValueEl.textContent = `${preset.y.toFixed(2)}m`;
    game.setCameraHeight(preset.y);
    game.setCameraFov(preset.fov);
    document.querySelectorAll('.preset-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    showToast(preset.toast);
  });
});

btnMute.addEventListener('click', () => {
  sound.init();
  sound.setMuted(!sound.muted);
  btnMute.textContent = sound.muted ? '🔇' : '🔊';
});

btnJournal.addEventListener('click', openJournal);
journalClose.addEventListener('click', () => {
  journalModal.classList.add('hidden');
  game.setInspecting(false);
});
clueModalClose.addEventListener('click', closeClueModal);
clueModalOk.addEventListener('click', closeClueModal);
tab3d.addEventListener('click', () => showInspectMode('3d'));
tabVideo.addEventListener('click', () => showInspectMode('video'));
btnResetInspect.addEventListener('click', () => inspectViewer.resetView());

window.addEventListener('resize', () => {
  if (inspectViewer.active) inspectViewer.resize();
});

document.querySelectorAll('.modal-backdrop').forEach((bd) => {
  bd.addEventListener('click', () => {
    closeClueModal();
    journalModal.classList.add('hidden');
  });
});

updateClueCounter();
