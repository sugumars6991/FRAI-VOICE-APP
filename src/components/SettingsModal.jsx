import React, { useEffect, useState } from 'react';
import { X, KeyRound, Check, Trash2, Shield, Volume2 } from 'lucide-react';
import {
  getAvailableVoices,
  getStoredVoiceName,
  isSpeechSynthesisSupported,
  saveVoiceName,
  speakReply,
} from '../engine/voiceService.js';

export default function SettingsModal({
  isOpen,
  onClose,
  currentKey,
  onSaveKey,
  onClearKey,
}) {
  const [draftKey, setDraftKey] = useState(currentKey || '');
  const [draftVoice, setDraftVoice] = useState(() => getStoredVoiceName());
  const [voices, setVoices] = useState(() => getAvailableVoices());

  useEffect(() => {
    if (!isOpen) return undefined;
    setDraftKey(currentKey || '');
    setDraftVoice(getStoredVoiceName());
    setVoices(getAvailableVoices());

    if (!isSpeechSynthesisSupported()) return undefined;
    const handleVoicesChanged = () => {
      setVoices(getAvailableVoices());
    };
    window.speechSynthesis.addEventListener?.('voiceschanged', handleVoicesChanged);
    return () => {
      window.speechSynthesis.removeEventListener?.(
        'voiceschanged',
        handleVoicesChanged
      );
    };
  }, [isOpen, currentKey]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    onSaveKey(draftKey.trim());
    saveVoiceName(draftVoice);
    onClose();
  };

  const handleTestVoice = () => {
    speakReply('Vanakkam! Naan FRAI, unga retail voice manager.', {
      voiceName: draftVoice,
    });
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-row">
            <KeyRound size={16} className="modal-icon" />
            <div>
              <h2 id="settings-modal-title">Voice Engine Settings</h2>
              <p className="modal-sub">Voice Selection &amp; Optional Gemini Key</p>
            </div>
          </div>

          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close settings modal"
          >
            <X size={16} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="settings-form">
          <label htmlFor="voice-select" className="settings-label">
            Voice
          </label>
          <div className="voice-select-row">
            <select
              id="voice-select"
              className="settings-input voice-select"
              value={draftVoice}
              onChange={(e) => setDraftVoice(e.target.value)}
            >
              <option value="">Auto (Best Natural Female Voice)</option>
              {voices.map((v) => (
                <option key={v.voiceURI || v.name} value={v.voiceURI || v.name}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn-test-voice"
              onClick={handleTestVoice}
              title="Preview selected voice"
            >
              <Volume2 size={14} />
              <span>Test Voice</span>
            </button>
          </div>

          <label htmlFor="gemini-key-input" className="settings-label">
            Gemini API Key (Optional)
          </label>
          <input
            id="gemini-key-input"
            type="password"
            className="settings-input"
            placeholder="AIza... (leave empty for local engine)"
            value={draftKey}
            onChange={(e) => setDraftKey(e.target.value)}
            autoComplete="off"
          />

          <div className="settings-privacy-note">
            <Shield size={13} />
            <span>
              Stored only in your browser&apos;s <code>localStorage</code>. All
              stock &amp; sales math remains 100% deterministic in{' '}
              <code>inventoryEngine.js</code>.
            </span>
          </div>

          <div className="settings-actions">
            <button type="submit" className="btn-save-key">
              <Check size={14} />
              <span>Save Settings</span>
            </button>

            {currentKey && (
              <button
                type="button"
                className="btn-clear-key"
                onClick={() => {
                  setDraftKey('');
                  onClearKey();
                  onClose();
                }}
              >
                <Trash2 size={14} />
                <span>Clear</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
