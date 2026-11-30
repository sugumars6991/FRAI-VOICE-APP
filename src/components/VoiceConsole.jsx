import React from 'react';
import { Mic, MicOff, Volume2 } from 'lucide-react';

export const SAMPLE_TANGLISH_PROMPTS = [
  {
    shortLabel: 'Tambaram A55 + Cash Lock',
    query:
      'Tambaram branch-la Samsung A55 stock evlo irukku? Slow-moving cash evlo lock aayirukku?',
  },
  {
    shortLabel: 'Innaiku Total Sales',
    query: 'Innaiku total sales evlo? Endha branch low-aa irukku?',
  },
  {
    shortLabel: 'Transfer Message Anuppu',
    query: 'Okay, transfer message anuppu',
  },
  {
    shortLabel: 'Samsung A Series (Ambiguity)',
    query: 'Samsung A series stock sollu',
  },
];

export default function VoiceConsole({
  voiceState,
  transcript,
  speechSupported,
  onMicPress,
  onSampleClick,
}) {
  const isListening = voiceState === 'listening';
  const isSpeaking = voiceState === 'speaking';
  const isThinking = voiceState === 'thinking';

  return (
    <section className="voice-console" aria-label="Tanglish voice controls">
      <div className="samples-section">
        <span className="samples-heading">Sample Tanglish Voice</span>
        <div className="samples-grid">
          {SAMPLE_TANGLISH_PROMPTS.map((sample) => (
            <button
              key={sample.shortLabel}
              type="button"
              className="sample-pill-btn"
              onClick={() => onSampleClick(sample.query)}
              title={sample.query}
            >
              {sample.shortLabel}
            </button>
          ))}
        </div>
      </div>

      <div className="transcript-strip" aria-live="polite">
        <span className="transcript-label">
          {isListening ? 'MIC' : isThinking ? 'AI' : isSpeaking ? 'FRAI' : 'YOU'}
        </span>
        <p className="transcript-line">
          {transcript || 'Tap mic & speak Tanglish (e.g., "Innaiku sales evlo?")'}
        </p>
      </div>

      <div className="mic-dock">
        <div
          className={`waveform-row ${
            isListening || isSpeaking || isThinking ? 'active' : ''
          }`}
        >
          <div className="wave-bars" aria-hidden="true">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
          <span className="wave-status-text">
            {isListening
              ? 'Listening...'
              : isThinking
                ? 'Thinking...'
                : isSpeaking
                  ? 'Speaking...'
                  : speechSupported
                    ? 'Push to Talk'
                    : 'Tap Samples (Mic unsupported in this browser)'}
          </span>
          {isSpeaking && <Volume2 size={13} className="wave-speaker-icon" />}
        </div>

        <button
          type="button"
          className={`ptt-mic-btn ${isListening ? 'listening' : ''} ${
            isSpeaking ? 'speaking' : ''
          }`}
          onClick={onMicPress}
          aria-label={isListening ? 'Stop listening' : 'Push to talk'}
        >
          <span className="ptt-glow-ring" aria-hidden="true" />
          {isListening ? <MicOff size={28} /> : <Mic size={28} />}
        </button>
      </div>
    </section>
  );
}
