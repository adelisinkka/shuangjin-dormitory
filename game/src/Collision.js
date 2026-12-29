import { Vector3 } from 'three';

const radius = 0.155;
const center = new Vector3();

// Project each mesh's local bounds onto the floor in its own yaw frame.
function update(b) {
  const m = b.mesh.matrixWorld, e = m.elements;
  const length = Math.hypot(e[0], e[2]);
  b.c = length > 1e-6 ? e[0] / length : 1;
  b.s = length > 1e-6 ? e[2] / length : 0;
  center.copy(b.local).applyMatrix4(m);
  b.x = center.x;
  b.z = center.z;
  b.w = b.d = b.h = 0;
  for (let i = 0; i < 3; i++) {
    const x = e[4*i], z = e[4*i+2], r = b.half.getComponent(i);
    b.w += r * Math.abs(x*b.c + z*b.s);
    b.d += r * Math.abs(z*b.c - x*b.s);
    b.h += r * Math.abs(e[4*i+1]);
  }
  b.range = Math.hypot(b.w, b.d) + radius;
}

// Circle against oriented rectangle. Resolve along the contact normal to slide.
function contact(p, b, resolve) {
  const dx = p.x-b.x, dz = p.z-b.z;
  if (Math.abs(dx)>b.range || Math.abs(dz)>b.range) return false;
  const x = dx*b.c + dz*b.s, z = dz*b.c - dx*b.s;
  let u = x - Math.max(-b.w, Math.min(x,b.w));
  let v = z - Math.max(-b.d, Math.min(z,b.d));
  const dist = Math.sqrt(u*u+v*v);
  if (dist >= radius-1e-7) return false;
  if (!resolve) return true;
  if (dist > 0) {
    const k = radius/dist-1;
    u *= k;
    v *= k;
  } else if (b.w-Math.abs(x) < b.d-Math.abs(z)) {
    u = (x<0 ? -1 : 1)*(b.w+radius)-x;
  } else {
    v = (z<0 ? -1 : 1)*(b.d+radius)-z;
  }
  p.x += u*b.c - v*b.s;
  p.z += u*b.s + v*b.c;
  return true;
}

export class Collision {
  constructor(roots, rig) {
    this.boxes = [];
    this.parts = [];
    const moving = new Map();
    for (const key of ['bathDoor','entranceDoor','showerDoor','wardrobeL','wardrobeR',
      'drawer','studyChair','nightstandDrawer','dresserDrawerL','dresserDrawerR']) {
      const node = rig[key];
      if (!node) continue;
      const part = {node, boxes: [], pos: node.position.clone(), rot: node.quaternion.clone()};
      this.parts.push(part);
      node.traverse(o => moving.set(o,part));
    }
    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverseVisible(mesh => {
        if (!mesh.isMesh) return;
        const g = mesh.geometry;
        if (!g.boundingBox) g.computeBoundingBox();
        const b = {mesh, local:g.boundingBox.getCenter(new Vector3()),
          half:g.boundingBox.getSize(new Vector3()).multiplyScalar(0.5)};
        update(b);
        // Exclude floor trim, overhead decor and small props.
        if (center.y+b.h < 0.12 || center.y-b.h > 1.72 ||
            Math.max(b.w,b.d)<0.075 || b.h<0.006) return;
        this.boxes.push(b);
        moving.get(mesh)?.boxes.push(b);
      });
    }
  }

  sync(player) {
    for (const {node,boxes,pos,rot} of this.parts) {
      if (pos.equals(node.position) && rot.equals(node.quaternion)) continue;
      node.updateWorldMatrix(true,true);
      boxes.forEach(update);
      // Pause the moving part at its last clear pose until the player moves away.
      if (boxes.some(b => contact(player,b,false))) {
        node.position.copy(pos);
        node.quaternion.copy(rot);
        node.updateWorldMatrix(true,true);
        boxes.forEach(update);
      } else {
        pos.copy(node.position);
        rot.copy(node.quaternion);
      }
    }
  }

  clear(p) {
    return !this.boxes.some(b => contact(p,b,false));
  }

  clearPath(from, to) {
    const dx = to.x-from.x, dz = to.z-from.z;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx,dz)/0.04));
    for (let i=1; i<=steps; i++) {
      if (!this.clear({x:from.x+dx*i/steps, z:from.z+dz*i/steps})) return false;
    }
    return true;
  }

  landing(p) {
    if (this.clear(p)) return p;
    for (let i=1; i<=60; i++) {
      for (let j=0; j<64; j++) {
        const a = j*Math.PI/32;
        const q = {x:p.x+i*0.02*Math.cos(a), z:p.z+i*0.02*Math.sin(a)};
        if (this.clear(q)) return q;
      }
    }
    return p;
  }

  move(p,dx,dz) {
    const steps = Math.ceil(Math.hypot(dx,dz)/0.04);
    for (let i=0; i<steps; i++) {
      const x=p.x, z=p.z;
      p.x += dx/steps;
      p.z += dz/steps;
      for (let pass=0; pass<5; pass++) {
        let hit=false;
        for (const b of this.boxes) if (contact(p,b,true)) hit=true;
        if (!hit) break;
      }
      if (!this.clear(p)) {
        p.x=x;
        p.z=z;
        break;
      }
    }
  }
}
