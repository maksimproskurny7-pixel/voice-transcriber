/* ============================================
   Voice Transcriber v3 — Cross-Browser Fix
   Chrome, Firefox, Edge, Safari, Opera
   Interim results for real-time display
   ============================================ */

(() => {
  'use strict';

  // ---- Browser detection ----
  const HAS_SPEECH_API = !!(window.SpeechRecognition || window.webkitSpeechRecognition);
  const IS_FIREFOX     = navigator.userAgent.toLowerCase().includes('firefox');
  const IS_SAFARI      = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

  console.log(`[VT] Browser: HAS_SPEECH_API=${HAS_SPEECH_API}, Firefox=${IS_FIREFOX}, Safari=${IS_SAFARI}`);

  // ---- Configuration ----
  const CONFIG = {
    // For browsers WITH Speech API: also send audio chunks to backend for storage
    chunkDurationMs: IS_FIREFOX ? 1500 : 5000,
    backendUrl:      '/api/audio-chunk',
    maxRetries:      3,
    retryDelayMs:    1000,
  };

  // ---- DOM ----
  const $ = (id) => document.getElementById(id);
  const dom = {
    recordBtn:      $('recordBtn'),
    btnLabel:       $('btnLabel'),
    timer:          $('timer'),
    langSelect:     $('langSelect'),
    themeToggle:    $('themeToggle'),
    visualizer:     $('visualizerSection'),
    canvas:         $('waveformCanvas'),
    statusSection:  $('statusSection'),
    queueCount:     $('queueCount'),
    sentCount:      $('sentCount'),
    progressBar:    $('progressBar'),
    transcriptBody: $('transcriptBody'),
    errorOverlay:   $('errorOverlay'),
    errorText:      $('errorText'),
    errorClose:     $('errorClose'),
    copyBtn:        $('copyBtn'),
    downloadBtn:    $('downloadBtn'),
    clearBtn:       $('clearBtn'),
    toast:          $('toast'),
    interimEl:      null, // created dynamically
    browserBadge:   $('browserBadge'),
  };

  // ---- State ----
  let mediaRecorder = null;
  let stream        = null;
  let recognition   = null;
  let isRecording   = false;
  let chunkIdSeq    = 0;
  let sentTotal     = 0;
  let timerInterval = null;
  let startTime     = 0;
  let analyser      = null;
  let animFrameId   = null;
  let audioCtx      = null;
  let placeholderEl = null;

  const chunkQueue  = [];
  const transcript  = [];

  // ---- Theme ----
  function initTheme() {
    const saved = localStorage.getItem('vt-theme') || 'dark';
    document.documentElement.setAttribute('data-theme', saved);
  }
  function toggleTheme() {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('vt-theme', next);
  }
  initTheme();

  // ---- Browser badge ----
  function showBrowserInfo() {
    if (!dom.browserBadge) return;
    if (IS_FIREFOX) {
      dom.browserBadge.textContent = 'Firefox: text appears every ~1.5s via server';
      dom.browserBadge.style.display = 'block';
    } else if (HAS_SPEECH_API) {
      dom.browserBadge.textContent = 'Real-time recognition active';
      dom.browserBadge.style.display = 'block';
    }
  }
  showBrowserInfo();

  // ---- Toast ----
  let toastTimer = null;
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
      const e = Math.floor((Date.now() - startTime) / 1000);
      dom.timer.textContent =
        String(Math.floor(e / 60)).padStart(2,'0') + ':' +
        String(e % 60).padStart(2,'0');
    }, 500);
  }
  function stopTimer() {
    clearInterval(timerInterval);
    dom.timer.classList.remove('is-visible');
    dom.timer.textContent = '00:00';
  }
  function getTimestamp() {
    if (!startTime) return '00:00';
    const e = Math.floor((Date.now() - startTime) / 1000);
    return String(Math.floor(e/60)).padStart(2,'0') + ':' + String(e%60).padStart(2,'0');
  }

  // ---- Waveform Visualizer ----
  function initVisualizer(mediaStream) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(mediaStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      dom.visualizer.classList.add('is-visible');
      drawWaveform();
    } catch(e) {
      console.warn('[VT] Visualizer not available:', e);
    }
  }

  function drawWaveform() {
    if (!analyser) return;
    const canvas = dom.canvas;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    canvas.width  = canvas.offsetWidth  * dpr;
    canvas.height = canvas.offsetHeight * dpr;
    ctx.scale(dpr, dpr);
    const W = canvas.offsetWidth;
    const H = canvas.offsetHeight;
    const bufLen = analyser.frequencyBinCount;
    const data = new Uint8Array(bufLen);

    function draw() {
      animFrameId = requestAnimationFrame(draw);
      analyser.getByteFrequencyData(data);
      const isDark = document.documentElement.getAttribute('data-theme') !== 'light';
      ctx.fillStyle = isDark ? '#16161d' : '#ffffff';
      ctx.fillRect(0, 0, W, H);
      const barW = (W / bufLen) * 2.5;
      let x = 0;
      for (let i = 0; i < bufLen; i++) {
        const v = data[i] / 255;
        const barH = v * H * 0.9;
        ctx.fillStyle = `hsl(258, ${60 + v*40}%, ${40 + v*30}%)`;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(x, (H - barH) / 2, Math.max(barW - 1, 1), barH, 2);
        } else {
          ctx.rect(x, (H - barH) / 2, Math.max(barW - 1, 1), barH);
        }
        ctx.fill();
        x += barW;
      }
    }
    draw();
  }

  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);
    if (audioCtx) { audioCtx.close(); audioCtx = null; }
    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Status ----
  function updateStatus() {
    dom.queueCount.textContent = chunkQueue.length;
    dom.sentCount.textContent  = sentTotal;
    const total = sentTotal + chunkQueue.length;
    dom.progressBar.style.width = (total === 0 ? 0 : Math.round((sentTotal / total) * 100)) + '%';
  }

  // ---- Transcript: remove placeholder once ----
  function ensureNoPlaceholder() {
    if (placeholderEl) { placeholderEl.remove(); placeholderEl = null; }
    const p = dom.transcriptBody.querySelector('.transcript__placeholder');
    if (p) p.remove();
  }

  // Interim (live typing) element — shown while user is speaking
  function getOrCreateInterim() {
    if (!dom.interimEl) {
      ensureNoPlaceholder();
      const seg = document.createElement('div');
      seg.className = 'transcript__segment transcript__interim';
      const timeEl = document.createElement('span');
      timeEl.className = 'transcript__time';
      timeEl.id = 'interimTime';
      const textEl = document.createElement('span');
      textEl.className = 'transcript__text transcript__text--interim';
      textEl.id = 'interimText';
      seg.appendChild(timeEl);
      seg.appendChild(textEl);
      dom.transcriptBody.appendChild(seg);
      dom.interimEl = seg;
    }
    return dom.interimEl;
  }

  function updateInterim(text) {
    if (!text) {
      if (dom.interimEl) { dom.interimEl.remove(); dom.interimEl = null; }
      return;
    }
    const seg = getOrCreateInterim();
    seg.querySelector('#interimTime').textContent = getTimestamp();
    seg.querySelector('#interimText').textContent = text;
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  function commitInterim(text) {
    // Remove interim element
    if (dom.interimEl) { dom.interimEl.remove(); dom.interimEl = null; }
    if (!text || !text.trim()) return;
    appendTranscript(text.trim());
  }

  function appendTranscript(text) {
    if (!text || !text.trim()) return;
    ensureNoPlaceholder();

    const time = getTimestamp();
    transcript.push({ time, text });

    const seg = document.createElement('div');
    seg.className = 'transcript__segment';

    const timeEl = document.createElement('span');
    timeEl.className = 'transcript__time';
    timeEl.textContent = time;

    const textEl = document.createElement('span');
    textEl.className = 'transcript__text is-new';
    textEl.textContent = text;

    seg.appendChild(timeEl);
    seg.appendChild(textEl);

    // Insert before interim if exists
    dom.transcriptBody.appendChild(seg);
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;

    setTimeout(() => { textEl.classList.remove('is-new'); textEl.style.color = ''; }, 2500);
  }

  // ---- Web Speech API (Chrome, Edge, Safari) ----
  function startSpeechRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      console.log('[VT] Speech API not available, using backend chunks only');
      return;
    }

    recognition = new SR();
    recognition.continuous      = true;
    recognition.interimResults  = true;   // KEY: show text while speaking
    recognition.maxAlternatives = 1;
    recognition.lang = dom.langSelect.value;

    recognition.onresult = (e) => {
      let interim = '';
      let finalText = '';

      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) {
          finalText += t;
        } else {
          interim += t;
        }
      }

      // Show interim text immediately (live display)
      if (interim) {
        updateInterim(interim);
      }

      // Commit final text
      if (finalText) {
        commitInterim(finalText);
      }
    };

    recognition.onerror = (e) => {
      if (e.error === 'no-speech') return; // normal, ignore
      if (e.error === 'aborted')   return; // we stopped it
      console.warn('[VT] Speech recognition error:', e.error);
      // Try to restart on network errors
      if (e.error === 'network' && isRecording) {
        setTimeout(() => {
          if (isRecording) restartRecognition();
        }, 1000);
      }
    };

    recognition.onend = () => {
      // Always restart while recording (browser stops it after silence)
      if (isRecording) {
        setTimeout(() => {
          if (isRecording && recognition) restartRecognition();
        }, 100);
      }
    };

    try {
      recognition.start();
      console.log('[VT] Speech recognition started, lang:', recognition.lang);
    } catch(e) {
      console.warn('[VT] Could not start recognition:', e);
    }
  }

  function restartRecognition() {
    if (!recognition) return;
    recognition.onend = null;
    try { recognition.abort(); } catch(e) {}
    // Brief delay then recreate
    setTimeout(() => {
      if (isRecording) startSpeechRecognition();
    }, 200);
  }

  function stopSpeechRecognition() {
    if (recognition) {
      recognition.onend = null;
      recognition.onresult = null;
      try { recognition.abort(); } catch(e) {}
      recognition = null;
    }
    updateInterim(''); // clear any pending interim
  }

  // ---- Chunk Upload (backend) — primary for Firefox, secondary for others ----
  async function uploadChunk(entry) {
    const formData = new FormData();
    formData.append('audio', entry.blob, `chunk-${entry.id}.webm`);
    formData.append('id', String(entry.id));
    const r = await fetch(CONFIG.backendUrl, { method: 'POST', body: formData });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  async function processQueue() {
    while (chunkQueue.length > 0) {
      const entry = chunkQueue[0];
      try {
        const result = await uploadChunk(entry);
        chunkQueue.shift();
        sentTotal++;
        updateStatus();

        // For Firefox (no Speech API): show backend transcription
        if (!HAS_SPEECH_API && result && result.transcription) {
          appendTranscript(result.transcription);
        }
      } catch (err) {
        entry.retries++;
        if (entry.retries >= CONFIG.maxRetries) {
          console.warn(`[VT] Chunk ${entry.id} failed permanently`);
          chunkQueue.shift();
          updateStatus();
        } else {
          await new Promise(r => setTimeout(r, CONFIG.retryDelayMs));
        }
      }
    }
  }

  let isProcessing = false;
  function enqueueChunk(blob) {
    chunkQueue.push({ id: ++chunkIdSeq, blob, retries: 0 });
    updateStatus();
    if (!isProcessing) {
      isProcessing = true;
      processQueue().finally(() => { isProcessing = false; });
    }
  }

  // ---- Recording ----
  async function startRecording() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          sampleRate:       48000,
        },
      });
    } catch (err) {
      showError(
        err.name === 'NotAllowedError'
          ? 'Microphone access denied. Allow microphone in your browser settings and reload the page.'
          : 'Could not access microphone: ' + err.message
      );
      return;
    }

    // Best available MIME type
    const mimeTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/ogg',
      'audio/mp4',
      '',
    ];
    const mimeType = mimeTypes.find(m => !m || MediaRecorder.isTypeSupported(m)) || '';

    try {
      mediaRecorder = new MediaRecorder(stream, { mimeType: mimeType || undefined });
    } catch(e) {
      mediaRecorder = new MediaRecorder(stream);
    }

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) enqueueChunk(e.data);
    };

    mediaRecorder.onerror = () => {
      stopRecording();
      showError('Recording error. Please try again.');
    };

    mediaRecorder.start(CONFIG.chunkDurationMs);

    isRecording = true;
    dom.recordBtn.classList.add('is-recording');
    dom.btnLabel.textContent = 'Stop';
    dom.statusSection.classList.add('is-visible');

    startTimer();
    initVisualizer(stream);
    startSpeechRecognition();

    console.log(`[VT] Recording started. MIME=${mimeType || 'default'}, chunkMs=${CONFIG.chunkDurationMs}`);
  }

  function stopRecording() {
    stopSpeechRecognition();

    if (mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    mediaRecorder = null;
    isRecording   = false;

    dom.recordBtn.classList.remove('is-recording');
    dom.btnLabel.textContent = 'Start';

    stopTimer();
    stopVisualizer();

    console.log('[VT] Recording stopped.');
  }

  function toggleRecording() {
    isRecording ? stopRecording() : startRecording();
  }

  // ---- Transcript actions ----
  function getFullText() {
    return transcript.map(t => `[${t.time}] ${t.text}`).join('\n');
  }

  function copyTranscript() {
    const text = getFullText();
    if (!text) { showToast('Nothing to copy'); return; }
    navigator.clipboard
      ? navigator.clipboard.writeText(text).then(() => showToast('Copied'))
      : (document.execCommand('copy'), showToast('Copied'));
  }

  function downloadTranscript() {
    const text = getFullText();
    if (!text) { showToast('Nothing to download'); return; }
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: `transcript-${new Date().toISOString().slice(0,16)}.txt` });
    a.click();
    URL.revokeObjectURL(url);
    showToast('Downloaded');
  }

  function clearTranscript() {
    transcript.length = 0;
    dom.interimEl = null;
    dom.transcriptBody.innerHTML = '<p class="transcript__placeholder">Press "Start" and begin speaking</p>';
    placeholderEl = dom.transcriptBody.querySelector('.transcript__placeholder');
    showToast('Cleared');
  }

  // ---- Events ----
  dom.recordBtn.addEventListener('click',    toggleRecording);
  dom.themeToggle.addEventListener('click',  toggleTheme);
  dom.errorClose.addEventListener('click',   hideError);
  dom.copyBtn.addEventListener('click',      copyTranscript);
  dom.downloadBtn.addEventListener('click',  downloadTranscript);
  dom.clearBtn.addEventListener('click',     clearTranscript);

  dom.recordBtn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleRecording(); }
  });

  dom.langSelect.addEventListener('change', () => {
    if (isRecording) { stopSpeechRecognition(); startSpeechRecognition(); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') hideError();
    if (e.code === 'Space' && e.target.tagName !== 'BUTTON' && e.target.tagName !== 'SELECT') {
      e.preventDefault(); toggleRecording();
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); downloadTranscript(); }
  });

  // Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Store placeholder ref
  placeholderEl = dom.transcriptBody.querySelector('.transcript__placeholder');

})();
