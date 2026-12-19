// A fake Web Audio context for Node tests of src/audio. It produces no sound; it checks every call the audio code
// makes the way a browser would reject it (non-finite values, negative times, an exponential ramp to zero, a
// connection to something that is not a node or a parameter) and records what was scheduled.

import assert from 'node:assert/strict';

/** Recording AudioParam. */
export class FakeParam {
  constructor(value, owner, name) {
    this.value = value;
    this.owner = owner;
    this.name = name;
    this.automationRate = 'a-rate';
    this.events = [];
  }

  _add(kind, v, t, extra) {
    assert.ok(Number.isFinite(v), `${this.owner}.${this.name} ${kind}: value ${v}`);
    assert.ok(Number.isFinite(t) && t >= 0, `${this.owner}.${this.name} ${kind}: time ${t}`);
    this.events.push({ kind, v, t, extra });
    this.owner.ctx.calls++;
    return this;
  }

  setValueAtTime(v, t) {
    return this._add('set', v, t);
  }

  linearRampToValueAtTime(v, t) {
    return this._add('lin', v, t);
  }

  exponentialRampToValueAtTime(v, t) {
    assert.ok(v !== 0, `${this.owner}.${this.name}: exponential ramp to zero`);
    const prev = this.events.length ? this.events[this.events.length - 1].v : this.value;
    assert.ok(prev * v > 0, `${this.owner}.${this.name}: exponential ramp from ${prev} to ${v}`);
    return this._add('exp', v, t);
  }

  setTargetAtTime(v, t, tau) {
    assert.ok(Number.isFinite(tau) && tau > 0, `${this.owner}.${this.name}: time constant ${tau}`);
    return this._add('target', v, t, tau);
  }

  cancelScheduledValues(t) {
    assert.ok(Number.isFinite(t) && t >= 0, `${this.owner}.${this.name}: cancel at ${t}`);
    this.events = this.events.filter((e) => e.t < t);
    return this;
  }
}

class FakeNode {
  constructor(ctx, kind, params) {
    this.ctx = ctx;
    this.kind = kind;
    this.outputs = [];
    this.connected = 0;
    this.toString = () => kind;
    for (const k of Object.keys(params || {})) this[k] = new FakeParam(params[k], this, k);
    ctx.nodes.push(this);
    ctx.created[kind] = (ctx.created[kind] || 0) + 1;
  }

  connect(dest) {
    assert.ok(dest instanceof FakeNode || dest instanceof FakeParam, `${this.kind}.connect(${dest})`);
    this.outputs.push(dest);
    return dest;
  }

  disconnect() {
    this.outputs.length = 0;
  }

  start(t = 0, offset = 0) {
    assert.ok(Number.isFinite(t) && t >= 0, `${this.kind}.start(${t})`);
    assert.ok(Number.isFinite(offset) && offset >= 0, `${this.kind}.start offset ${offset}`);
    assert.ok(!this.started, `${this.kind} started twice`);
    if (this.kind === 'bufferSource') assert.ok(this.buffer, 'buffer source started without a buffer');
    this.started = true;
    this.startTime = t;
  }

  stop(t = 0) {
    assert.ok(Number.isFinite(t) && t >= 0, `${this.kind}.stop(${t})`);
    assert.ok(this.started, `${this.kind} stopped before it was started`);
    this.stopTime = t;
  }
}

/**
 * Create the fake context.
 * @param {{ sampleRate?: number, offline?: boolean }} [o]
 * @returns {object}
 */
export function createFakeContext(o = {}) {
  const ctx = { currentTime: 0, sampleRate: o.sampleRate || 44100, state: 'running', nodes: [], created: {}, calls: 0 };
  ctx.destination = new FakeNode(ctx, 'destination');
  ctx.createGain = () => new FakeNode(ctx, 'gain', { gain: 1 });
  ctx.createOscillator = () => Object.assign(new FakeNode(ctx, 'oscillator', { frequency: 440, detune: 0 }), { type: 'sine' });
  ctx.createBiquadFilter = () => Object.assign(new FakeNode(ctx, 'biquad', { frequency: 350, Q: 1, gain: 0, detune: 0 }), { type: 'lowpass' });
  ctx.createBufferSource = () => Object.assign(new FakeNode(ctx, 'bufferSource', { playbackRate: 1, detune: 0 }), { buffer: null, loop: false });
  ctx.createDelay = (max = 1) => Object.assign(new FakeNode(ctx, 'delay', { delayTime: 0 }), { max });
  ctx.createStereoPanner = () => new FakeNode(ctx, 'panner', { pan: 0 });
  ctx.createWaveShaper = () => Object.assign(new FakeNode(ctx, 'shaper'), { curve: null });
  ctx.createChannelMerger = () => new FakeNode(ctx, 'merger');
  ctx.createChannelSplitter = () => new FakeNode(ctx, 'splitter');
  ctx.createBuffer = (channels, length, sampleRate) => {
    assert.ok(channels >= 1 && length >= 1 && sampleRate > 0, 'createBuffer arguments');
    const data = [];
    for (let i = 0; i < channels; i++) data.push(new Float32Array(length));
    return { length, sampleRate, numberOfChannels: channels, duration: length / sampleRate, getChannelData: (c) => data[c] };
  };
  if (o.offline !== false) ctx.startRendering = () => Promise.resolve(null);
  ctx.suspend = () => Promise.resolve();
  ctx.resume = () => Promise.resolve();
  return ctx;
}
