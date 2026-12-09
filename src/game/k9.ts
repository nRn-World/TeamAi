// K9 unit "VARG" — Quaternius "Ultimate Animated Animal Pack" Husky (CC0 1.0).
// The model is a working-dog silhouette with idle, walk, gallop and attack clips; the game adds a blue harness LED.
// See public/models/k9/LICENSE.txt and Settings -> Credits.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as skeletonClone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { loadGltfWithRetry } from './loader';
import type { K9Unit } from '../sim/sim';

const HEIGHT = 0.72; // metres at the ears, next to the 1.8 m operators
let template: THREE.Object3D | null = null;
let clips: THREE.AnimationClip[] = [];
let k9Ready = false;
let ledTexture: THREE.Texture | null = null;

function makeLedTexture() {
  if (ledTexture) return ledTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 1, 32, 32, 32);
  gr.addColorStop(0, 'rgba(205,232,255,1)');
  gr.addColorStop(0.28, 'rgba(70,145,255,0.72)');
  gr.addColorStop(1, 'rgba(10,30,80,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  ledTexture = new THREE.CanvasTexture(c);
  ledTexture.colorSpace = THREE.SRGBColorSpace;
  return ledTexture;
}

/** Loads the Husky once; safe to call from the menu and again from a mission. */
let loading: Promise<boolean> | null = null;
export function loadK9(base = './models/k9/'): Promise<boolean> {
  return loading ?? (loading = loadK9Once(base));
}
async function loadK9Once(base: string): Promise<boolean> {
  if (k9Ready && template) return true;
  try {
    const gltf = await loadGltfWithRetry(new GLTFLoader(), base + 'husky.glb', 2, 400);
    const src = gltf.scene;
    src.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(src);
    const h = Math.max(1e-3, box.max.y - box.min.y), k = HEIGHT / h;
    src.scale.setScalar(k);
    src.position.set(-(box.min.x + box.max.x) * 0.5 * k, -box.min.y * k, -(box.min.z + box.max.z) * 0.5 * k);
    src.traverse((o: any) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (!m) continue;
        m.envMapIntensity = 0.6;
        if ('roughness' in m) m.roughness = 0.92;
        if ('metalness' in m) m.metalness = 0;
      }
    });
    // The pack exports the Husky facing -Z, which is already the game's forward axis; the model
    // is only centred and scaled here. (Checked against the rendered model in the model test page.)
    const inner = new THREE.Group();
    inner.add(src);
    template = inner;
    clips = gltf.animations;
    k9Ready = clips.length > 0;
  } catch { k9Ready = false; }
  return k9Ready;
}

export interface K9Rig {
  obj: THREE.Group;
  mixer: THREE.AnimationMixer;
  play: (name: string, fade?: number, speed?: number) => void;
}

function clipFor(name: string) {
  const want = name.toLowerCase();
  return clips.find(c => c.name.toLowerCase().endsWith('|' + want))
    ?? clips.find(c => c.name.toLowerCase().endsWith(want))
    ?? clips.find(c => c.name.toLowerCase().includes(want))
    ?? clips[0];
}

/** A skinned clone of the dog with the pack's animations. */
export function createK9(): K9Rig | null {
  if (!template) return null;
  const obj = skeletonClone(template) as THREE.Group;
  obj.traverse((o: any) => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
  const mixer = new THREE.AnimationMixer(obj);
  const actions = new Map<string, THREE.AnimationAction>();
  const play = (name: string, fade = 0.2, speed = 1) => {
    const clip = clipFor(name);
    if (!clip) return;
    let next = actions.get(clip.uuid);
    if (!next) { next = mixer.clipAction(clip); actions.set(clip.uuid, next); }
    if (obj.userData.k9Clip === clip.uuid) { next.timeScale = speed; return; }
    const prevId = obj.userData.k9Clip as string | undefined;
    const prev = prevId ? [...actions].find(([id]) => id === prevId)?.[1] : undefined;
    next.reset();
    next.setLoop(THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = false;
    next.setEffectiveWeight(1);
    next.timeScale = speed;
    if (prev && fade > 0) next.crossFadeFrom(prev, fade, false); else prev?.stop();
    next.play();
    obj.userData.k9Clip = clip.uuid;
  };
  const rig: K9Rig = { obj, mixer, play };
  play('Idle', 0);
  return rig;
}

/** The dog in the 3D world: follows the simulation's K9Unit and selects the right clip. */
export class K9View {
  root = new THREE.Group();
  ready = false;
  private rig: K9Rig | null = null;
  private led: THREE.Sprite | null = null;
  private biteT = 0;

  constructor() {
    const rig = createK9();
    if (!rig) return;
    this.rig = rig;
    this.root.add(rig.obj);
    const mat = new THREE.SpriteMaterial({ map: makeLedTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 });
    this.led = new THREE.Sprite(mat);
    this.led.position.set(0, 0.46, 0.05);
    this.led.scale.setScalar(0.26);
    this.root.add(this.led);
    this.ready = true;
  }

  /** One-shot attack clip when the dog takes a suspect down. */
  bite() { this.biteT = 1.05; }

  update(dt: number, k: K9Unit, floorY: number) {
    if (!this.ready || !this.rig) return;
    this.root.position.set(k.x, floorY, k.z);
    this.root.rotation.y = k.yaw;
    this.biteT = Math.max(0, this.biteT - dt);
    if (this.biteT > 0) this.rig.play('Attack', 0.07, 1.15);
    else if (k.speed > 3.1) this.rig.play('Gallop', 0.16, Math.max(0.75, Math.min(1.5, k.speed / 4.4)));
    else if (k.speed > 0.2) this.rig.play('Walk', 0.16, 1.1);
    else this.rig.play('Idle_2', 0.3, 1);
    if (this.led) {
      const pulse = 0.55 + Math.sin(performance.now() * 0.006) * 0.22;
      (this.led.material as THREE.SpriteMaterial).opacity = k.mode === 'attack' ? 1 : pulse;
    }
    this.rig.mixer.update(dt);
  }

  dispose() {
    this.root.removeFromParent();
    this.rig?.mixer.stopAllAction();
  }
}
