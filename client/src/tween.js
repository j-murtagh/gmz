// Lightweight tween engine — nothing ever snaps
export const Easing = {
  linear:    t => t,
  easeOut:   t => 1 - Math.pow(1 - t, 3),
  easeIn:    t => t * t * t,
  easeInOut: t => t < 0.5 ? 4*t*t*t : 1 - Math.pow(-2*t+2, 3)/2,
  bounce:    t => {
    const n1 = 7.5625, d1 = 2.75;
    if (t < 1/d1) return n1*t*t;
    if (t < 2/d1) { t -= 1.5/d1; return n1*t*t + 0.75; }
    if (t < 2.5/d1) { t -= 2.25/d1; return n1*t*t + 0.9375; }
    t -= 2.625/d1; return n1*t*t + 0.984375;
  },
  elastic: t => {
    if (t === 0 || t === 1) return t;
    return -Math.pow(2, 10*t-10) * Math.sin((t*10-10.75) * (2*Math.PI) / 3);
  },
};

const activeTweens = [];

export function tween(from, to, durationMs, onUpdate, easing = Easing.easeOut, onComplete = null) {
  const start = performance.now();
  const obj = {
    from, to, durationMs, onUpdate, easing, onComplete,
    start, done: false, id: Math.random(),
  };
  activeTweens.push(obj);
  return {
    stop: () => { obj.done = true; },
    id: obj.id,
  };
}

export function tweenObject(target, props, durationMs, easing = Easing.easeOut, onComplete = null) {
  const from = {};
  for (const k of Object.keys(props)) from[k] = target[k];
  return tween(0, 1, durationMs, t => {
    for (const k of Object.keys(props)) {
      target[k] = from[k] + (props[k] - from[k]) * t;
    }
  }, easing, onComplete);
}

export function tweenVec3(vec, target, durationMs, easing = Easing.easeOut, onComplete = null) {
  const from = { x: vec.x, y: vec.y, z: vec.z };
  return tween(0, 1, durationMs, t => {
    vec.x = from.x + (target.x - from.x) * t;
    vec.y = from.y + (target.y - from.y) * t;
    vec.z = from.z + (target.z - from.z) * t;
  }, easing, onComplete);
}

export function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function tickTweens(now = performance.now()) {
  for (let i = activeTweens.length - 1; i >= 0; i--) {
    const t = activeTweens[i];
    if (t.done) { activeTweens.splice(i, 1); continue; }
    const elapsed = now - t.start;
    const progress = Math.min(elapsed / t.durationMs, 1);
    const eased = t.easing(progress);
    const val = t.from + (t.to - t.from) * eased;
    try { t.onUpdate(val, eased); } catch { }
    if (progress >= 1) {
      t.done = true;
      activeTweens.splice(i, 1);
      try { t.onComplete?.(); } catch { }
    }
  }
}

export function cancelAllTweens() {
  activeTweens.length = 0;
}

// Sequence helper
export function sequence(...fns) {
  let p = Promise.resolve();
  for (const fn of fns) p = p.then(fn);
  return p;
}

// spring physics helper (used for camera inertia)
export class Spring {
  constructor(stiffness = 0.15, damping = 0.75) {
    this.stiffness = stiffness;
    this.damping = damping;
    this.value = 0;
    this.target = 0;
    this.velocity = 0;
  }
  update(dt = 1) {
    const force = (this.target - this.value) * this.stiffness;
    this.velocity = (this.velocity + force) * this.damping;
    this.value += this.velocity;
    return this.value;
  }
  get settled() { return Math.abs(this.velocity) < 0.0001 && Math.abs(this.target - this.value) < 0.0001; }
}
