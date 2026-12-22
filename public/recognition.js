function transcriber(ort) {
  'use strict';
  let front, model, vocabulary;
  const say = (type,extra={}) => self.postMessage({type,...extra});
  // No fetch, server fallback or browser speech service. All weights come from disk.
  async function load({wasm, mel, weights, tokens}) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmBinary = wasm;
    vocabulary = tokens;
    const opt = {executionProviders:['wasm'], graphOptimizationLevel:'all'};
    front = await ort.InferenceSession.create(mel,opt);
    model = await ort.InferenceSession.create(weights,opt);
    say('ready');
  }
  async function decode(samples){
    if (samples.length < 640) return '';
    const x = new ort.Tensor('float32',samples,[1,samples.length]);
    const n = new ort.Tensor('int64',BigInt64Array.of(BigInt(samples.length)),[1]);
    const f = await front.run({waveforms:x,waveform_lengths:n});
    const y = await model.run({features:f.features,feature_lengths:f.feature_lengths});
    const scores = y.log_probs.data;
    const L = Number(y.encoded_lengths.data[0]);
    let prev=-1,text='';
    for(let i=0;i<L;i++){
      const left = 146*i;
      let id=0;
      for(let j=1;j<146;j++)if(scores[left+j]>scores[left+id])id=j;
      if(id!==prev && id!==145)text+=vocabulary[id];
      prev=id;
    }
    for (const m of [x,n,...Object.values(f),...Object.values(y)])m.dispose();
    return text.trim();
  }
  // Choose a quiet boundary when a file exceeds the model's 30-second limit.
  const second=16000;
  function splitPoint(x,from,to) {
    let best=Infinity, cut=to;
    for(let i=from;i<=to-1600;i+=320) {
      let power=0;
      for(let j=i;j<i+1600;j++)power+=x[j]*x[j];
      if(power<=best){best=power;cut=i+800;}
    }
    return cut;
  }
  // For long recordings prefer a sentence boundary over the absolute quietest 100 ms.
  function fileBoundary(data,pos){
    const max=Math.min(data.length-pos,26*second);
    let elapsed=0,quiet=0;
    for(let i=0;i+320<=max;i+=320){
      let power=0;
      for(let j=pos+i;j<pos+i+320;j++)power+=data[j]*data[j];
      if(power/320 > .0015*.0015){elapsed+=320;quiet=0;}
      else if(elapsed>second*.35)quiet+=320;
      if(quiet>=second*1.35 && i>second*3 && data.length-pos-i>second*.8)
        return pos+i+320-Math.floor(quiet/2);
    }
    return data.length-pos<=28*second?data.length:
      pos+splitPoint(data.subarray(pos),18*second,26*second);
  }
  async function file(data){
    let pos=0;
    while(pos<data.length){
      const end=data.length<=28*second?data.length:fileBoundary(data,pos);
      const section=data.slice(pos,end);
      const text=section.some(v=>Math.abs(v)>.0001)?await decode(section):'';
      pos=end;
      say('final',{text,percent:Math.round(100*pos/data.length)});
    }
    say('done');
  }
  // Re-evaluate the open phrase while the person speaks. A pause commits it once.
  let buffer,used,lastPartial,tail,active,voiced,pre,preSize,ambient,stamp;
  function reset(){
    buffer=new Float32Array(19*second);
    pre=new Float32Array(13600);
    used=lastPartial=voiced=preSize=tail=stamp=0;
    active=false;
    ambient=.0007;
  }
  function keep(xs){
    const shift=Math.max(0,preSize+xs.length-pre.length);
    if(shift)pre.copyWithin(0,shift,preSize);
    preSize-=shift;pre.set(xs,preSize);preSize+=xs.length;
  }
  async function commit(end=used) {
    const txt = voiced>=.08*second ? await decode(buffer.subarray(0,end)) : '';
    say('final',{text:txt});
    used-=end;
    if(used)buffer.copyWithin(0,end,end+used);
    tail=0;lastPartial=0;stamp=0;preSize=0;
    active=used>0;voiced=active ? .1*second : 0;
  }
  async function push(pcm, sent) {
    for(let i=0;i<pcm.length;i+=320){
      const block=pcm.subarray(i,i+320);
      let energy=0;
      for(const v of block)energy+=v*v;
      const rms=Math.sqrt(energy/block.length);
      const speech=rms>Math.min(.014,Math.max(.002,ambient*3.1));
      if(!active && !speech){ambient=ambient*.975+rms*.025;keep(block);continue;}
      if(!active){buffer.set(pre.subarray(0,preSize));used=preSize;active=true;}
      buffer.set(block,used);used+=block.length;
      if(speech){tail=0;voiced+=block.length;} else tail+=block.length;
      // Do not treat an isolated click or a breath as a separate sentence.
      const endPause = voiced < .34*second ? 2.2 : .95;
      if(tail>=endPause*second && used>=1.15*second) await commit();
      else if(used>=17*second)await commit(splitPoint(buffer,12*second,used));
    }
    if(!active || voiced<.29*second || tail>5000)return;
    const interval=lastPartial?Math.max(second*1.25,used*.23):second*.85;
    if(used-lastPartial<interval || (sent && Date.now()-sent>550))return;
    if(stamp && performance.now()-stamp<350)return;
    const text=await decode(buffer.subarray(0,used));
    stamp=performance.now();
    lastPartial=used;
    if(text)say('draft',{text});
  }
  let chain=Promise.resolve();
  self.onmessage=({data})=>{
    chain=chain.then(async()=>{
      switch(data.type) {
        case 'init':await load(data);break;
        case 'file':await file(data.pcm);break;
        case 'begin':reset();break;
        case 'pcm':await push(data.pcm,data.sent);break;
        case 'stop':if(active)await commit();say('done');break;
      }
    }).catch(e=>{say('error',{message:String(e).slice(0,280)});self.close();});
  };
}
