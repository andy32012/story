'use strict';

// One in-browser inference session. This worker never sends text over the network.
let engine;
const f = n => new ort.Tensor('float32', Float32Array.of(n), [1]);
const i = (values, shape = [1]) => new ort.Tensor('int64', BigInt64Array.from(values, BigInt), shape);
self.onmessage = async ({data}) => {
  try {
    if (data.assets) {
      const {runtime, glue, wasm, model} = data.assets;
      importScripts(runtime);
      ort.env.wasm.numThreads = 1;
      const binary = URL.createObjectURL(wasm);
      ort.env.wasm.wasmPaths = { mjs: glue, wasm: binary };
      engine = await ort.InferenceSession.create(await model.arrayBuffer(), {executionProviders:['wasm']});
      URL.revokeObjectURL(binary);
      postMessage({ready:true});
      return;
    }
    const {ids, voice, duration, energy, variation} = data;
    const feeds = {x:i(ids,[1,ids.length]), x_length:i([ids.length]), sid:i([voice]),
      length_scale:f(duration), noise_scale:f(energy), noise_scale_w:f(variation)};
    const {y} = await engine.run(feeds);
    const raw = y.data;
    let peak = 0, power = 0;
    for (const v of raw) { peak = Math.max(peak, Math.abs(v)); power += v*v; }
    if (!Number.isFinite(peak) || peak < .00001) throw Error('Empty audio');
    const threshold = peak * .016;
    let start = 0, end = raw.length;
    while (start < end && Math.abs(raw[start]) < threshold) start++;
    while (end > start && Math.abs(raw[end-1]) < threshold) end--;
    const samples = raw.slice(Math.max(0,start-340), end+580);
    // Match voices before applying the director's volume envelope. Smooth splice edges.
    const gain = Math.min(.96/peak, .122/Math.sqrt(power/raw.length));
    for (let j=0;j<samples.length;j++) samples[j] *= gain*Math.min(1,j/60,(samples.length-1-j)/96);
    if (data.feel==='低語' || data.feel==='急喊') {
      let low=0, last=0, envelope=0;
      for(let j=0;j<samples.length;j++){
        const v=samples[j];
        low+=.38*(v-low);
        envelope+=.04*(Math.abs(v)-envelope);
        if(data.feel==='低語') {
          samples[j]=.55*v+.44*(v-low)+.15*(v-last)+.12*envelope*(Math.random()-.5);
        } else samples[j]=Math.tanh(1.28*v+.16*(v-low));
        last=v;
      }
    }
    postMessage({samples},[samples.buffer]);
  } catch (e) { postMessage({error:String(e)}); }
};
