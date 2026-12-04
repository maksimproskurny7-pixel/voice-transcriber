(() => {
  'use strict';

  // ---- Speech API detection ----
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---- DOM ----
  const $  = id => document.getElementById(id);
  const dom = {
    recordBtn:      $('recordBtn'),
    btnLabel:       $('btnLabel'),
    timer:          $('timer'),
    langSelect:     $('langSelect'),
    themeToggle:    $('themeToggle'),
    visualizer:     $('visualizerSection'),
    canvas:         $('waveformCanvas'),
    transcriptBody: $('transcriptBody'),
    errorOverlay:   $('errorOverlay'),
    errorText:      $('errorText'),
    errorClose:     $('errorClose'),
    copyBtn:        $('copyBtn'),
    downloadBtn:    $('downloadBtn'),
    clearBtn:       $('clearBtn'),
    toast:          $('toast'),
    statusText:     $('statusText'),
    diagPanel:      $('diagPanel'),
    diagLog:        $('diagLog'),
  };

  let mediaStream, audioCtx, analyser, animFrameId, interimEl, timerInterval;
  let startTime = 0;
  let recording = false;
  let recognizer, processor, model, modelName, nativeRecognition;
  let partial = '';
  const transcript = [];
  let models;

  // ---- Init ----
  initTheme();
  diag('Browser', navigator.userAgent.slice(0, 80));
  diag('Speech API', SR ? 'Available' : 'Unavailable');
  diag('Protocol', location.protocol);

  // ---- Diagnostic log (visible on page) ----
  function diag(label, value) {
    console.log(`[VT] ${label}: ${value}`);
    if (!dom.diagLog) return;
    const row = document.createElement('div');
    row.className = 'diag__row';
    row.textContent = label + ': ' + value;
    dom.diagLog.appendChild(row);
    dom.diagLog.scrollTop = dom.diagLog.scrollHeight;
  }

  // ---- Theme ----
  function initTheme() {
    try { document.documentElement.setAttribute('data-theme', localStorage.getItem('vt-theme') || 'dark'); } catch {}
  }
  function toggleTheme() {
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    try { localStorage.setItem('vt-theme', t); } catch {}
  }

  // ---- Status line ----
  function setStatus(msg) {
    if (dom.statusText) dom.statusText.textContent = msg;
    diag('Status', msg);
  }

  // ---- Toast ----
  let toastTimer;
  function showToast(msg) {
    dom.toast.textContent = msg;
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2200);
  }

  // ---- Error Overlay ----
  function showError(msg) {
    dom.errorText.textContent = msg;
    dom.errorOverlay.classList.add('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'false');
  }
  function hideError() {
    dom.errorOverlay.classList.remove('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'true');
  }

  // ---- Timer ----
  function startTimer() {
    startTime = Date.now();
    dom.timer.classList.add('is-visible');
    timerInterval = setInterval(() => {
      const s = Math.floor((Date.now() - startTime) / 1000);
      dom.timer.textContent =
        String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
    }, 500);
  }
  function stopTimer() {
    clearInterval(timerInterval);
    dom.timer.classList.remove('is-visible');
    dom.timer.textContent = '00:00';
  }
  function ts() {
    if (!startTime) return '0:00';
    const s = Math.floor((Date.now() - startTime) / 1000);
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  // ---- Waveform ----
  function startVisualizer(stream) {
    try {

      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      dom.visualizer.classList.add('is-visible');
      (function draw() {
        animFrameId = requestAnimationFrame(draw);
        const W = dom.canvas.offsetWidth, H = dom.canvas.offsetHeight;
        const dpr = window.devicePixelRatio || 1;
        dom.canvas.width = W * dpr; dom.canvas.height = H * dpr;
        const ctx = dom.canvas.getContext('2d');
        ctx.scale(dpr, dpr);
        const data = new Uint8Array(analyser.frequencyBinCount);
        analyser.getByteFrequencyData(data);
        ctx.fillStyle = document.documentElement.getAttribute('data-theme') !== 'light' ? '#16161d' : '#fff';
        ctx.fillRect(0, 0, W, H);
        const bw = (W / data.length) * 2.5;
        data.forEach((v, i) => {
          const h = (v / 255) * H * 0.9;
          ctx.fillStyle = `hsl(258,${60 + (v/255)*40}%,${40 + (v/255)*30}%)`;
          ctx.fillRect(i * bw, (H - h) / 2, Math.max(bw - 1, 1), h);
        });
      })();
    } catch(e) { diag('Visualizer error', e.message); }
  }
  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);

    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Transcript DOM ----
  function removePlaceholder() {
    const p = dom.transcriptBody.querySelector('.transcript__placeholder');
    if (p) p.remove();
  }

  function showInterim(text) {
    if (!text) { removeInterim(); return; }
    removePlaceholder();
    if (!interimEl) {
      interimEl = document.createElement('div');
      interimEl.className = 'transcript__segment transcript__interim';
      interimEl.innerHTML =
        '<span class="transcript__time" id="iTime"></span>' +
        '<span class="transcript__text transcript__text--interim" id="iText"></span>';
      dom.transcriptBody.appendChild(interimEl);
    }
    const iTime = document.getElementById('iTime');
    const iText = document.getElementById('iText');
    if (iTime) iTime.textContent = ts();
    if (iText) iText.textContent = text;
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  function removeInterim() {
    if (interimEl) { interimEl.remove(); interimEl = null; }
  }

  function commitPhrase(text) {
    removeInterim();
    text = (text || '').trim();
    if (!text) return;
    removePlaceholder();
    transcript.push({ time: ts(), text });

    const seg = document.createElement('div');
    seg.className = 'transcript__segment';
    seg.innerHTML =
      `<span class="transcript__time">${ts()}</span>` +
      `<span class="transcript__text is-new"></span>`;
    seg.lastElementChild.textContent = text;
    dom.transcriptBody.appendChild(seg);
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
    setTimeout(() => {
      const el = seg.querySelector('.is-new');
      if (el) el.classList.remove('is-new');
    }, 2500);
  }

  async function loadModel(name) {
    if (model && modelName === name) return;
    if (model) model.terminate();
    model = null;
    setStatus('Loading speech model (first use may take a minute)…');
    if (!window.Vosk) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vosk.js';
        script.onload = resolve;
        script.onerror = () => reject(new Error('Could not download the speech engine.'));
        document.head.appendChild(script);
      });
    }
    const url = new URL('/models/vosk-model-' + name + '.tar.gz', location.origin);
    url.searchParams.set('layout', '2');
    const candidate = new Vosk.Model(url.href);
    let timer;
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new Error('Speech model loading timed out.')), 120000);
        candidate.on('load', event => event.result ? resolve() : reject(new Error('Speech model failed to load.')));
        candidate.on('error', event => reject(new Error(event.error || 'Speech model failed to load.')));
      });
    } catch (error) {
      candidate.terminate();
      throw error;
    } finally { clearTimeout(timer); }
    model = candidate;
    modelName = name;
  }

  function startNative(language) {
    if (!SR) throw new Error('Speech model unavailable. Check your connection and try again.');
    const engine = nativeRecognition = new SR();
    engine.lang = language;
    engine.interimResults = true;
    engine.continuous = true;
    engine.onresult = event => {
      partial = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) commitPhrase(result[0].transcript);
        else partial += result[0].transcript;
      }
      showInterim(partial);
    };
    engine.onerror = event => {
      if (event.error === 'no-speech') return;
      stopRecording();
      showError('Speech recognition: ' + event.error);
    };
    engine.onend = () => {
      if (recording && nativeRecognition === engine) {
        try { engine.start(); } catch { stopRecording(); }
      }
    };
    engine.start();
  }

  async function startRecording() {
    dom.recordBtn.disabled = dom.langSelect.disabled = true;
    hideError();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires HTTPS and a supported browser.');
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const resumed = audioCtx.resume();
      resumed.catch(() => {});
      setStatus('Requesting microphone…');
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let timer;
      try {
        await Promise.race([resumed, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('Audio input did not start. Check the selected audio device and try again.')), 12000);
        })]);
      } finally { clearTimeout(timer); }
      const language = dom.langSelect.value;
      if (!models) {
        const response = await fetch('/speech-models.json');
        if (!response.ok) throw new Error('Could not load the list of speech models.');
        models = await response.json();
      }
      const name = models[language.split('-')[0]];
      let local = false;
      if (name) {
        try { await loadModel(name); local = true; }
        catch (error) {
          diag('Model', error?.message || 'Download failed');
          if (!SR) throw new Error('Could not load the speech model. Check your connection and try again.');
        }
      }
      partial = '';
      if (local) {
        const engine = recognizer = new model.KaldiRecognizer(audioCtx.sampleRate);
        engine.on('partialresult', message => {
          partial = message.result.partial;
          showInterim(partial);
        });
        engine.on('result', message => {
          partial = '';
          commitPhrase(message.result.text);
        });
        engine.on('error', message => { stopRecording(); showError(String(message.error)); });
        const source = audioCtx.createMediaStreamSource(mediaStream);
        processor = audioCtx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = event => engine.acceptWaveform(event.inputBuffer);
        source.connect(processor);
        processor.connect(audioCtx.destination);
      } else {
        startNative(language);
      }
      recording = true;
      dom.btnLabel.textContent = 'Stop';
      dom.recordBtn.classList.add('is-recording');
      startTimer();
      startVisualizer(mediaStream);
      setStatus('Listening…');
    } catch (error) {
      stopRecording();
      showError(error?.name === 'NotAllowedError' ? 'Allow microphone access in browser settings and try again.' : error?.message || 'Could not start recognition.');
    } finally { dom.recordBtn.disabled = false; }
  }

  function stopRecording() {
    recording = false;
    if (processor) { processor.disconnect(); processor.onaudioprocess = null; processor = null; }
    if (recognizer) {
      const engine = recognizer;
      recognizer = null;
      dom.recordBtn.disabled = dom.langSelect.disabled = true;
      const finish = () => {
        clearTimeout(timeout);
        engine.remove();
        if (partial) commitPhrase(partial);
        partial = '';
        dom.recordBtn.disabled = dom.langSelect.disabled = false;
      };
      const timeout = setTimeout(finish, 2000);
      engine.addEventListener('result', finish, { once: true });
      engine.retrieveFinalResult();
    } else {
      if (partial) commitPhrase(partial);
      partial = '';
      dom.langSelect.disabled = false;
    }
    if (nativeRecognition) {
      nativeRecognition.onend = nativeRecognition.onresult = nativeRecognition.onerror = null;
      nativeRecognition.abort();
      nativeRecognition = null;
    }
    if (mediaStream) { mediaStream.getTracks().forEach(track => track.stop()); mediaStream = null; }
    stopVisualizer();
    if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
    stopTimer();
    dom.btnLabel.textContent = 'Start';
    dom.recordBtn.classList.remove('is-recording');
    setStatus('');
  }

  function toggleRecording() {
    if (dom.recordBtn.disabled) return;
    if (recording) stopRecording();
    else startRecording();
  }

  // ---- Transcript actions ----
  const getText = () => transcript.map(t => `[${t.time}] ${t.text}`).join('\n');

  function copyTranscript() {
    if (!transcript.length) { showToast('Nothing to copy'); return; }
    if (!navigator.clipboard) { showToast('Clipboard unavailable. Select the text to copy it.'); return; }
    navigator.clipboard.writeText(getText()).then(() => showToast('Copied')).catch(() => showToast('Copy failed'));
  }
  function downloadTranscript() {
    if (!transcript.length) { showToast('Nothing to download'); return; }
    const url = URL.createObjectURL(new Blob([getText()], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), {
      href: url, download: `transcript-${new Date().toISOString().slice(0,16)}.txt`
    }).click();
    URL.revokeObjectURL(url);
    showToast('Downloaded');
  }
  function clearTranscript() {
    transcript.length = 0; interimEl = null; partial = '';
    dom.transcriptBody.innerHTML = '<p class="transcript__placeholder">Press "Start" and begin speaking</p>';
    showToast('Cleared');
  }

  // ---- Events ----
  dom.recordBtn.addEventListener('click', toggleRecording);
  dom.themeToggle.addEventListener('click', toggleTheme);
  dom.errorClose.addEventListener('click', hideError);
  dom.copyBtn.addEventListener('click', copyTranscript);
  dom.downloadBtn.addEventListener('click', downloadTranscript);
  dom.clearBtn.addEventListener('click', clearTranscript);

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') hideError();
    if (e.code === 'Space' && !['INPUT','BUTTON','SELECT','TEXTAREA'].includes(e.target.tagName)) {
      e.preventDefault(); toggleRecording();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); downloadTranscript(); }
  });

  // Toggle diag panel
  const diagToggle = $('diagToggle');
  if (diagToggle && dom.diagPanel) {
    diagToggle.addEventListener('click', () => {
      const hidden = dom.diagPanel.style.display === 'none';
      dom.diagPanel.style.display = hidden ? 'block' : 'none';
      diagToggle.textContent = hidden ? 'Hide debug' : 'Debug';
    });
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
