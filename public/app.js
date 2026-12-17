(() => {
  'use strict';

  const SPEECH_LOCALE = 'ru-RU';
  const labels = {
    start: 'Начать запись',
    stop: 'Остановить запись',
    transcript: 'Расшифровка',
    diagnostics: 'Диагностика',
    hideDiagnostics: 'Скрыть диагностику',
    light: 'Включить светлую тему',
    dark: 'Включить тёмную тему',
    browser: 'Браузер',
    speech: 'Встроенное распознавание речи',
    available: 'доступно',
    unavailable: 'недоступно',
    protocol: 'Протокол',
    status: 'Состояние',
    stopped: 'Запись остановлена',
    visualizer: 'Визуализация звука',
    noWave: 'Не удалось показать уровень звука',
    fallback: 'Используем встроенное распознавание речи',
    requestMic: 'Запрашиваем доступ к микрофону…',
    loading: 'Загружаем модель для распознавания русской речи… В первый раз это может занять минуту.',
    listening: 'Слушаем…',
    noStorage: 'Не удалось сохранить текст в браузере',
    nothingCopy: 'Пока нечего копировать',
    clipboard: 'Буфер обмена недоступен. Выделите текст и скопируйте его вручную.',
    copied: 'Текст скопирован',
    copyFailed: 'Не удалось скопировать текст',
    nothingDownload: 'Пока нечего скачивать',
    downloading: 'Скачивание началось',
    cleared: 'Текст очищен',
    denied: 'Разрешите сайту доступ к микрофону в настройках браузера и попробуйте снова.',
    noMic: 'Микрофон не найден. Подключите микрофон и попробуйте снова.',
    micBusy: 'Не удалось включить микрофон. Проверьте, какой микрофон выбран и не занят ли он другим приложением.',
    blocked: 'Браузер заблокировал службу распознавания речи. Проверьте настройки браузера.',
    unsupported: 'Браузер не поддерживает распознавание русской речи. Попробуйте открыть сайт в другом браузере.',
    network: 'Нет связи со службой распознавания речи. Проверьте подключение к интернету и попробуйте снова.',
    aborted: 'Распознавание прервано. Начните запись ещё раз.',
    failed: 'Не удалось распознать речь. Попробуйте начать запись ещё раз.',
    engineFailed: 'Не удалось загрузить модуль распознавания речи. Проверьте подключение к интернету.',
    timeout: 'Время ожидания загрузки языковой модели истекло. Попробуйте снова.',
    modelFailed: 'Не удалось загрузить языковую модель. Проверьте подключение к интернету и попробуйте снова.',
    https: 'Для доступа к микрофону откройте сайт по HTTPS в браузере с поддержкой записи звука.',
    noAudio: 'Браузер не поддерживает обработку звука. Обновите его или откройте сайт в другом браузере.',
    audioFailed: 'Не удалось получить звук. Проверьте выбранный микрофон и попробуйте снова.',
  };

  // ---- Speech API detection ----
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;

  // ---- DOM ----
  const $  = id => document.getElementById(id);
  const dom = {
    recordBtn:      $('recordBtn'),
    btnLabel:       $('btnLabel'),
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
  let recognizer, processor, model, nativeRecognition;
  let partial = '';
  let transcript = '';
  const transcriptKey = 'vt-transcript-v1';
  let storageWarningShown = false;
  let toastTimer;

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
  let savedTheme;
  try {
    savedTheme = localStorage.getItem('vt-theme');
    localStorage.removeItem('vt-language');
  } catch {}
  applyTheme(savedTheme === 'light' ? 'light' : 'dark');
  restoreTranscript();
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('saveShortcut').textContent = '⌘S';
  diag('browser', null, navigator.userAgent.slice(0, 80));
  diag('speech', SR ? 'available' : 'unavailable');
  diag('protocol', null, location.protocol.slice(0, -1).toUpperCase());

  function diag(label, key, value) {
    const row = document.createElement('div');
    row.className = 'diag__row';
    row.textContent = labels[label] + ': ';
    const detail = document.createElement('bdi');
    detail.textContent = key ? labels[key] : value;
    row.appendChild(detail);
    dom.diagLog.appendChild(row);
    dom.diagPanel.scrollTop = dom.diagPanel.scrollHeight;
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
    dom.statusText.textContent = key ? labels[key] : '';
    diag('status', key || 'stopped');
  }

  function showToast(key) {
    dom.toast.textContent = labels[key];
    dom.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => dom.toast.classList.remove('is-visible'), 2200);
  }

  function showError(key) {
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

  function joinText(base, addition) {
    addition = (addition || '').trim();
    if (!base || !addition) return base || addition;
    // Old saved transcripts can include text written without spaces.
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
    text = (text || '').trim();
    if (!text) return;
    removePlaceholder();
    transcript = joinText(transcript, text);
    renderTranscript();
    saveTranscript();
    dom.transcriptBody.scrollTop = dom.transcriptBody.scrollHeight;
  }

  async function loadModel() {
    if (model) return;
    setStatus('loading');
    const response = await fetch('/speech-models.json');
    if (!response.ok) throw new UserError('modelFailed');
    const { ru: name } = await response.json();
    if (!name) throw new UserError('modelFailed');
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
  }

  function startNative() {
    const engine = nativeRecognition = new SR();
    engine.lang = SPEECH_LOCALE;
    engine.interimResults = true;
    engine.continuous = true;
    engine.onresult = event => {
      partial = '';
      // Rebuild pending words, but never append a previously finalized phrase twice.
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result.isFinal) partial = joinText(partial, result[0].transcript);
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
    dom.recordBtn.disabled = true;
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
      try {
        await loadModel();
      } catch (error) {
        console.warn(labels.modelFailed, error);
        const message = error instanceof UserError ? error.message : 'modelFailed';
        diag('speech', message);
        if (!SR) throw new UserError(message);
        diag('speech', 'fallback');
      }
      partial = '';
      if (model) {
        const engine = recognizer = new model.KaldiRecognizer(audioCtx.sampleRate);
        engine.on('partialresult', message => {
          if (recognizer !== engine) return;
          partial = (message.result.partial || '').trim();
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
        startNative();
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
      dom.recordBtn.disabled = true;
      const finish = () => {
        if (recognizer !== engine) return;
        recognizer = null;
        clearTimeout(timeout);
        engine.remove();
        if (partial) commitPhrase(partial);
        partial = '';
        dom.recordBtn.disabled = false;
      };
      const timeout = setTimeout(finish, 2000);
      engine.addEventListener('result', finish, { once: true });
      engine.retrieveFinalResult();
    } else {
      if (partial) commitPhrase(partial);
      partial = '';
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
    const date = now.toLocaleDateString(SPEECH_LOCALE);
    const time = now.toLocaleTimeString(SPEECH_LOCALE, { hour: '2-digit', minute: '2-digit', hour12: false }).replace(/:/g, '-');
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

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

