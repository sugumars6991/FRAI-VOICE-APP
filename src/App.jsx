import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Link2,
  Mic,
  MicOff,
  Send,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import LiveInsightCards from './components/LiveInsightCards.jsx';
import {
  get_branch_summary,
  get_dead_stock,
  preloadShopIntelligence,
} from './services/shopTools.js';
import { askFraiAgent } from './services/geminiAgent.js';
import {
  completeBillTimeOAuthCallback,
  connectBillTimeOAuth,
  disconnectBillTimeOAuth,
  exportOAuthSessionBundle,
  getLiveMcpConfig,
  hasPendingOAuthSession,
  isBillTimeConnected,
  tryGetLiveMcpDeclarations,
} from './services/liveMcpClient.js';
import {
  isVoiceSupported,
  speakFraiReply,
  startVoiceCapture,
  stopActiveVoiceCapture,
  stopAllVoiceOutput,
} from './services/sarvamVoice.js';

const DEMO_CHIPS = [
  'Top 3 things to do today?',
  'Which branch has the most dead stock?',
  'Best stock transfers today?',
  'How is Samsung 45W charger selling?',
];

const LANGUAGE_OPTIONS = [
  { id: 'tanglish', label: 'Tanglish' },
  { id: 'en-IN', label: 'English' },
];

function OAuthCallbackView({ onDone }) {
  const [statusText, setStatusText] = useState('Completing BillTime authorization...');
  const [errorText, setErrorText] = useState('');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', 'light');
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state') || '';
    const oauthErr = params.get('error');
    const oauthErrDesc = params.get('error_description');
    const isPopup = Boolean(window.opener && window.opener !== window);

    if (oauthErr) {
      const msg = oauthErrDesc || oauthErr;
      if (isPopup) {
        window.opener.postMessage(
          { type: 'BILLTIME_OAUTH_RESULT', ok: false, error: msg },
          window.location.origin
        );
        window.close();
        return;
      }
      setErrorText(msg);
      return;
    }

    if (!code) {
      setErrorText('Missing authorization code in callback URL.');
      return;
    }

    (async () => {
      try {
        if (isPopup && !hasPendingOAuthSession()) {
          window.opener.postMessage(
            { type: 'BILLTIME_OAUTH_CODE', code, state },
            window.location.origin
          );
          setStatusText('Authorization received — returning to FRAI...');
          setTimeout(() => window.close(), 300);
          return;
        }

        await completeBillTimeOAuthCallback(code, state);

        if (isPopup) {
          window.opener.postMessage(
            {
              type: 'BILLTIME_OAUTH_RESULT',
              ok: true,
              bundle: exportOAuthSessionBundle(),
            },
            window.location.origin
          );
          setStatusText('Connected to BillTime!');
          setTimeout(() => window.close(), 250);
          return;
        }

        window.history.replaceState({}, '', '/');
        onDone(true);
      } catch (err) {
        const msg = err?.message || 'Token exchange failed';
        if (isPopup) {
          window.opener.postMessage(
            { type: 'BILLTIME_OAUTH_RESULT', ok: false, error: msg },
            window.location.origin
          );
          setTimeout(() => window.close(), 400);
          return;
        }
        setErrorText(msg);
      }
    })();
  }, [onDone]);

  return (
    <div className="cmd-viewport">
      <main className="cmd-shell">
        <section className="cmd-voice-panel cmd-oauth-card">
          <h2 style={{ margin: 0, fontSize: 18 }}>BillTime Connector</h2>
          {errorText ? (
            <>
              <p className="cmd-dim" style={{ margin: 0 }}>{errorText}</p>
              <button
                type="button"
                className="cmd-connect-btn"
                onClick={() => {
                  window.history.replaceState({}, '', '/');
                  onDone(false);
                }}
              >
                Return to FRAI
              </button>
            </>
          ) : (
            <p className="cmd-dim" style={{ margin: 0 }}>{statusText}</p>
          )}
        </section>
      </main>
    </div>
  );
}

export default function App() {
  const [isOAuthCallback, setIsOAuthCallback] = useState(
    () => typeof window !== 'undefined' && window.location.pathname.startsWith('/oauth/callback')
  );
  const [intelligenceReady, setIntelligenceReady] = useState(false);
  const [bootSummary, setBootSummary] = useState(null);
  const [billTimeConnected, setBillTimeConnected] = useState(() => isBillTimeConnected());
  const [billTimeConnecting, setBillTimeConnecting] = useState(false);

  const [languageMode, setLanguageMode] = useState(() => {
    try {
      const saved = window.localStorage.getItem('frai_language_mode');
      return saved === 'en-IN' ? 'en-IN' : 'tanglish';
    } catch {
      return 'tanglish';
    }
  });
  const [speaker, setSpeaker] = useState('simran');
  const [voiceState, setVoiceState] = useState('idle'); // 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking'
  const [activeToolPill, setActiveToolPill] = useState('');

  const [transcript, setTranscript] = useState('');
  const [textInput, setTextInput] = useState('');
  const [spokenReply, setSpokenReply] = useState('');
  const [cards, setCards] = useState([]);
  const [approvedTransferIds, setApprovedTransferIds] = useState(() => new Set());
  const [statusNotice, setStatusNotice] = useState('');
  const [isMuted, setIsMuted] = useState(false);

  const captureCtrlRef = useRef(null);
  const languageModeRef = useRef(languageMode);
  languageModeRef.current = languageMode;
  useEffect(() => {
    languageModeRef.current = languageMode;
  }, [languageMode]);
  const voiceSupported = useMemo(() => isVoiceSupported(), []);
  const liveMcpConfigured = useMemo(() => getLiveMcpConfig().configured, []);

  useEffect(() => {
    if (isOAuthCallback) return undefined;
    document.documentElement.setAttribute('data-theme', 'light');
    let cancelled = false;

    preloadShopIntelligence()
      .then(() => {
        if (cancelled) return;
        const overall = get_branch_summary();
        const dead = get_dead_stock(undefined, 4);
        setBootSummary({
          revenue6m: overall.overall_summary?.total_revenue_6m_formatted || '—',
          branchesCount: overall.branches?.length || 11,
          productsCount: overall.overall_summary?.unique_products_count || 50533,
          deadLocked: dead.total_locked_capital_formatted || '—',
        });
        setIntelligenceReady(true);
      })
      .catch((err) => {
        console.error('Failed to load shop intelligence:', err);
      });

    return () => {
      cancelled = true;
      stopActiveVoiceCapture();
      stopAllVoiceOutput();
    };
  }, [isOAuthCallback]);

  const handleConnectBillTime = async () => {
    if (billTimeConnecting) return;

    if (billTimeConnected) {
      await disconnectBillTimeOAuth();
      setBillTimeConnected(false);
      setStatusNotice('Disconnected BillTime OAuth — using local 6-month dataset.');
      return;
    }

    setStatusNotice('');
    setBillTimeConnecting(true);
    try {
      const res = await connectBillTimeOAuth();
      if (res?.status === 'connected') {
        setBillTimeConnected(true);
        const liveTools = await tryGetLiveMcpDeclarations();
        if (liveTools && liveTools.length > 0) {
          setStatusNotice(`Connected to live BillTime MCP (${liveTools.length} tools active).`);
        } else {
          setStatusNotice('BillTime connected! Local 6-month fallback remains ready.');
        }
      }
    } catch (err) {
      setBillTimeConnected(false);
      setStatusNotice(
        `${err?.message || 'BillTime OAuth unavailable'} — continuing on local 6-month dataset.`
      );
    } finally {
      setBillTimeConnecting(false);
    }
  };

  const runQuery = async (rawQuery) => {
    const query = String(rawQuery || '').trim();
    if (!query) return;

    if (voiceState === 'listening') {
      captureCtrlRef.current?.abort();
    }
    stopAllVoiceOutput();
    setStatusNotice('');
    setTranscript(query);
    setVoiceState('thinking');
    setActiveToolPill('MCP Tool: routing...');

    const currentLanguageMode = languageModeRef.current;

    const agentRes = await askFraiAgent(query, {
      languageMode: currentLanguageMode,
      onToolCall: ({ name }) => {
        setActiveToolPill(`MCP Tool: ${name}`);
      },
    });

    const executedNames = (agentRes.toolCalls || []).map((t) => t.name);
    if (executedNames.length > 0) {
      setActiveToolPill(`MCP Tool: ${executedNames.join(' + ')}`);
    } else {
      setActiveToolPill('');
    }

    // Render text reply & visual cards immediately before TTS audio downloads
    setSpokenReply(agentRes.spokenText);
    setCards(agentRes.cards || []);
    setVoiceState('idle');

    if (isMuted) {
      return;
    }

    speakFraiReply(agentRes.spokenText, {
      speaker,
      languageMode: languageModeRef.current,
      onStart: () => setVoiceState('speaking'),
      onEnd: () => setVoiceState('idle'),
    }).catch(() => {
      setVoiceState('idle');
    });
  };

  const handleMicPress = () => {
    if (voiceState === 'listening') {
      if (captureCtrlRef.current) {
        captureCtrlRef.current.stop();
      } else {
        setVoiceState('idle');
      }
      return;
    }

    if (voiceState === 'speaking') {
      stopAllVoiceOutput();
      setVoiceState('idle');
      return;
    }

    stopAllVoiceOutput();
    setStatusNotice('');

    if (!voiceSupported) {
      setStatusNotice('Microphone unsupported in this browser — use the text box or quick chips below.');
      return;
    }

    setVoiceState('listening');
    setTextInput('');
    setTranscript('');

    captureCtrlRef.current = startVoiceCapture({
      languageMode: languageModeRef.current,
      onInterim: (interim) => {
        setTextInput(interim);
        setTranscript(interim);
      },
      onProcessing: () => {
        setVoiceState('transcribing');
        setTranscript('Transcribing...');
      },
      onFinal: (finalText) => {
        setTextInput('');
        if (finalText) {
          runQuery(finalText);
        } else {
          setVoiceState('idle');
        }
      },
      onError: (errCode) => {
        setVoiceState('idle');
        if (errCode === 'not-allowed') {
          setStatusNotice('Mic permission denied. Please allow microphone access or type below.');
        } else if (errCode === 'no-speech') {
          setStatusNotice('No speech detected — tap the mic and speak closer, or type below.');
        } else {
          setStatusNotice('Could not hear clearly — try tapping the mic or using a quick demo chip.');
        }
      },
      onEnd: (wasFinalized) => {
        if (!wasFinalized) {
          setVoiceState((prev) => (prev === 'listening' || prev === 'transcribing' ? 'idle' : prev));
        }
      },
    });
  };

  const handleTextSubmit = (e) => {
    e.preventDefault();
    if (!textInput.trim()) return;
    const q = textInput.trim();
    setTextInput('');
    runQuery(q);
  };

  const handleApproveTransfer = (transferKey, t) => {
    setApprovedTransferIds((prev) => {
      const next = new Set(prev);
      next.add(transferKey);
      return next;
    });
    setStatusNotice(
      `Approved: Move ${t.recommended_units}u of ${t.product} (${t.from_branch} → ${t.to_branch}).`
    );
  };

  const handleReplayReply = () => {
    if (!spokenReply) return;
    if (voiceState === 'speaking') {
      stopAllVoiceOutput();
      setVoiceState('idle');
      return;
    }
    speakFraiReply(spokenReply, {
      speaker,
      languageMode: languageModeRef.current,
      onStart: () => setVoiceState('speaking'),
      onEnd: () => setVoiceState('idle'),
    });
  };

  const isListening = voiceState === 'listening';
  const isBusy = voiceState === 'transcribing' || voiceState === 'thinking';
  const isSpeaking = voiceState === 'speaking';

  if (isOAuthCallback) {
    return (
      <OAuthCallbackView
        onDone={(connected) => {
          setBillTimeConnected(connected || isBillTimeConnected());
          setIsOAuthCallback(false);
          if (connected) {
            setStatusNotice('Connected to live BillTime MCP!');
          }
        }}
      />
    );
  }

  return (
    <div className="cmd-viewport min-h-screen w-full">
      {/* Top Command Bar */}
      <header className="cmd-header">
        <div className="cmd-header-inner w-full max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 flex-col sm:flex-row">
          <div className="cmd-brand">
            <div className="cmd-logo">FI</div>
            <div>
              <div className="cmd-title-row">
                <h1>FRAI</h1>
                <span className="cmd-tag">For you, and Your Business</span>
              </div>
              <p className="cmd-subtitle">
                {bootSummary
                  ? `${bootSummary.branchesCount} Branches • ${bootSummary.productsCount.toLocaleString('en-IN')} Products`
                  : 'Loading BillTime ERP intelligence...'}
              </p>
            </div>
          </div>

          <div className="cmd-header-pills">
            {liveMcpConfigured && (
              <button
                type="button"
                className={`cmd-connect-btn ${billTimeConnected ? 'connected' : ''}`}
                onClick={handleConnectBillTime}
                disabled={billTimeConnecting}
                title={
                  billTimeConnected
                    ? 'Connected to live BillTime MCP (click to disconnect)'
                    : 'Connect live BillTime account via OAuth 2.0'
                }
              >
                {billTimeConnected ? (
                  <span className="cmd-status-dot" aria-hidden="true" />
                ) : (
                  <Link2 size={13} />
                )}
                <span>
                  {billTimeConnecting
                    ? 'Connecting...'
                    : billTimeConnected
                      ? 'Connected'
                      : 'Connect BillTime'}
                </span>
              </button>
            )}
            <button
              type="button"
              className="cmd-icon-btn"
              onClick={() => {
                if (isSpeaking) stopAllVoiceOutput();
                setIsMuted((m) => !m);
              }}
              title={isMuted ? 'Unmute voice output' : 'Mute voice output'}
              aria-label={isMuted ? 'Unmute voice output' : 'Mute voice output'}
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
          </div>
        </div>
      </header>

      <main className="cmd-shell w-full max-w-5xl mx-auto px-3 sm:px-6 lg:px-8 py-3 sm:py-6">

        {/* Live KPI Strip */}
        {bootSummary && (
          <section className="cmd-top-kpis grid-cols-1 sm:grid-cols-2" aria-label="6-month ERP baseline">
            <div className="cmd-top-kpi">
              <span>6M Revenue</span>
              <strong>{bootSummary.revenue6m}</strong>
            </div>
            <div className="cmd-top-kpi">
              <span>Dead Cash Locked</span>
              <strong className="cmd-text-amber">{bootSummary.deadLocked}</strong>
            </div>
          </section>
        )}

        {/* Voice Command Center */}
        <section className="cmd-voice-panel" aria-label="Voice Command Center">
          <div className="cmd-controls-row flex-wrap gap-2">
            <div className="cmd-lang-switch" role="group" aria-label="Language mode">
              {LANGUAGE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className={`cmd-lang-btn ${languageMode === opt.id ? 'active' : ''}`}
                  onClick={() => {
                    languageModeRef.current = opt.id;
                    setLanguageMode(opt.id);
                  }}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="cmd-speaker-toggle">
              <span className="cmd-dim">Voice:</span>
              <button
                type="button"
                className={`cmd-mini-toggle ${speaker === 'simran' ? 'active' : ''}`}
                onClick={() => setSpeaker('simran')}
              >
                Anjali
              </button>
              <button
                type="button"
                className={`cmd-mini-toggle ${speaker === 'aravind' ? 'active' : ''}`}
                onClick={() => setSpeaker('aravind')}
              >
                Aravind
              </button>
            </div>
          </div>

          {/* Central Tap-to-Speak Mic */}
          <div className="cmd-mic-stage">
            <button
              type="button"
              className={`cmd-mic-orb ${isListening ? 'listening' : ''} ${
                isBusy ? 'thinking' : ''
              } ${isSpeaking ? 'speaking' : ''}`}
              onClick={handleMicPress}
              disabled={!intelligenceReady}
              aria-label={isListening ? 'Stop and submit voice query' : 'Tap to speak'}
            >
              <span className="cmd-orb-ring" aria-hidden="true" />
              {isListening ? (
                <MicOff size={32} />
              ) : isSpeaking ? (
                <Square size={26} />
              ) : (
                <Mic size={32} />
              )}
            </button>

            <div className={`cmd-waveform ${isListening || isSpeaking || isBusy ? 'active' : ''}`} aria-hidden="true">
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
              <span />
            </div>

            <p className={`cmd-mic-caption ${isListening ? 'listening-pulse' : ''}`}>
              {isListening
                ? 'Listening... Speak now (tap mic again to send)'
                : voiceState === 'transcribing'
                  ? 'Finalizing transcript...'
                  : voiceState === 'thinking'
                    ? 'Querying deterministic ERP tools...'
                    : isSpeaking
                      ? 'Speaking reply... (Tap to stop)'
                      : 'Tap to Speak'}
            </p>
          </div>

          {/* Live Tool Execution Pill */}
          {activeToolPill && (
            <div className="cmd-pill-bar" aria-live="polite">
              <span className="cmd-tool-pill">
                <Cpu size={12} />
                <span>{activeToolPill}</span>
              </span>
            </div>
          )}

          {/* Transcript + Spoken Reply */}
          {(transcript || spokenReply) && (
            <div className="cmd-dialogue-box" aria-live="polite">
              {transcript && (
                <div className="cmd-dialogue-user">
                  <span className="cmd-role-tag">YOU</span>
                  <p>{transcript}</p>
                </div>
              )}
              {spokenReply && (
                <div className="cmd-dialogue-frai">
                  <div className="cmd-dialogue-frai-head">
                    <span className="cmd-role-tag cmd-role-frai">FRAI</span>
                    <button
                      type="button"
                      className="cmd-replay-btn"
                      onClick={handleReplayReply}
                    >
                      <Volume2 size={12} />
                      <span>{isSpeaking ? 'Stop' : 'Replay'}</span>
                    </button>
                  </div>
                  <p className="whitespace-pre-line">{spokenReply}</p>
                </div>
              )}
            </div>
          )}

          {statusNotice && <div className="cmd-notice">{statusNotice}</div>}

          {/* Quick-Test Demo Chips */}
          <div className="cmd-chips-wrap w-full flex-wrap gap-2">
            {DEMO_CHIPS.map((chip) => (
              <button
                key={chip}
                type="button"
                className="cmd-demo-chip w-full sm:w-auto text-xs sm:text-sm"
                disabled={!intelligenceReady || isBusy}
                onClick={() => runQuery(chip)}
              >
                {chip}
              </button>
            ))}
          </div>

          {/* Live Streaming / Backup Text Input */}
          <form className="cmd-text-form w-full gap-2" onSubmit={handleTextSubmit}>
            <input
              type="text"
              className={`cmd-text-input w-full text-xs sm:text-sm ${isListening ? 'live-streaming' : ''}`}
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                isListening
                  ? 'Listening... words appear here live as you speak'
                  : 'Ask about sales, dead stock, or transfers...'
              }
              disabled={!intelligenceReady || isBusy}
            />
            <button
              type="submit"
              className="cmd-send-btn"
              disabled={!intelligenceReady || isBusy || !textInput.trim()}
              aria-label="Send query"
            >
              <Send size={16} />
            </button>
          </form>
        </section>

        {/* Auto-Updating Visual Insight Cards */}
        <section className="cmd-cards-section" aria-label="Live Retail Insights">
          <LiveInsightCards
            cards={cards}
            approvedTransferIds={approvedTransferIds}
            onApproveTransfer={handleApproveTransfer}
          />
        </section>
      </main>
    </div>
  );
}
