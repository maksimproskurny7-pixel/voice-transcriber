import { locales } from './locales.mjs';

(() => {
  'use strict';

  // ---- Speech API detection ----
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---- DOM ----
  const $  = id => document.getElementById(id);
  const dom = {
    recordBtn:      $('recordBtn'),
    btnLabel:       $('btnLabel'),
    langSelect:     $('langSelect'),
    themeToggle:    $('themeToggle'),
    visualizer:     $('visualizerSection'),
    canvas:         $('waveformCanvas'),
    transcriptBody: $('transcriptBody'),
    placeholder:    $('placeholder'),
    errorOverlay:   $('errorOverlay'),
    errorText:      $('errorText'),
    errorClose:     $('errorClose'),
    copyBtn:        $('copyBtn'),
    downloadBtn:    $('downloadBtn'),
    clearBtn:       $('clearBtn'),
    toast:          $('toast'),
    statusText:     $('statusText'),
    diagToggle:     $('diagToggle'),
    diagPanel:      $('diagPanel'),
    diagLog:        $('diagLog'),
  };

  let mediaStream, audioCtx, analyser, animFrameId, interimEl;
  let recording = false;
  let recognizer, processor, model, modelName, nativeRecognition;
  let partial = '';
  let transcript = '';
  const transcriptKey = 'vt-transcript-v1';
  let storageWarningShown = false;
  let models;

  // The selected speech locale is also the UI locale, including the native fallback.
  const languageKey = 'vt-language';
  const diagnostics = [];
  let language = 'ru-RU';
  let labels = locales[language];
  let statusKey, toastKey, errorKey, toastTimer;

  function selectLanguage(tag) {
    language = Object.prototype.hasOwnProperty.call(locales, tag) ? tag : 'ru-RU';
    labels = locales[language];
    dom.langSelect.value = language;
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ar-SA' ? 'rtl' : 'ltr';
    document.title = labels.title;
    document.querySelector('meta[name="description"]').content = labels.description;
    document.querySelector('link[rel="manifest"]').href = '/manifest.' + language + '.json';
    document.querySelectorAll('[data-label]').forEach(el => {
      el.textContent = labels[el.dataset.label];
    });
    dom.langSelect.title = labels.language;
    dom.langSelect.setAttribute('aria-label', labels.language);
    // Keep an endonym visible so users can always find their way back.
    const names = typeof Intl.DisplayNames === 'function'
      ? new Intl.DisplayNames([language], { type: 'language' }) : null;
    for (const option of dom.langSelect.options) {
      const native = locales[option.value].native;
      const name = names?.of(option.value.split('-')[0]);
      const sameName = !name || name.toLocaleLowerCase(language) === native.toLocaleLowerCase(language);
      option.textContent = option.value === language || sameName ? native : native + ' (' + name + ')';
      option.dir = 'auto';
    }
    dom.placeholder.textContent = labels.placeholder;
    dom.btnLabel.textContent = recording ? labels.stop : labels.start;
    dom.diagToggle.textContent = dom.diagPanel.hidden ? labels.diagnostics : labels.hideDiagnostics;
    applyTheme(document.documentElement.getAttribute('data-theme') || 'dark');
    if (statusKey) dom.statusText.textContent = labels[statusKey];
    if (toastKey) dom.toast.textContent = labels[toastKey];
    if (errorKey) dom.errorText.textContent = labels[errorKey];
    dom.diagLog.replaceChildren();
    diagnostics.forEach(renderDiagnostic);
  }

  // Keep message keys instead of stale translated text when switching languages.
  class UserError extends Error {}

  function recognitionError(error) {
    if (error instanceof UserError) return error.message;
    switch (typeof error === 'string' ? error : error?.name) {
      case 'not-allowed':
      case 'NotAllowedError':
      case 'SecurityError': return 'denied';
      case 'NotFoundError': return 'noMic';
      case 'audio-capture':
      case 'NotReadableError':
      case 'OverconstrainedError': return 'micBusy';
      case 'service-not-allowed': return 'blocked';
      case 'language-not-supported': return 'unsupported';
      case 'network':
      case 'NetworkError': return 'network';
      case 'aborted':
      case 'AbortError': return 'aborted';
      default: return 'failed';
    }
  }

  // ---- Init ----
  let savedLanguage, savedTheme;
  try {
    savedLanguage = localStorage.getItem(languageKey);
    savedTheme = localStorage.getItem('vt-theme');
  } catch {}
  if (savedTheme === 'light') document.documentElement.setAttribute('data-theme', 'light');
  selectLanguage(savedLanguage);
  restoreTranscript();
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('saveShortcut').textContent = '⌘S';
  diag('browser', null, navigator.userAgent.slice(0, 80));
  diag('speech', SR ? 'available' : 'unavailable');
  diag('protocol', null, location.protocol.slice(0, -1).toUpperCase());

  function renderDiagnostic({ label, key, value }) {
    const row = document.createElement('div');
    row.className = 'diag__row';
    row.textContent = labels[label] + ': ';
    const detail = document.createElement('bdi');
    detail.textContent = key ? labels[key] : value;
    row.appendChild(detail);
    dom.diagLog.appendChild(row);
    dom.diagPanel.scrollTop = dom.diagPanel.scrollHeight;
  }

  function diag(label, key, value) {
    const entry = { label, key, value };
    diagnostics.push(entry);
    renderDiagnostic(entry);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const label = theme === 'dark' ? labels.light : labels.dark;
    dom.themeToggle.title = label;
    dom.themeToggle.setAttribute('aria-label', label);
  }
  function toggleTheme() {
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(t);
    try { localStorage.setItem('vt-theme', t); } catch {}
  }

  function setStatus(key) {
    statusKey = key;
    dom.statusText.textContent = key ? labels[key] : '';
    diag('status', key || 'stopped');
  }

  function showToast(key) {
    toastKey = key;
    dom.toast.textContent = labels[key];
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2200);
  }

  function showError(key) {
    errorKey = key;
    dom.errorText.textContent = labels[key];
    dom.errorOverlay.classList.add('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'false');
  }
  function hideError() {
    dom.errorOverlay.classList.remove('is-visible');
    dom.errorOverlay.setAttribute('aria-hidden', 'true');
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
    } catch (error) {
      console.warn(labels.noWave, error);
      diag('visualizer', 'noWave');
    }
  }
  function stopVisualizer() {
    if (animFrameId) cancelAnimationFrame(animFrameId);

    analyser = null;
    dom.visualizer.classList.remove('is-visible');
  }

  // ---- Transcript DOM ----
  function removePlaceholder() {
    dom.placeholder.remove();
  }

  function phrase(text) {
    const value = (text || '').trim();
    // Some recognizers emit a space between every Chinese or Japanese token.
    if (!/^(zh|ja)-/.test(language)) return value;
    return value.replace(/([\u3040-\u30ff\u3400-\u9fff])\s+(?=[\u3040-\u30ff\u3400-\u9fff。！？、，])/gu, '$1');
  }

  function joinText(base, addition) {
    addition = (addition || '').trim();
    if (!base || !addition) return base || addition;
    const connected = /[\u3040-\u30ff\u3400-\u9fff。！？、，]$/u.test(base)
      && /^[\u3040-\u30ff\u3400-\u9fff]/u.test(addition);
    const separator = connected || /^[,.!?;:，。！？；：、؟،؛]/u.test(addition) ? '' : ' ';
    return base + separator + addition;
  }

  function saveTranscript(liveText = '') {
    try { localStorage.setItem(transcriptKey, JSON.stringify({ text: transcript, liveText })); }
    catch (error) {
      console.warn(labels.noStorage, error);
      if (!storageWarningShown) {
        storageWarningShown = true;
        showToast('noStorage');
      }
    }
  }

  function restoreTranscript() {
    try {
      const saved = JSON.parse(localStorage.getItem(transcriptKey) || 'null');
      if (!saved || typeof saved.text !== 'string') return;
      transcript = joinText(saved.text, typeof saved.liveText === 'string' ? saved.liveText : '');
      if (transcript) renderTranscript();
    } catch (error) { console.warn('[vt-transcript-v1]', error); }
  }

  function renderTranscript() {
    removePlaceholder();
    let textEl = dom.transcriptBody.querySelector('.transcript__text--final');
    if (!textEl) {
      textEl = document.createElement('span');
      textEl.className = 'transcript__text--final';
      dom.transcriptBody.insertBefore(textEl, interimEl || null);
    }
    textEl.textContent = transcript;
  }

  function showInterim(text) {
    saveTranscript(text);
    if (!text) { removeInterim(); return; }
    removePlaceholder();
    if (!interimEl) {
      interimEl = document.createElement('span');
      interimEl.className = 'transcript__text--interim';
      dom.transcriptBody.appendChild(interimEl);
    }
    interimEl.textContent = joinText(transcript, text).slice(transcript.length);
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  function removeInterim() {
    if (interimEl) { interimEl.remove(); interimEl = null; }
  }

  function commitPhrase(text) {
    removeInterim();
    text = phrase(text);
    if (!text) return;
    removePlaceholder();
    transcript = joinText(transcript, text);
    renderTranscript();
    saveTranscript();
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  async function loadModel(name) {
    if (model && modelName === name) return;
    if (model) model.terminate();
    model = null;
    setStatus('loading');
    if (!window.Vosk) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vosk.js';
        script.onload = resolve;
        script.onerror = () => reject(new UserError('engineFailed'));
        document.head.appendChild(script);
      });
    }
    const url = new URL('/models/vosk-model-' + name + '.tar.gz', location.origin);
    url.searchParams.set('layout', '2');
    const candidate = new Vosk.Model(url.href);
    let timer;
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new UserError('timeout')), 120000);
        candidate.on('load', event => event.result ? resolve() : reject(new UserError('modelFailed')));
        candidate.on('error', event => reject(new Error(event.error)));
      });
    } catch (error) {
      candidate.terminate();
      throw error;
    } finally { clearTimeout(timer); }
    model = candidate;
    modelName = name;
  }

  function startNative(language) {
    if (!SR) throw new UserError('needNative');
    const engine = nativeRecognition = new SR();
    engine.lang = language;
    engine.interimResults = true;
    engine.continuous = true;
    engine.onresult = event => {
      partial = '';
      // Rebuild pending words, but never append a previously finalized phrase twice.
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) partial = joinText(partial, phrase(result[0].transcript));
        else if (i >= event.resultIndex) commitPhrase(result[0].transcript);
      }
      showInterim(partial);
    };
    engine.onerror = event => {
      if (event.error === 'no-speech') return;
      stopRecording();
      showError(recognitionError(event.error));
    };
    engine.onend = () => {
      if (recording && nativeRecognition === engine) {
        try { engine.start(); } catch (error) {
          stopRecording();
          showError(recognitionError(error));
        }
      }
    };
    engine.start();
  }

  async function startRecording() {
    dom.recordBtn.disabled = dom.langSelect.disabled = true;
    hideError();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new UserError('https');
      if (!window.AudioContext && !window.webkitAudioContext) throw new UserError('noAudio');
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const resumed = audioCtx.resume();
      resumed.catch(() => {});
      setStatus('requestMic');
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let timer;
      try {
        await Promise.race([resumed, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new UserError('audioFailed')), 12000);
        })]);
      } finally { clearTimeout(timer); }
      if (!models && language !== 'ar-SA') {
        try {
          const response = await fetch('/speech-models.json');
          if (!response.ok) throw new Error(response.status);
          models = await response.json();
        } catch (error) {
          console.warn(labels.listFailed, error);
          if (!SR) throw new UserError('listFailed');
          diag('speech', 'listFailed');
          diag('speech', 'fallback');
        }
      }
      const name = models?.[language.split('-')[0]];
      let local = false;
      if (name) {
        try { await loadModel(name); local = true; }
        catch (error) {
          console.warn(labels.modelFailed, error);
          const message = error instanceof UserError ? error.message : 'modelFailed';
          diag('speech', message);
          if (!SR) throw new UserError(message);
          diag('speech', 'fallback');
        }
      }
      partial = '';
      if (local) {
        const engine = recognizer = new model.KaldiRecognizer(audioCtx.sampleRate);
        engine.on('partialresult', message => {
          if (recognizer !== engine) return;
          partial = phrase(message.result.partial);
          showInterim(partial);
        });
        engine.on('result', message => {
          if (recognizer !== engine) return;
          const text = message.result.text || (!recording ? partial : '');
          partial = '';
          commitPhrase(text);
        });
        engine.on('error', message => {
          if (recognizer !== engine || !recording) return;
          console.warn(labels.failed, message.error);
          stopRecording();
          showError(recognitionError(message.error));
        });
        const source = audioCtx.createMediaStreamSource(mediaStream);
        processor = audioCtx.createScriptProcessor(4096, 1, 1);
        processor.onaudioprocess = event => engine.acceptWaveform(event.inputBuffer);
        source.connect(processor);
        processor.connect(audioCtx.destination);
      } else {
        startNative(language);
      }
      recording = true;
      dom.btnLabel.textContent = labels.stop;
      dom.recordBtn.classList.add('is-recording');
      startVisualizer(mediaStream);
      setStatus('listening');
    } catch (error) {
      stopRecording();
      showError(recognitionError(error));
    } finally { dom.recordBtn.disabled = false; }
  }

  function stopRecording() {
    recording = false;
    if (processor) { processor.disconnect(); processor.onaudioprocess = null; processor = null; }
    if (recognizer) {
      const engine = recognizer;
      dom.recordBtn.disabled = dom.langSelect.disabled = true;
      const finish = () => {
        if (recognizer !== engine) return;
        recognizer = null;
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
    dom.btnLabel.textContent = labels.start;
    dom.recordBtn.classList.remove('is-recording');
    setStatus('');
  }

  function toggleRecording() {
    if (dom.recordBtn.disabled) return;
    if (recording) stopRecording();
    else startRecording();
  }

  // ---- Transcript actions ----
  const getText = () => joinText(transcript, partial);

  function copyTranscript() {
    if (!getText()) { showToast('nothingCopy'); return; }
    if (!navigator.clipboard?.writeText) { showToast('clipboard'); return; }
    navigator.clipboard.writeText(getText()).then(() => showToast('copied')).catch(() => showToast('copyFailed'));
  }
  function downloadTranscript() {
    if (!getText()) { showToast('nothingDownload'); return; }
    const now = new Date();
    const date = now.toLocaleDateString(language, { calendar: 'gregory' })
      .replace(/[\u200e\u200f]/g, '').replace(/[\\/]/g, '-');
    const time = now.toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit', hour12: false }).replace(/:/g, '-');
    const url = URL.createObjectURL(new Blob([getText()], { type: 'text/plain;charset=utf-8' }));
    Object.assign(document.createElement('a'), {
      href: url, download: `${labels.transcript}_${date}_${time}.txt`
    }).click();
    URL.revokeObjectURL(url);
    showToast('downloading');
  }
  function clearTranscript() {
    transcript = ''; interimEl = null; partial = '';
    saveTranscript();
    dom.transcriptBody.replaceChildren(dom.placeholder);
    showToast('cleared');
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
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.code === 'KeyS' || e.key === 's' || e.key === 'ы')) {
      e.preventDefault();
      downloadTranscript();
    }
  });

  dom.diagToggle.addEventListener('click', () => {
    dom.diagPanel.hidden = !dom.diagPanel.hidden;
    dom.diagToggle.setAttribute('aria-expanded', String(!dom.diagPanel.hidden));
    dom.diagToggle.textContent = dom.diagPanel.hidden ? labels.diagnostics : labels.hideDiagnostics;
  });

  dom.langSelect.addEventListener('change', () => {
    if (dom.langSelect.disabled) {
      dom.langSelect.value = language;
      return;
    }
    selectLanguage(dom.langSelect.value);
    try { localStorage.setItem(languageKey, language); } catch {}
  });

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

