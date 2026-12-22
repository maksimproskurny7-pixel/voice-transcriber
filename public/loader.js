// Only static model blocks are downloaded. The recognition worker never receives a network URL for audio.
async function openModel(progress){
  if(!window.WebAssembly||!window.Worker||!window.crypto?.subtle)throw Error('unsupported');
  const {sizes,parts,tokens,worker}=runtime;
  const total=Object.values(sizes).reduce((a,b)=>a+b,0);
  const bytes={};
  for(const key in sizes)bytes[key]=new Uint8Array(sizes[key]);
  let store=null, loaded=0, cursor=0, stopped=false, cached=true;
  try{store=await caches.open('gigaam-parts-v1')}catch{cached=false}

  async function verified(response,length,sha){
    if(!response?.ok)return null;
    const block=await response.arrayBuffer();
    if(block.byteLength!==length)return null;
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',block));
    return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')===sha?block:null;
  }

  async function loadPart([key,offset,length,sha]){
    const path='/models/'+sha+'.bin';
    let block;
    if(store){
      try{block=await verified(await store.match(path),length,sha)}catch{}
    }
    if(!block){
      progress(loaded,total,true);
      for(let attempt=0;attempt<3;attempt++){
        const ctl=new AbortController();
        const timer=setTimeout(()=>ctl.abort(),120000);
        try{
          const r=await fetch(path,{signal:ctl.signal,cache:attempt?'reload':'default',credentials:'omit'});
          block=await verified(r,length,sha);
          if(block)break;
        }catch{}finally{clearTimeout(timer)}
        if(!navigator.onLine || stopped)break;
        if(attempt<2)await new Promise(ok=>setTimeout(ok,600*(attempt+1)));
      }
      if(!block)throw Error('network');
      if(store)try{await store.put(path,new Response(block))}catch{cached=false;store=null}
    }
    bytes[key].set(new Uint8Array(block),offset);
    loaded+=length;
    progress(loaded,total,false);
  }

  async function queue(){
    while(!stopped && cursor<parts.length)await loadPart(parts[cursor++]);
  }
  try{await Promise.all([queue(),queue(),queue(),queue()])}
  catch(e){stopped=true;throw e}
  const engine=new Worker(worker);
  await new Promise((ok,fail)=>{
    const timer=setTimeout(()=>failed(Error('timeout')),120000);
    function failed(err){clearTimeout(timer);engine.terminate();fail(err)}
    engine.onerror=ev=>failed(Error(ev.message||'worker'));
    engine.onmessage=e=>{
      if(e.data.type==='error')return failed(Error(e.data.message));
      if(e.data.type==='ready'){clearTimeout(timer);ok()}
    };
    engine.postMessage({type:'init',tokens,...bytes},Object.values(bytes).map(v=>v.buffer));
  });
  return {engine,cached};
}
