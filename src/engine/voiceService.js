/**
 * Browser Web Speech API wrapper (SpeechRecognition + SpeechSynthesis)
 * Configured for Indian English / Tanglish (`en-IN` with `ta-IN` fallback)
 * with natural female Indian English / English voice prioritization.
 */

export const VOICE_STORAGE_KEY = 'frai_preferred_voice';

export function isSpeechRecognitionSupported() {
  if (typeof window === 'undefined') return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function isSpeechSynthesisSupported() {
  if (typeof window === 'undefined') return false;
  return 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined';
}

export function getStoredVoiceName() {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(VOICE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveVoiceName(voiceId) {
  if (typeof window === 'undefined') return;
  try {
    const cleaned = String(voiceId || '').trim();
    if (!cleaned) {
      window.localStorage.removeItem(VOICE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(VOICE_STORAGE_KEY, cleaned);
    }
  } catch {
    // Ignore storage errors
  }
}

/**
 * Scores a SpeechSynthesisVoice to prefer natural female Indian English / English voices.
 */
function scoreVoice(voice) {
  const name = (voice.name || '').toLowerCase();
  const lang = (voice.lang || '').toLowerCase();
  let score = 0;

  if (name.includes('neerja')) score += 120;
  if (name.includes('natural')) score += 85;
  if (name.includes('google')) score += 80;
  if (name.includes('heera')) score += 70;
  if (name.includes('samantha')) score += 65;
  if (name.includes('zira')) score += 60;

  if (
    name.includes('female') ||
    name.includes('veena') ||
    name.includes('vani') ||
    name.includes('pallavi') ||
    name.includes('lekha') ||
    name.includes('priya') ||
    name.includes('kanya')
  ) {
    score += 30;
  }

  if (lang === 'en-in' || lang.startsWith('en-in')) score += 50;
  else if (lang === 'ta-in' || lang.startsWith('ta-in')) score += 40;
  else if (lang.startsWith('en')) score += 20;

  if (
    /\bmale\b/.test(name) ||
    name.includes('ravi') ||
    name.includes('prabhat') ||
    name.includes('valluvar') ||
    name.includes('david') ||
    name.includes('mark')
  ) {
    score -= 35;
  }

  return score;
}

/**
 * Returns browser voices sorted with Indian / English natural voices first.
 */
export function getAvailableVoices() {
  if (!isSpeechSynthesisSupported()) return [];
  const voices = window.speechSynthesis.getVoices() || [];
  return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
}

/**
 * Picks either the user-selected voice from localStorage or the best natural voice.
 */
export function selectBestVoice(voices, preferredVoiceId = '') {
  if (!voices || voices.length === 0) return null;

  if (preferredVoiceId) {
    const manual = voices.find(
      (v) => v.voiceURI === preferredVoiceId || v.name === preferredVoiceId
    );
    if (manual) return manual;
  }

  const sorted = [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
  return sorted[0] || null;
}

/**
 * Starts a one-shot push-to-talk speech recognition session.
 * Returns a controller with `.stop()` and `.abort()`.
 */
export function startListening({
  lang = 'en-IN',
  onInterim,
  onFinal,
  onError,
  onEnd,
}) {
  const Recognition =
    typeof window !== 'undefined'
      ? window.SpeechRecognition || window.webkitSpeechRecognition
      : null;

  if (!Recognition) {
    onError?.('unsupported');
    return null;
  }

  const recognition = new Recognition();
  recognition.lang = lang;
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 3;

  let finalized = false;

  recognition.onresult = (event) => {
    let interimTranscript = '';
    let finalTranscript = '';
    let bestConfidence = 1;

    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result[0]?.transcript || '';
      if (result.isFinal) {
        finalTranscript += text;
        bestConfidence = result[0]?.confidence ?? 0.9;
      } else {
        interimTranscript += text;
      }
    }

    if (interimTranscript && onInterim) {
      onInterim(interimTranscript.trim());
    }

    if (finalTranscript && !finalized) {
      finalized = true;
      onFinal?.(finalTranscript.trim(), bestConfidence);
    }
  };

  recognition.onerror = (event) => {
    onError?.(event.error || 'unknown');
  };

  recognition.onend = () => {
    onEnd?.(finalized);
  };

  try {
    recognition.start();
  } catch {
    onError?.('start-failed');
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // Ignore if already stopped
      }
    },
    abort: () => {
      try {
        recognition.abort();
      } catch {
        // Ignore if already aborted
      }
    },
  };
}

/**
 * Speaks FRAI's Tanglish reply aloud using Web Speech Synthesis.
 */
export function speakReply(text, { onStart, onEnd, voiceName } = {}) {
  if (!isSpeechSynthesisSupported() || !text) {
    onEnd?.();
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new window.SpeechSynthesisUtterance(text);

    const voices = window.speechSynthesis.getVoices();
    const activeVoiceId =
      voiceName !== undefined ? voiceName : getStoredVoiceName();
    const preferredVoice = selectBestVoice(voices, activeVoiceId);

    if (preferredVoice) {
      utterance.voice = preferredVoice;
      utterance.lang = preferredVoice.lang;
    } else {
      utterance.lang = 'en-IN';
    }

    utterance.rate = 1.0;
    utterance.pitch = 1.05;

    utterance.onstart = () => onStart?.();
    utterance.onend = () => onEnd?.();
    utterance.onerror = () => onEnd?.();

    onStart?.();
    window.speechSynthesis.speak(utterance);
  } catch {
    onEnd?.();
  }
}

export function stopSpeaking() {
  if (isSpeechSynthesisSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore
    }
  }
}
