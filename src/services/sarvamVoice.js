/**
 * Sarvam AI Voice & Translation Pipeline:
 *   - STT: `saaras:v4` (mode: "codemix" + top 50 keyterms)
 *   - Translate: `mayura:v1` (mode: "modern-colloquial", target_language_code: "ta-IN")
 *   - TTS: `bulbul:v4-flash` (with `bulbul:v3` cascade)
 *   - Bulletproof 6-second timeout & silent browser Web Speech API fallback.
 */

import {
  isSpeechRecognitionSupported,
  speakReply,
  stopSpeaking as stopWebSpeechSpeaking,
} from '../engine/voiceService.js';
import { getTopVoiceKeyterms } from './shopTools.js';

const SARVAM_STT_URL = 'https://api.sarvam.ai/speech-to-text';
const SARVAM_TTS_URL = 'https://api.sarvam.ai/text-to-speech';
const SARVAM_TRANSLATE_URL = 'https://api.sarvam.ai/translate';
const SARVAM_TIMEOUT_MS = 6000;
const SARVAM_TTS_TIMEOUT_MS = 10000;
const SILENCE_SUBMIT_MS = 1500;
const MAX_LISTEN_MS = 12000;

let activeAudio = null;
let activeAudioUrl = null;
let activeRecorderCtrl = null;
let activeMicMeterStop = null;
let sarvamTtsDisabledForSession = false;

export function getSarvamApiKey() {
  const key = import.meta.env?.VITE_SARVAM_API_KEY;
  if (key && typeof key === 'string' && key.trim().length > 8) {
    return key.trim();
  }
  return '';
}

function cleanTextForSpeech(text) {
  return String(text || '')
    .replace(/[*_`#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function intBelow100ToWords(n) {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const r = n % 10;
  return r > 0 ? `${TENS[t]} ${ONES[r]}` : TENS[t];
}

function intBelow1000ToWords(n) {
  if (n < 100) return intBelow100ToWords(n);
  const h = Math.floor(n / 100);
  const r = n % 100;
  return r > 0 ? `${ONES[h]} hundred ${intBelow100ToWords(r)}` : `${ONES[h]} hundred`;
}

function integerToIndianEnglishWords(num) {
  const n = Math.floor(Math.abs(Number(num) || 0));
  if (n === 0) return 'zero';
  if (n >= 10000000) {
    const crores = Math.floor(n / 10000000);
    const rem = n % 10000000;
    return rem > 0
      ? `${integerToIndianEnglishWords(crores)} crore ${integerToIndianEnglishWords(rem)}`
      : `${integerToIndianEnglishWords(crores)} crore`;
  }
  if (n >= 100000) {
    const lakhs = Math.floor(n / 100000);
    const rem = n % 100000;
    return rem > 0
      ? `${intBelow100ToWords(lakhs)} lakh ${integerToIndianEnglishWords(rem)}`
      : `${intBelow100ToWords(lakhs)} lakh`;
  }
  if (n >= 1000) {
    const thousands = Math.floor(n / 1000);
    const rem = n % 1000;
    return rem > 0
      ? `${intBelow100ToWords(thousands)} thousand ${intBelow1000ToWords(rem)}`
      : `${intBelow100ToWords(thousands)} thousand`;
  }
  return intBelow1000ToWords(n);
}

function decimalDigitsToWords(decStr) {
  return decStr
    .split('')
    .map((d) => ONES[Number(d)] || d)
    .join(' ');
}

function numberStringToEnglishWords(rawNumStr) {
  const clean = String(rawNumStr || '').replace(/,/g, '');
  if (!clean || Number.isNaN(Number(clean))) return rawNumStr;
  const [intPart, decPart] = clean.split('.');
  const intWords = integerToIndianEnglishWords(Number(intPart));
  if (decPart !== undefined && decPart.length > 0) {
    const trimmedDec = decPart.replace(/0+$/, '');
    if (!trimmedDec) return intWords;
    return `${intWords} point ${decimalDigitsToWords(trimmedDec)}`;
  }
  return intWords;
}

function currencyToEnglishSpeech(rawNumStr) {
  const numeric = Number.parseFloat(String(rawNumStr || '').replace(/,/g, ''));
  if (!Number.isFinite(numeric)) return rawNumStr;

  if (numeric >= 10000000) {
    const croreRounded = (numeric / 10000000).toFixed(2).replace(/\.?0+$/, '');
    return `${numberStringToEnglishWords(croreRounded)} crore rupees`;
  }
  if (numeric >= 100000) {
    const lakhRounded = (numeric / 100000).toFixed(2).replace(/\.?0+$/, '');
    return `${numberStringToEnglishWords(lakhRounded)} lakh rupees`;
  }
  return `${numberStringToEnglishWords(String(rawNumStr))} rupees`;
}

/**
 * Converts digits, INR currency amounts, percentages, and model specs into spoken English
 * words so Sarvam `bulbul:v4-flash` (`ta-IN`) pronounces every number in English instead
 * of Tamil number words. Used ONLY for TTS audio input; never mutates UI text.
 */
export function convertNumbersToEnglishSpeech(text) {
  let out = String(text || '');
  if (!out) return '';

  // 1. INR Currency (e.g., ₹2,54,47,812 -> two point five four crore rupees; ₹12,550 -> twelve thousand five hundred fifty rupees)
  out = out.replace(/(?:₹|Rs\.?|INR)\s*([\d,]+(?:\.\d+)?)/gi, (_, num) =>
    currencyToEnglishSpeech(num)
  );

  // 2. Percentages (e.g., 14.5% -> fourteen point five percent)
  out = out.replace(/([\d,]+(?:\.\d+)?)\s*%/g, (_, num) =>
    `${numberStringToEnglishWords(num)} percent`
  );

  // 3. Common electronics specs attached to numbers (e.g., 45W -> forty five watt, 128GB -> one hundred twenty eight GB)
  out = out.replace(/\b(\d+)\s*[wW]\b/g, (_, num) => `${numberStringToEnglishWords(num)} watt`);
  out = out.replace(/\b(\d+)\s*(GB|TB|MB)\b/gi, (_, num, unit) => `${numberStringToEnglishWords(num)} ${unit.toUpperCase()}`);
  out = out.replace(/\b(\d+)\s*mAh\b/gi, (_, num) => `${numberStringToEnglishWords(num)} mAh`);
  out = out.replace(/\b(\d+)\s*K\b/g, (_, num) => `${numberStringToEnglishWords(num)} K`);

  // 4. Alphanumeric branch/model codes (e.g., B9 -> B nine, A55 -> A fifty five, T200 -> T two hundred)
  out = out.replace(/\b([A-Za-z]{1,4})(\d+)\b/g, (_, prefix, digits) =>
    `${prefix} ${numberStringToEnglishWords(digits)}`
  );
  out = out.replace(/\b(\d+)([A-Za-z]{1,3})\b/g, (_, digits, suffix) =>
    `${numberStringToEnglishWords(digits)} ${suffix}`
  );

  // 5. All remaining standalone numbers/decimals (e.g., 10 -> ten, 30 -> thirty)
  out = out.replace(/(?<![A-Za-z0-9.])([\d,]+(?:\.\d+)?)(?![A-Za-z0-9.])/g, (_, num) =>
    numberStringToEnglishWords(num)
  );

  return out.replace(/\s+/g, ' ').trim();
}

function fetchWithTimeout(url, options, timeoutMs = SARVAM_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const err = new Error(`Request timed out after ${timeoutMs}ms`);
    err.name = 'TimeoutError';
    controller.abort(err);
  }, timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() =>
    clearTimeout(timer)
  );
}

function base64ToBlob(base64, mimeType = 'audio/wav') {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export function stopAllVoiceOutput() {
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // Ignore audio pause errors
    }
    activeAudio = null;
  }
  if (activeAudioUrl) {
    try {
      URL.revokeObjectURL(activeAudioUrl);
    } catch {
      // Ignore revoke errors
    }
    activeAudioUrl = null;
  }
  stopWebSpeechSpeaking();
}

export function stopActiveVoiceCapture() {
  if (activeMicMeterStop) {
    activeMicMeterStop();
    activeMicMeterStop = null;
  }
  if (activeRecorderCtrl) {
    activeRecorderCtrl.stop();
    activeRecorderCtrl = null;
  }
}

/**
 * Starts a real-time microphone volume monitor (0..100) using getUserMedia + AnalyserNode.
 * Runs independently so SpeechRecognition still works even if getUserMedia is unavailable.
 */
export function startMicLevelMonitor(onLevel) {
  if (activeMicMeterStop) {
    activeMicMeterStop();
    activeMicMeterStop = null;
  }

  if (
    typeof window === 'undefined' ||
    !navigator?.mediaDevices?.getUserMedia
  ) {
    onLevel?.(0);
    return () => {};
  }

  let stopped = false;
  let rafId = null;
  let stream = null;
  let audioCtx = null;

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      stream = null;
    }
    if (audioCtx) {
      try {
        audioCtx.close();
      } catch {
        // Ignore AudioContext close errors
      }
      audioCtx = null;
    }
    onLevel?.(0);
  };

  navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((micStream) => {
      if (stopped) {
        for (const t of micStream.getTracks()) t.stop();
        return;
      }
      stream = micStream;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;

      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(micStream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      const dataArray = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (stopped) return;
        analyser.getByteTimeDomainData(dataArray);
        let sumSq = 0;
        for (let i = 0; i < dataArray.length; i++) {
          const norm = (dataArray[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / dataArray.length);
        // Scale conversational speech RMS (~0.015 - 0.25) smoothly to 0..100
        const levelPct = Math.min(100, Math.max(0, Math.round(rms * 420)));
        onLevel?.(levelPct);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    })
    .catch(() => {
      // Silently ignore meter failures so SpeechRecognition still proceeds
      onLevel?.(0);
    });

  activeMicMeterStop = cleanup;
  return cleanup;
}

/**
 * Translates crisp English retail reply into natural spoken Chennai Tamil/Tanglish
 * using Sarvam `mayura:v1` (`mode: "modern-colloquial"`, `target_language_code: "ta-IN"`).
 * Preserves numeric integrity; returns null on failure so caller can fall back cleanly.
 */
export async function translateToModernColloquialTamil(englishText) {
  const apiKey = getSarvamApiKey();
  const cleaned = cleanTextForSpeech(englishText);
  if (!apiKey || !cleaned) return null;

  try {
    const res = await fetchWithTimeout(
      SARVAM_TRANSLATE_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-subscription-key': apiKey,
        },
        body: JSON.stringify({
          input: cleaned.slice(0, 950),
          source_language_code: 'en-IN',
          target_language_code: 'ta-IN',
          model: 'mayura:v1',
          mode: 'modern-colloquial',
        }),
      },
      5000
    );

    if (!res.ok) return null;
    const data = await res.json();
    const translated = String(data?.translated_text || '').trim();
    if (!translated) return null;

    // Guard against stray scale words not present in source English
    if (/\b(crore|lakh)\b/i.test(translated) && !/\b(crore|lakh)\b/i.test(cleaned)) {
      return null;
    }

    return translated;
  } catch {
    return null;
  }
}

/**
 * Transcribes recorded audio via Sarvam saaras:v4 (mode: codemix + top 50 keyterms).
 */
async function transcribeWithSarvam(audioBlob, languageMode = 'tanglish') {
  const apiKey = getSarvamApiKey();
  if (!apiKey) throw new Error('Missing Sarvam API key');

  const keyterms = await getTopVoiceKeyterms(50);
  const ext = audioBlob.type.includes('mp4') ? 'mp4' : audioBlob.type.includes('ogg') ? 'ogg' : 'webm';
  const form = new FormData();
  form.append('file', audioBlob, `frai_query.${ext}`);
  form.append('model', 'saaras:v4');
  form.append('mode', 'codemix');
  form.append('language_code', languageMode === 'en-IN' ? 'en-IN' : 'ta-IN');
  form.append('keyterms', JSON.stringify(keyterms));

  const res = await fetchWithTimeout(SARVAM_STT_URL, {
    method: 'POST',
    headers: {
      'api-subscription-key': apiKey,
    },
    body: form,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(`Sarvam STT HTTP ${res.status}: ${errBody.slice(0, 140)}`);
  }

  const data = await res.json();
  const transcript = String(data?.transcript || '').trim();
  if (!transcript) {
    throw new Error('Sarvam STT returned empty transcript');
  }
  return transcript;
}

/**
 * Starts instant live-typing voice capture:
 *  - Primary: browser `SpeechRecognition` (`interimResults = true`, `continuous = false`)
 *    streaming every spoken word live and auto-submitting on `onend` or manual `stop()`.
 *  - Fallback: `MediaRecorder` -> Sarvam `saaras:v4` if `SpeechRecognition` is unsupported.
 */
export function startVoiceCapture({
  languageMode = 'tanglish',
  onInterim,
  onProcessing,
  onFinal,
  onLevel,
  onError,
  onEnd,
}) {
  stopAllVoiceOutput();
  const stopMeter = startMicLevelMonitor(onLevel);

  const Recognition =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;

  // Primary Engine: Browser SpeechRecognition for instant word-by-word live typing
  if (Recognition) {
    const isTanglish =
      String(languageMode || '').trim().toLowerCase() === 'tanglish' ||
      languageMode === 'ta-IN';

    const recognition = new Recognition();
    recognition.lang = isTanglish ? 'ta-IN' : 'en-IN';
    recognition.interimResults = true;
    recognition.continuous = isTanglish;
    recognition.maxAlternatives = 1;

    let committedTranscript = '';
    let latestTranscript = '';
    let latestConfidence = 0.95;
    let submitted = false;
    let aborted = false;
    let manuallyStopped = false;
    let silenceTimer = null;
    let maxListenTimer = null;

    const clearTimers = () => {
      if (silenceTimer) {
        clearTimeout(silenceTimer);
        silenceTimer = null;
      }
      if (maxListenTimer) {
        clearTimeout(maxListenTimer);
        maxListenTimer = null;
      }
    };

    const finalizeIfNeeded = () => {
      clearTimers();
      stopMeter();
      if (aborted || submitted) return false;
      const cleaned = latestTranscript.trim();
      if (!cleaned) return false;
      submitted = true;
      onFinal?.(cleaned, latestConfidence, 'web_speech_live');
      return true;
    };

    const stopAndSubmit = () => {
      manuallyStopped = true;
      clearTimers();
      try {
        recognition.stop();
      } catch {
        // Ignore if already stopped
      }
      const didSubmit = finalizeIfNeeded();
      onEnd?.(didSubmit || submitted);
    };

    const resetSilenceTimer = () => {
      if (!isTanglish || aborted || submitted || manuallyStopped) return;
      if (silenceTimer) {
        clearTimeout(silenceTimer);
      }
      silenceTimer = setTimeout(() => {
        silenceTimer = null;
        stopAndSubmit();
      }, SILENCE_SUBMIT_MS);
    };

    recognition.onresult = (event) => {
      let sessionCombined = '';
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        const piece = res[0]?.transcript || '';
        sessionCombined += (sessionCombined ? ' ' : '') + piece.trim();
        if (res.isFinal && typeof res[0]?.confidence === 'number') {
          latestConfidence = res[0].confidence;
        }
      }
      latestTranscript = [committedTranscript, sessionCombined]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (latestTranscript) {
        onInterim?.(latestTranscript);
      }
      if (isTanglish && sessionCombined.trim()) {
        resetSilenceTimer();
      }
    };

    recognition.onerror = (event) => {
      const code = event?.error || 'unknown';
      // Ignore benign 'aborted' / 'no-speech' errors when user stops manually or already spoke
      if (code === 'aborted' && (latestTranscript.trim() || manuallyStopped)) return;
      if (code === 'no-speech' && latestTranscript.trim()) return;
      clearTimers();
      stopMeter();
      if (!submitted) {
        onError?.(code);
      }
    };

    recognition.onend = () => {
      // In Tanglish mode, keep listening across brief browser pauses until 1.5s silence elapses or user stops
      if (isTanglish && !aborted && !submitted && !manuallyStopped && silenceTimer !== null) {
        committedTranscript = latestTranscript;
        try {
          recognition.start();
          return;
        } catch {
          // Fall through and finalize if restart is rejected
        }
      }
      const didSubmit = finalizeIfNeeded();
      onEnd?.(didSubmit || submitted);
    };

    try {
      recognition.start();
      maxListenTimer = setTimeout(() => {
        maxListenTimer = null;
        stopAndSubmit();
      }, MAX_LISTEN_MS);
    } catch {
      clearTimers();
      stopMeter();
      onError?.('start-failed');
      return { stop: () => {}, abort: () => {} };
    }

    const controller = {
      stop() {
        stopAndSubmit();
      },
      abort() {
        aborted = true;
        manuallyStopped = true;
        clearTimers();
        stopMeter();
        try {
          recognition.abort();
        } catch {
          // Ignore if already aborted
        }
      },
    };

    activeRecorderCtrl = controller;
    return controller;
  }

  // Fallback Engine (e.g., Firefox): MediaRecorder -> Sarvam saaras:v4
  const sarvamKey = getSarvamApiKey();
  const canRecordAudio =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator?.mediaDevices?.getUserMedia);

  if (!sarvamKey || !canRecordAudio) {
    stopMeter();
    onError?.('unsupported');
    return { stop: () => {}, abort: () => {} };
  }

  let mediaRecorder = null;
  let mediaStream = null;
  let chunks = [];
  let finalized = false;
  let autoStopTimer = null;
  let aborted = false;

  const cleanupStream = () => {
    stopMeter();
    if (autoStopTimer) {
      clearTimeout(autoStopTimer);
      autoStopTimer = null;
    }
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      mediaStream = null;
    }
  };

  navigator.mediaDevices
    .getUserMedia({ audio: true })
    .then((stream) => {
      if (aborted) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      mediaStream = stream;

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      mediaRecorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      chunks = [];
      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      mediaRecorder.onstop = async () => {
        cleanupStream();
        if (aborted || finalized) return;

        const blob = new Blob(chunks, { type: mediaRecorder?.mimeType || 'audio/webm' });
        if (blob.size < 400) {
          onEnd?.(false);
          return;
        }

        onProcessing?.();
        try {
          const transcript = await transcribeWithSarvam(blob, languageMode);
          finalized = true;
          onFinal?.(transcript, 1, 'sarvam_saaras_v4');
          onEnd?.(true);
        } catch (err) {
          console.warn('Sarvam STT fallback error:', err?.message || err);
          onError?.('stt-failed');
        }
      };

      mediaRecorder.start();
      autoStopTimer = setTimeout(() => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
        }
      }, 10000);
    })
    .catch((err) => {
      cleanupStream();
      const errName = String(err?.name || '');
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        onError?.('not-allowed');
        return;
      }
      onError?.('mic-unavailable');
    });

  const controller = {
    stop() {
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        mediaRecorder.stop();
      } else {
        cleanupStream();
        onEnd?.(false);
      }
    },
    abort() {
      aborted = true;
      if (mediaRecorder && mediaRecorder.state === 'recording') {
        try {
          mediaRecorder.stop();
        } catch {
          // Ignore
        }
      }
      cleanupStream();
    },
  };

  activeRecorderCtrl = controller;
  return controller;
}

async function requestSarvamTts(text, { apiKey, targetLang, model, speaker }) {
  const isMaleVoice = speaker === 'aditya' || speaker === 'aravind';
  const payload =
    model === 'bulbul:v4-flash'
      ? {
          text,
          target_language_code: targetLang,
          model: 'bulbul:v4-flash',
          speaker: isMaleVoice ? 'aravind_ta_ads' : 'simran_en_customer',
          pace: 1.0,
        }
      : {
          text,
          target_language_code: targetLang,
          model: 'bulbul:v3',
          speaker: isMaleVoice ? 'aditya' : 'simran',
          pace: 1.0,
          temperature: 0.7,
        };

  const res = await fetchWithTimeout(
    SARVAM_TTS_URL,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-subscription-key': apiKey,
      },
      body: JSON.stringify(payload),
    },
    SARVAM_TTS_TIMEOUT_MS
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Sarvam TTS (${model}) HTTP ${res.status}: ${errText.slice(0, 120)}`);
  }

  const data = await res.json();
  const audioB64 = data?.audios?.[0];
  if (!audioB64) {
    throw new Error(`Sarvam TTS (${model}) returned empty audio`);
  }
  return { audioB64, model };
}

/**
 * Speaks FRAI's reply via Sarvam `bulbul:v4-flash` (with `bulbul:v3` cascade).
 * Silently falls back to browser SpeechSynthesis on timeout (>6s), CORS, or error,
 * and reports `'Sarvam Voice'` or `'Browser Fallback'` via `onProvider`.
 */
export async function speakFraiReply(
  text,
  {
    speaker = 'simran',
    languageMode = 'tanglish',
    onStart,
    onEnd,
    onProvider,
  } = {}
) {
  stopAllVoiceOutput();
  const cleaned = cleanTextForSpeech(text);
  if (!cleaned) {
    onEnd?.();
    return;
  }

  const apiKey = getSarvamApiKey();
  if (!apiKey || sarvamTtsDisabledForSession) {
    onProvider?.({ provider: 'Browser Fallback', model: 'web-speech' });
    speakReply(cleaned, { onStart, onEnd });
    return;
  }

  const targetLang = languageMode === 'en-IN' ? 'en-IN' : 'ta-IN';
  const sarvamSpeechText = convertNumbersToEnglishSpeech(cleaned).slice(0, 2400);

  try {
    let ttsResult;
    try {
      ttsResult = await requestSarvamTts(sarvamSpeechText, {
        apiKey,
        targetLang,
        model: 'bulbul:v4-flash',
        speaker,
      });
    } catch (v4Err) {
      const msg = String(v4Err?.message || v4Err || '');
      if (
        v4Err?.name === 'TimeoutError' ||
        v4Err?.name === 'AbortError' ||
        /fetch|cors|network|abort|timeout|timed out/i.test(msg)
      ) {
        throw v4Err;
      }
      // Cascade to bulbul:v3 if v4-flash returns an HTTP/model validation error
      ttsResult = await requestSarvamTts(sarvamSpeechText, {
        apiKey,
        targetLang,
        model: 'bulbul:v3',
        speaker,
      });
    }

    const blob = base64ToBlob(ttsResult.audioB64, 'audio/wav');
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudio = audio;
    activeAudioUrl = url;

    audio.onplay = () => {
      onProvider?.({ provider: 'Sarvam Voice', model: ttsResult.model });
      onStart?.();
    };
    audio.onended = () => {
      if (activeAudio === audio) activeAudio = null;
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      onEnd?.();
    };
    audio.onerror = () => {
      if (activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        activeAudioUrl = null;
      }
      activeAudio = null;
      onProvider?.({ provider: 'Browser Fallback', model: 'web-speech' });
      speakReply(cleaned, { onStart, onEnd });
    };

    await audio.play();
  } catch (err) {
    const msg = String(err?.message || err || '');
    const isTimeout =
      err?.name === 'TimeoutError' ||
      err?.name === 'AbortError' ||
      /timeout|timed out|abort/i.test(msg);

    if (isTimeout) {
      console.warn('Sarvam TTS timed out after 10s — falling back to text-only reply.');
      onProvider?.({ provider: 'Text Only', model: 'timeout' });
      onEnd?.();
      return;
    }

    if (/fetch|cors|network/i.test(msg)) {
      sarvamTtsDisabledForSession = true;
    }
    console.warn('Sarvam TTS silent fallback to Browser Fallback:', msg);
    onProvider?.({ provider: 'Browser Fallback', model: 'web-speech' });
    speakReply(cleaned, { onStart, onEnd });
  }
}

export function isVoiceSupported() {
  const hasMedia =
    typeof navigator !== 'undefined' && Boolean(navigator?.mediaDevices?.getUserMedia);
  return hasMedia || isSpeechRecognitionSupported();
}
