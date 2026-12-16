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

  // Only messages created by the app should be shown verbatim.
  class UserError extends Error {}

  function recognitionError(error) {
    if (error instanceof UserError) return error.message;
    switch (typeof error === 'string' ? error : error?.name) {
      case 'not-allowed':
      case 'NotAllowedError':
      case 'SecurityError':
        return 'Разрешите сайту доступ к микрофону в настройках браузера и попробуйте снова.';
      case 'NotFoundError':
        return 'Микрофон не найден. Подключите микрофон и попробуйте снова.';
      case 'audio-capture':
      case 'NotReadableError':
      case 'OverconstrainedError':
        return 'Не удалось включить микрофон. Проверьте, какой микрофон выбран и не занят ли он другим приложением.';
      case 'service-not-allowed':
        return 'Браузер заблокировал службу распознавания речи. Проверьте настройки браузера.';
      case 'language-not-supported':
        return 'Браузер не поддерживает распознавание на этом языке. Выберите другой язык речи.';
      case 'network':
      case 'NetworkError':
        return 'Нет связи со службой распознавания речи. Проверьте подключение к интернету и попробуйте снова.';
      case 'aborted':
      case 'AbortError':
        return 'Распознавание прервано. Начните запись ещё раз.';
      default:
        return 'Не удалось распознать речь. Попробуйте начать запись ещё раз.';
    }
  }

  // ---- Init ----
  initTheme();
  restoreTranscript();
  if (/Mac|iPhone|iPad/.test(navigator.platform)) $('saveShortcut').textContent = '⌘S';
  diag('Браузер', navigator.userAgent.slice(0, 80));
  diag('Встроенное распознавание речи', SR ? 'доступно' : 'недоступно');
  diag('Протокол', location.protocol.slice(0, -1).toUpperCase());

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
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    const label = theme === 'dark' ? 'Включить светлую тему' : 'Включить тёмную тему';
    dom.themeToggle.title = label;
    dom.themeToggle.setAttribute('aria-label', label);
  }
  function initTheme() {
    let theme;
    try { theme = localStorage.getItem('vt-theme'); } catch {}
    applyTheme(theme || 'dark');
  }
  function toggleTheme() {
    const t = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(t);
    try { localStorage.setItem('vt-theme', t); } catch {}
  }

  // ---- Status line ----
  function setStatus(msg) {
    if (dom.statusText) dom.statusText.textContent = msg;
    diag('Состояние', msg || 'Запись остановлена');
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
      console.warn('Ошибка визуализации звука', error);
      diag('Визуализация звука', 'Не удалось показать уровень звука');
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
    const separator = /^[,.!?;:，。！？；：、]/u.test(addition) ? '' : ' ';
    return base + separator + addition;
  }

  function saveTranscript(liveText = '') {
    try { localStorage.setItem(transcriptKey, JSON.stringify({ text: transcript, liveText })); }
    catch (error) {
      console.warn('Не удалось сохранить текст', error);
      if (!storageWarningShown) {
        storageWarningShown = true;
        showToast('Не удалось сохранить текст в браузере');
      }
    }
  }

  function restoreTranscript() {
    try {
      const saved = JSON.parse(localStorage.getItem(transcriptKey) || 'null');
      if (!saved || typeof saved.text !== 'string') return;
      transcript = joinText(saved.text, typeof saved.liveText === 'string' ? saved.liveText : '');
      if (transcript) renderTranscript();
    } catch (error) { console.warn('Не удалось восстановить текст', error); }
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

  async function loadModel(name) {
    if (model && modelName === name) return;
    if (model) model.terminate();
    model = null;
    setStatus('Загружаем языковую модель… В первый раз это может занять минуту.');
    if (!window.Vosk) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = '/vosk.js';
        script.onload = resolve;
        script.onerror = () => reject(new UserError('Не удалось загрузить модуль распознавания речи.'));
        document.head.appendChild(script);
      });
    }
    const url = new URL('/models/vosk-model-' + name + '.tar.gz', location.origin);
    url.searchParams.set('layout', '2');
    const candidate = new Vosk.Model(url.href);
    let timer;
    try {
      await new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new UserError('Время ожидания загрузки языковой модели истекло.')), 120000);
        candidate.on('load', event => event.result ? resolve() : reject(new UserError('Не удалось загрузить языковую модель.')));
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
    if (!SR) throw new UserError('Для этого языка нужно встроенное распознавание речи. Выберите другой язык или браузер.');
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
      if (!navigator.mediaDevices?.getUserMedia) throw new UserError('Для доступа к микрофону откройте сайт по HTTPS в браузере с поддержкой записи звука.');
      if (!window.AudioContext && !window.webkitAudioContext) throw new UserError('Браузер не поддерживает обработку звука. Обновите его или откройте сайт в другом браузере.');
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const resumed = audioCtx.resume();
      resumed.catch(() => {});
      setStatus('Запрашиваем доступ к микрофону…');
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      let timer;
      try {
        await Promise.race([resumed, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new UserError('Не удалось получить звук. Проверьте выбранный микрофон и попробуйте снова.')), 12000);
        })]);
      } finally { clearTimeout(timer); }
      const language = dom.langSelect.value;
      if (!models) {
        try {
          const response = await fetch('/speech-models.json');
          if (!response.ok) throw new Error(response.status);
          models = await response.json();
        } catch (error) {
          console.warn('Ошибка загрузки списка языковых моделей', error);
          throw new UserError('Не удалось загрузить список языковых моделей. Проверьте подключение к интернету и попробуйте снова.');
        }
      }
      const name = models[language.split('-')[0]];
      let local = false;
      if (name) {
        try { await loadModel(name); local = true; }
        catch (error) {
          console.warn('Ошибка загрузки языковой модели', error);
          const message = error instanceof UserError ? error.message : 'Не удалось загрузить языковую модель.';
          diag('Распознавание речи', message);
          if (!SR) throw new UserError(message + ' Проверьте подключение к интернету и попробуйте снова.');
          diag('Распознавание речи', 'Используем встроенную службу браузера');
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
        engine.on('error', message => {
          console.warn('Ошибка распознавания речи', message.error);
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
      dom.btnLabel.textContent = 'Остановить запись';
      dom.recordBtn.classList.add('is-recording');
      startVisualizer(mediaStream);
      setStatus('Слушаем…');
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
    dom.btnLabel.textContent = 'Начать запись';
    dom.recordBtn.classList.remove('is-recording');
    setStatus('');
  }

  function toggleRecording() {
    if (dom.recordBtn.disabled) return;
    if (recording) stopRecording();
    else startRecording();
  }

  // ---- Transcript actions ----
  const getText = () => transcript;

  function copyTranscript() {
    if (!transcript.length) { showToast('Пока нечего копировать'); return; }
    if (!navigator.clipboard?.writeText) { showToast('Буфер обмена недоступен. Выделите текст и скопируйте его вручную.'); return; }
    navigator.clipboard.writeText(getText()).then(() => showToast('Текст скопирован')).catch(() => showToast('Не удалось скопировать текст'));
  }
  function downloadTranscript() {
    if (!transcript.length) { showToast('Пока нечего скачивать'); return; }
    const now = new Date();
    const time = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }).replace(':', '-');
    const url = URL.createObjectURL(new Blob([getText()], { type: 'text/plain;charset=utf-8' }));
    Object.assign(document.createElement('a'), {
      href: url, download: `Расшифровка_${now.toLocaleDateString('ru-RU')}_${time}.txt`
    }).click();
    URL.revokeObjectURL(url);
    showToast('Скачивание началось');
  }
  function clearTranscript() {
    transcript = ''; interimEl = null; partial = '';
    saveTranscript();
    dom.transcriptBody.replaceChildren(dom.placeholder);
    showToast('Текст очищен');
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

  // Toggle diag panel
  const diagToggle = $('diagToggle');
  if (diagToggle && dom.diagPanel) {
    diagToggle.addEventListener('click', () => {
      const hidden = dom.diagPanel.style.display === 'none';
      dom.diagPanel.style.display = hidden ? 'block' : 'none';
      diagToggle.setAttribute('aria-expanded', String(hidden));
      diagToggle.textContent = hidden ? 'Скрыть диагностику' : 'Диагностика';
    });
  }

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();

