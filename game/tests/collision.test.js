import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Collision } from '../src/Collision.js';
import { DormGame } from '../src/DormGame.js';
import { DATES, VIEWPOINTS } from '../src/sceneData.js';

// Keep the original transforms and geometry, skip browser-only texture decoding.
async function loadGeometry(cfg) {
  const data = readFileSync(new URL('../public'+cfg.glbUrl, import.meta.url));
  const end = 20 + data.readUInt32LE(12);
  const json = JSON.parse(data.subarray(20,end));
  json.materials = json.materials.map(() => ({}));
  Buffer.from(JSON.stringify(json)).copy(data.fill(32,20,end),20);
  return (await new GLTFLoader().parseAsync(data.buffer,'')).scene;
}

for (const cfg of Object.values(DATES)) {
  test(cfg.label, async () => {
    const root = await loadGeometry(cfg);
    const game = Object.create(DormGame.prototype);
    game._bindRigNodes(root,cfg.id);
    const c = new Collision([root],game.rig);
    for (const v of [cfg.defaultSpawn,...VIEWPOINTS]) {
      const p = c.landing(v);
      assert.ok(c.clear(p) && Math.hypot(p.x-v.x,p.z-v.z)<0.4);
    }
    const walk = (dx,dz) => {
      const p = {x:-0.45,z:2.05};
      c.move(p,dx,dz);
      assert.ok(c.clear(p));
      return p;
    };
    assert.ok(walk(0,1.2).z<2.6);
    assert.ok(walk(-1.4,0).x>-1.22);
    const away = {x:0,z:0};
    game.rig.bathDoor.rotation.y += 1.52;
    c.sync(away);
    assert.ok(walk(-1.4,0).x<-1.7);
    game.rig.bathDoor.rotation.y -= 1.52;
    c.sync({x:-1.27,z:2});
    assert.ok(c.clear({x:-1.27,z:2}));
    game.rig.entranceDoor.rotation.y += 1.45;
    c.sync(away);
    assert.ok(walk(0,1.2).z>3);
    assert.ok(!c.clear({x:1.5,z:0.2}));
    assert.ok(!c.clearPath({x:-0.45,z:2},{x:-0.45,z:-3}));
  });
}
