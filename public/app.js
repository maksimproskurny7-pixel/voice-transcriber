'use strict';
(()=>{
 // Apply the stored palette in the head so a dark page never flashes white.
 const root=document.documentElement;
 const themeKey='vt-theme';
 const systemDark=matchMedia('(prefers-color-scheme: dark)');
 const reduced=matchMedia('(prefers-reduced-motion: reduce)');
 const valid=value=>['light','dark','mint','sunset','system'].includes(value)?value:'light';
 let choice='light';
 try{choice=valid(localStorage.getItem(themeKey))}catch{}
 function applyPalette(){
   root.dataset.theme=choice==='system'?(systemDark.matches?'dark':'light'):choice;
 }
 applyPalette();

 document.addEventListener('DOMContentLoaded',()=>{
 const $=id=>document.getElementById(id);
 const field=$('text'), mic=$('record'), picker=$('audio'), storeKey='vt-transcript-v1';
 const tokens=t=>t.toLowerCase().replace(/ё/g,'е').match(/[а-яa-z0-9]+/g)||[];
 const plural=(n,a,b,c)=>n%100>=11&&n%100<=14?c:n%10===1?a:n%10>=2&&n%10<=4?b:c;
 const words=n=>n+' '+plural(n,'слово','слова','слов');
 const clean=t=>t.trim().length>0;
 let mode='loading',engine,stream,context,source,proc,committed='',undo='',noticeTimer,scoreTimer;
 let lastSaved, atStart='', heard=false;
 const levels=new Float32Array(180);

 const canvas=$('wave'), brush=canvas.getContext('2d');
 const toggle=$('themeToggle'), menu=$('themeMenu');
 const options=Array.from(menu.querySelectorAll('button'));
 const paletteMeta=document.querySelector('meta[name="theme-color"]');
 let waveColors=[],frame=0,lastPaint=0;
 const painted=new Float32Array(levels.length);

 function syncTheme(){
   applyPalette();
   for(const option of options){
     const isCurrent=option.dataset.choice===choice;
     option.setAttribute('aria-pressed',String(isCurrent));
     if(isCurrent)toggle.title='Фон · '+option.textContent.trim();
   }
   const colors=getComputedStyle(root);
   waveColors=['--wave-left','--wave-middle','--wave-right'].map(name=>colors.getPropertyValue(name).trim());
   paletteMeta.content=colors.getPropertyValue('--page').trim();
   draw();
 }
 function closeMenu(focus=false){
   menu.hidden=true;
   toggle.setAttribute('aria-expanded','false');
   if(focus)toggle.focus({preventScroll:true});
 }
 function openMenu(){
   toggle.setAttribute('aria-expanded','true');
   menu.hidden=false;
   menu.querySelector('[aria-pressed="true"]').focus({preventScroll:true});
 }
 toggle.onclick=()=>menu.hidden?openMenu():closeMenu(true);
 toggle.addEventListener('keydown',e=>{
   if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();openMenu()}
 });
 for(const option of options)option.onclick=()=>{
   choice=option.dataset.choice;
   syncTheme();
   closeMenu(true);
   try{localStorage.setItem(themeKey,choice)}
   catch{report('Браузер разрешает сменить фон только до закрытия страницы.')}
 };
 menu.addEventListener('keydown',e=>{
   const index=options.indexOf(e.target), n=options.length;
   const dest={ArrowDown:(index+1)%n,ArrowUp:(index+n-1)%n,Home:0,End:n-1}[e.key];
   if(Number.isInteger(dest)){e.preventDefault();options[dest].focus()}
 });
 document.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&!menu.hidden){e.preventDefault();closeMenu(true)}
 });
 function dismiss(e){
   if(!menu.hidden&&!toggle.parentElement.contains(e.target))closeMenu();
 }
 document.addEventListener('pointerdown',dismiss);
 document.addEventListener('focusin',dismiss);
 window.addEventListener('storage',e=>{
   if(e.key===themeKey){choice=valid(e.newValue);syncTheme()}
 });
 function observeMedia(query,onChange){
   if(query.addEventListener)query.addEventListener('change',onChange);
   else query.addListener(onChange);
 }
 observeMedia(systemDark,()=>{if(choice==='system')syncTheme()});
 observeMedia(reduced,()=>draw());
 syncTheme();

 // Coalesce audio callbacks into a single frame and stop drawing when the bars settle.
 function draw(){
   if(!frame&&!document.hidden)frame=requestAnimationFrame(paintWave);
 }
 function paintWave(now){
   frame=0;
   const w=canvas.clientWidth,h=canvas.clientHeight,r=Math.min(devicePixelRatio||1,2);
   if(w<12||!h||document.hidden)return;
   if(canvas.width!==Math.round(w*r)||canvas.height!==Math.round(h*r)){
     canvas.width=Math.round(w*r);canvas.height=Math.round(h*r);
   }
   const dt=Math.max(1,Math.min(34,now-lastPaint));
   lastPaint=now;
   const rate=mode==='recording'?42:92;
   const fade=reduced.matches?1:1-Math.exp(-dt/rate);
   const count=Math.min(painted.length,Math.floor(w/6));
   brush.setTransform(r,0,0,r,0,0);brush.clearRect(0,0,w,h);
   const grad=brush.createLinearGradient(0,0,w,0);
   grad.addColorStop(0,waveColors[0]);grad.addColorStop(.52,waveColors[1]);grad.addColorStop(1,waveColors[2]);
   brush.strokeStyle=grad;brush.lineWidth=3;brush.lineCap='round';
   brush.beginPath();
   let changing=false;
   for(let i=0;i<count;i++){
     const x=(i+.5)*w/count, u=i/count;
     const target=mode==='recording'?levels[levels.length-count+i]:
       (.14+.2*Math.abs(Math.cos(i*8.34))+.61*Math.pow(Math.sin(4*Math.PI*u),4))*(.33+.67*Math.abs(Math.sin(i*17.134+.6)))*Math.pow(Math.sin(u*Math.PI),.68);
     const delta=target-painted[i];
     if(fade<1 && Math.abs(delta)>.003){
       painted[i]+=delta*fade;
       changing=true;
     }else painted[i]=target;
     const len=.9+(h/2-4)*painted[i];
     brush.moveTo(x,h/2-len);brush.lineTo(x,h/2+len);
   }
   brush.stroke();
   if(changing)draw();
 }
 window.addEventListener('resize',draw);
 document.addEventListener('visibilitychange',()=>{
   if(!document.hidden)draw();
   else if(frame){cancelAnimationFrame(frame);frame=0}
 });
 function report(msg,isError=false,retry=false){
   clearTimeout(noticeTimer);
   $('notice').classList.toggle('error',isError);
   $('notice').hidden=!msg;$('message').textContent=msg;$('retry').hidden=!retry;
   if(msg&&!isError)noticeTimer=setTimeout(()=>{$('notice').hidden=true},4200);
 }
 function compare(){
   clearTimeout(scoreTimer);
   if(!$('compare').open)return;
   const a=tokens($('reference').value),b=tokens(field.value);
   const output=$('score');
   if(!a.length||!b.length){output.textContent='';return}
   if(a.length*b.length>6000000||a.length+b.length>12000){output.textContent='Для сравнения выберите более короткий отрывок.';return}
   let prev=Uint32Array.from({length:b.length+1},(_,i)=>i), next=new Uint32Array(prev.length);
   for(let i=1;i<=a.length;i++){
     next[0]=i;
     for(let j=1;j<=b.length;j++)next[j]=Math.min(prev[j]+1,next[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
     [prev,next]=[next,prev];
   }
   const n=prev[b.length],pct=(100*n/a.length).toLocaleString('ru-RU',{maximumFractionDigits:2});
   output.textContent= n===0 ? 'Все слова совпали · '+words(a.length) :
     n+' '+plural(n,'ошибка','ошибки','ошибок')+' на '+words(a.length)+' оригинала · WER '+pct+' %';
 }
 function refresh(){
   const edit=mode==='ready'||mode==='failed'||mode==='loading', value=field.value;
   field.readOnly=!edit;
   $('count').textContent=words(tokens(value).length);
   $('copy').disabled=$('download').disabled=!clean(value);
   $('clear').disabled=!edit||!value;
   $('undo').hidden=!edit||!undo;
   if(value!==lastSaved){
     try {
       if(value)localStorage.setItem(storeKey,JSON.stringify({text:value,liveText:''}));
       else localStorage.removeItem(storeKey);
       $('storage').textContent=value?'Сохранено в браузере':'';
     }catch(e){$('storage').textContent='Автосохранение недоступно'}
     lastSaved=value;
   }
   clearTimeout(scoreTimer);scoreTimer=setTimeout(compare,120);
 }
 function state(to,msg){
   mode=to;document.body.dataset.mode=to;$('status').textContent=msg;
   const on=mode==='recording';
   mic.disabled=!on&&mode!=='ready';$('open').disabled=mode!=='ready';
   $('recName').textContent=on?'Остановить':'Начать запись';
   $('recIcon').setAttribute('href',on?'#i-stop':'#i-mic');
   refresh();draw();
 }
 function display(extra){
   const scroll=field.scrollTop+field.clientHeight>=field.scrollHeight-60;
   field.value=committed+(committed&&!/\s$/.test(committed)&&extra?' ':'')+extra;
   if(scroll)field.scrollTop=field.scrollHeight;
   refresh();
 }
 function ready(){state('ready','Готово к записи')}
 function begin(){
   report('');atStart=committed=field.value;undo='';heard=false;
 }
 function release(){
   if(proc){if(proc.port){proc.port.close()}else proc.onaudioprocess=null;proc.disconnect();proc=null}
   if(source){source.disconnect();source=null}
   if(stream){for(const tr of stream.getTracks()){tr.onended=null;tr.stop()}stream=null}
   if(context){context.close().catch(()=>{});context=null}
 }
 function failed(e){
   console.warn('Модель',String(e).slice(0,220));
   release();
   if(engine){engine.terminate();engine=null}
   state('failed','Модель не запустилась');
   $('loading').hidden=true;
   const msg=e.message==='network'?
     'Не удалось загрузить модель. Проверьте подключение и повторите попытку. Сохранённые части останутся в браузере.':
     e.message==='unsupported'?'Для этой модели нужен современный браузер с поддержкой WebAssembly и защищённое соединение.':
     'Не удалось запустить модель. Попробуйте закрыть лишние вкладки и повторить запуск в обновлённом браузере на компьютере.';
   report(msg,true,true);
 }
 function receive({data:m}){
   if(m.type==='error'){failed(Error(m.message));return}
   if(m.type==='final'||m.type==='draft'){
     display(m.text||'');
     if(m.type==='final'){
       committed=field.value;
       if(m.text)heard=true;
       if(m.percent)$('status').textContent='Распознавание аудио · '+m.percent+' %';
     }
   }else if(m.type==='done'){
     ready();
     if(!heard)report('Речь не обнаружена. Проверьте громкость и источник звука.',true);
     else if(atStart)report('Новая расшифровка добавлена в конец текста.');
   }
 }
 async function startEngine(){
   state('loading','Подготовка модели…');report('');
   try {
     const toMB=n=>Math.round(n/1000000);
     let downloading=false;
     const result=await openModel((n,total,download)=>{
       if(mode!=='loading')return;
       downloading=downloading||download;
       $('progress').value=n/total;
       $('status').textContent=n===total?'Запуск модели…':(downloading?'Загрузка модели':'Чтение модели')+' · '+Math.floor(100*n/total)+' %';
       $('loadHint').textContent=n===total?'Модель загружена. Готовлю распознавание…':
         toMB(n)+' из '+toMB(total)+' МБ. '+(downloading?'Оставьте страницу открытой до завершения загрузки.':'Проверяю сохранённые файлы.');
     });
     engine=result.engine;
     $('loading').hidden=true;
     if(result.cached && 'serviceWorker' in navigator){
       navigator.serviceWorker.ready.then(()=>{$('offline').textContent='Доступно без интернета.'}).catch(()=>{});
     }else if(!result.cached)$('offline').textContent='Браузер ограничил сохранение модели.';
     engine.onmessage=receive;
     engine.onerror=e=>failed(Error(e.message||'worker'));
     ready();
   }catch(err){failed(err)}
 }
 $('retry').onclick=()=>location.reload();
 // Keep the fractional part of a 16 kHz sample between callbacks.
 function sampler(rate){
   let sum=0,weight=0;
   const ratio=rate/16000;
   return input=>{
     const out=new Float32Array(Math.ceil(input.length/ratio)+2);
     let n=0;
     for(const v of input){
       let rest=1;
       while(rest>1e-8){
         const take=Math.min(rest,ratio-weight);
         sum+=v*take;weight+=take;rest-=take;
         if(weight>=ratio-1e-8){out[n++]=sum/ratio;sum=weight=0}
       }
     }
     return out.subarray(0,n);
   };
 }
 // The audio thread sends 2048 samples per message and never echoes the mic.
 async function audioNode(ctx,accept){
   if(ctx.audioWorklet && window.AudioWorkletNode){
     const module=`
       class VoiceInput extends AudioWorkletProcessor{
         constructor(){super();this.b=new Float32Array(2048);this.n=0}
         process(inputs){
           const data=inputs[0][0];
           if(!data)return true;
           for(let i=0;i<data.length;i++){
             this.b[this.n++]=data[i];
             if(this.n===this.b.length){
               this.port.postMessage(this.b,[this.b.buffer]);
               this.n=0;this.b=new Float32Array(2048);
             }
           }
           return true;
         }
       }
       registerProcessor('voice-input',VoiceInput);`;
     const url=URL.createObjectURL(new Blob([module],{type:'text/javascript'}));
     try{
       await ctx.audioWorklet.addModule(url);
       const node=new AudioWorkletNode(ctx,'voice-input',{channelCount:1,channelCountMode:'explicit'});
       node.port.onmessage=e=>accept(e.data);
       return node;
     }catch(e){ /* Older file URL handlers may not support module workers. */ }
     finally{URL.revokeObjectURL(url)}
   }
   const node=ctx.createScriptProcessor(4096,1,1);
   node.onaudioprocess=e=>accept(e.inputBuffer.getChannelData(0));
   return node;
 }
 async function record(){
   if(mode!=='ready')return;
   if(!navigator.mediaDevices?.getUserMedia){
     report('Браузер ограничил доступ к микрофону. Проверьте разрешения сайта или откройте аудиофайл.',true);return;
   }
   begin();state('asking','Разрешите доступ к микрофону');
   try{
     const Audio=window.AudioContext||window.webkitAudioContext;
     context=new Audio({latencyHint:'interactive'});
     const resumed=context.resume().catch(()=>{});
     stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,autoGainControl:true,noiseSuppression:true,echoCancellation:false},video:false});
     await resumed;
     if(context.state!=='running')throw Error('audio');
     source=context.createMediaStreamSource(stream);
     const resample=sampler(context.sampleRate);
     levels.fill(0);
     const onSound=input=>{
       if(mode!=='recording')return;
       const pcm=resample(input);
       for(let j=0;j<pcm.length;j+=400){
         let s=0;const end=Math.min(pcm.length,j+400);
         for(let k=j;k<end;k++)s+=pcm[k]*pcm[k];
         levels.copyWithin(0,1);
         levels[levels.length-1]=Math.min(1,Math.sqrt(Math.sqrt(s/(end-j))*4));
       }
       draw();
       engine.postMessage({type:'pcm',pcm,sent:Date.now()},[pcm.buffer]);
     };
     proc=await audioNode(context,onSound);
     stream.getAudioTracks()[0].onended=stop;
     engine.postMessage({type:'begin'});
     state('recording','Слушаю · слова могут уточняться');
     source.connect(proc);proc.connect(context.destination);
   }catch(err){
     release();ready();
     report(err.name==='NotAllowedError'?'Разрешите доступ к микрофону в браузере и настройках системы. Можно также открыть аудиофайл.':
      'Микрофон недоступен. Проверьте устройство ввода или откройте аудиофайл.',true);
   }
 }
 function stop(){
   if(mode!=='recording')return;
   state('finishing','Уточняю последние слова…');release();
   engine.postMessage({type:'stop'});
 }
 mic.onclick=()=>mode==='recording'?stop():record();
 window.addEventListener('pagehide',release);
 $('open').onclick=()=>picker.click();
 picker.onchange=async()=>{
   const file=picker.files[0];picker.value='';
   if(!file||mode!=='ready')return;
   begin();state('reading','Читаю аудиофайл…');
   try{
     const Offline=window.OfflineAudioContext||window.webkitOfflineAudioContext;
     const reader=new Offline(1,1,16000);
     const sound=await reader.decodeAudioData(await file.arrayBuffer());
     if(sound.length<640||!sound.numberOfChannels)throw Error('empty');
     const pcm=new Float32Array(sound.length);
     for(let c=0;c<sound.numberOfChannels;c++){
       const ch=sound.getChannelData(c);
       for(let j=0;j<ch.length;j++)pcm[j]+=ch[j]/sound.numberOfChannels;
     }
     state('file','Распознаю аудио…');
     engine.postMessage({type:'file',pcm},[pcm.buffer]);
   }catch(e){
     ready();report('Браузер не смог прочитать запись. Попробуйте короткий файл WAV или MP3.',true);
   }
 };
 $('copy').onclick=async()=>{
   try{await navigator.clipboard.writeText(field.value);report('Текст скопирован.')}
   catch{
     field.focus();field.select();
     if(document.execCommand('copy'))report('Текст скопирован.');
     else report('Текст выделен. Нажмите Ctrl+C или ⌘C, чтобы скопировать его.');
   }
 };
 $('download').onclick=()=>{
   const a=document.createElement('a');
   a.href=URL.createObjectURL(new Blob(['\ufeff',field.value],{type:'text/plain;charset=utf-8'}));
   a.download='Расшифровка.txt';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),8000);
 };
 $('clear').onclick=()=>{undo=field.value;field.value=committed='';report('');refresh()};
 $('undo').onclick=()=>{field.value=committed=undo;undo='';refresh()};
 field.oninput=()=>{committed=field.value;undo='';refresh()};
 $('compare').ontoggle=compare;$('reference').oninput=()=>{clearTimeout(scoreTimer);scoreTimer=setTimeout(compare,180)};
 try{
   const saved=JSON.parse(localStorage.getItem(storeKey)||'null');
   if(typeof saved?.text==='string'){
     const live=typeof saved.liveText==='string'?saved.liveText.trim():'';
     const gap=saved.text&&live&&!/^[,.!?;:]/.test(live)&&!/\s$/.test(saved.text)?' ':'';
     field.value=committed=saved.text+gap+live;
   }
 }catch{}
 lastSaved=field.value;
 if(field.value)$('storage').textContent='Сохранено в браузере';
 if('serviceWorker' in navigator){
   navigator.serviceWorker.register('/sw.js',{updateViaCache:'none'}).catch(()=>{});
 }
 startEngine();
 });
})();
