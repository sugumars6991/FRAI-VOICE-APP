import React, { useEffect, useMemo, useRef, useState } from 'react';
import HeaderBar from './components/HeaderBar.jsx';
import InsightCards from './components/InsightCards.jsx';
import VoiceConsole from './components/VoiceConsole.jsx';
import DataModal from './components/DataModal.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import {
  SAMPLE_STORE_DATA,
  generateStoreCsv,
  parseStoreCsv,
} from './data/sampleStoreData.js';
import { computeStoreSnapshot } from './engine/inventoryEngine.js';
import { interpretTanglishQuery } from './engine/tanglishParser.js';
import {
  clearGeminiKey,
  getEffectiveGeminiKey,
  getStoredGeminiKey,
  queryGeminiHybrid,
  saveGeminiKey,
} from './engine/geminiService.js';
import {
  isSpeechRecognitionSupported,
  speakReply,
  startListening,
  stopSpeaking,
} from './engine/voiceService.js';

export default function App() {
  const [storeRows, setStoreRows] = useState(SAMPLE_STORE_DATA);
  const [isCustomCsv, setIsCustomCsv] = useState(false);
  const [csvError, setCsvError] = useState('');

  const [storedKey, setStoredKey] = useState(() => getStoredGeminiKey());
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem('frai_theme') === 'dark'
        ? 'dark'
        : 'light';
    } catch {
      return 'light';
    }
  });
  const [isDataModalOpen, setIsDataModalOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('frai_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  const [speechLang, setSpeechLang] = useState('en-IN');
  const [voiceState, setVoiceState] = useState('idle'); // 'idle' | 'listening' | 'thinking' | 'speaking'
  const [transcript, setTranscript] = useState('');
  const [response, setResponse] = useState(null);
  const [whatsappOpenedNotice, setWhatsappOpenedNotice] = useState('');

  const recognitionRef = useRef(null);
  const speechSupported = useMemo(() => isSpeechRecognitionSupported(), []);
  const effectiveGeminiKey = useMemo(
    () => storedKey || getEffectiveGeminiKey(),
    [storedKey]
  );
  const geminiEnabled = Boolean(effectiveGeminiKey);

  const snapshot = useMemo(() => computeStoreSnapshot(storeRows), [storeRows]);

  const executeQuery = async (queryText, confidence = 1) => {
    setWhatsappOpenedNotice('');
    setTranscript(queryText);

    let result = null;

    if (effectiveGeminiKey && confidence >= 0.35 && queryText.trim().length >= 2) {
      setVoiceState('thinking');
      const hybridResult = await queryGeminiHybrid(
        queryText,
        snapshot,
        effectiveGeminiKey
      );
      if (!hybridResult.fallbackNeeded) {
        result = hybridResult;
      }
    }

    if (!result) {
      result = interpretTanglishQuery(queryText, snapshot, { confidence });
    }

    setResponse(result);
    speakReply(result.spokenText, {
      onStart: () => setVoiceState('speaking'),
      onEnd: () => setVoiceState('idle'),
    });
  };

  const handleMicPress = () => {
    if (voiceState === 'listening') {
      recognitionRef.current?.stop();
      setVoiceState('idle');
      return;
    }

    stopSpeaking();

    if (!speechSupported) {
      setTranscript(
        'Browser mic unsupported — tap any Sample Tanglish Voice button below!'
      );
      return;
    }

    setTranscript(
      speechLang === 'ta-IN'
        ? 'Listening in Tamil / Tanglish...'
        : 'Listening in Tanglish (en-IN)...'
    );
    setVoiceState('listening');

    recognitionRef.current = startListening({
      lang: speechLang,
      onInterim: (interim) => {
        setTranscript(interim);
      },
      onFinal: (finalText, confidence) => {
        setVoiceState('idle');
        executeQuery(finalText, confidence);
      },
      onError: (errCode) => {
        setVoiceState('idle');
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          setTranscript('Mic permission denied — allow mic or tap sample buttons.');
          return;
        }
        const noiseResult = interpretTanglishQuery('', snapshot, { confidence: 0 });
        setTranscript('Audio unclear — try speaking again');
        setResponse(noiseResult);
        speakReply(noiseResult.spokenText, {
          onStart: () => setVoiceState('speaking'),
          onEnd: () => setVoiceState('idle'),
        });
      },
      onEnd: (wasFinalized) => {
        if (!wasFinalized) {
          setVoiceState((prev) => (prev === 'listening' ? 'idle' : prev));
        }
      },
    });
  };

  const handleSampleClick = (queryText) => {
    if (voiceState === 'listening') {
      recognitionRef.current?.abort();
    }
    stopSpeaking();
    executeQuery(queryText, 1);
  };

  const handleUploadCsv = (csvText) => {
    const parsed = parseStoreCsv(csvText);
    if (parsed.error) {
      setCsvError(parsed.error);
      return;
    }

    setCsvError('');
    setStoreRows(parsed.rows);
    setIsCustomCsv(true);

    const updatedSnapshot = computeStoreSnapshot(parsed.rows);
    const syncReply = `New CSV synced: ${parsed.branchCount} branches and ${parsed.skuCount} SKUs recalculated.`;
    setTranscript('Custom CSV uploaded');
    setResponse({
      intent: 'CSV_SYNCED',
      spokenText: syncReply,
      statusNote: 'Live calculations updated from uploaded CSV.',
      cards: updatedSnapshot.stockoutRisks.slice(0, 1).map((risk) => ({
        type: 'stock',
        color: 'red',
        title: 'Stockout Risk',
        data: {
          primary: risk,
          allBranches: updatedSnapshot.enrichedRows.filter(
            (r) => r.sku === risk.sku
          ),
        },
      })),
      quickReplies: [],
      whatsappDraft: null,
    });

    speakReply(syncReply, {
      onStart: () => setVoiceState('speaking'),
      onEnd: () => setVoiceState('idle'),
    });
  };

  const handleDownloadSampleCsv = () => {
    const csvContent = generateStoreCsv(storeRows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'frai_chennai_store_sample.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleResetSample = () => {
    setStoreRows(SAMPLE_STORE_DATA);
    setIsCustomCsv(false);
    setCsvError('');
    setResponse(null);
    setTranscript('');
    setWhatsappOpenedNotice('');
    stopSpeaking();
    setVoiceState('idle');
  };

  const handleSaveGeminiKey = (newKey) => {
    saveGeminiKey(newKey);
    setStoredKey(getStoredGeminiKey());
  };

  const handleClearGeminiKey = () => {
    clearGeminiKey();
    setStoredKey('');
  };

  const handleCancelTransfer = () => {
    setWhatsappOpenedNotice('');
    const cancelText = 'Seri, transfer message cancel panniten.';
    setResponse((prev) =>
      prev
        ? {
            ...prev,
            spokenText: cancelText,
            statusNote: 'WhatsApp draft cancelled by owner.',
            whatsappDraft: null,
          }
        : null
    );
    speakReply(cancelText, {
      onStart: () => setVoiceState('speaking'),
      onEnd: () => setVoiceState('idle'),
    });
  };

  const handleApproveTransfer = () => {
    setWhatsappOpenedNotice(
      'WhatsApp draft opened! Branch manager-ku message send pannunga.'
    );
  };

  return (
    <div className="app-viewport">
      <main className="mobile-shell">
        <HeaderBar
          isCustomCsv={isCustomCsv}
          branchCount={snapshot.uniqueBranches.length}
          skuCount={snapshot.uniqueSkus.length}
          geminiEnabled={geminiEnabled}
          speechLang={speechLang}
          theme={theme}
          onToggleTheme={() =>
            setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
          }
          onToggleLang={() =>
            setSpeechLang((prev) => (prev === 'en-IN' ? 'ta-IN' : 'en-IN'))
          }
          onUploadCsv={handleUploadCsv}
          onResetSample={handleResetSample}
          onOpenDataModal={() => setIsDataModalOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
          csvError={csvError}
        />

        <div className="cards-stage">
          <InsightCards
            response={response}
            onSelectQuickReply={handleSampleClick}
            onTriggerSample={handleSampleClick}
            onCancelTransfer={handleCancelTransfer}
            onApproveTransfer={handleApproveTransfer}
            whatsappOpenedNotice={whatsappOpenedNotice}
          />
        </div>

        <VoiceConsole
          voiceState={voiceState}
          transcript={transcript}
          speechSupported={speechSupported}
          onMicPress={handleMicPress}
          onSampleClick={handleSampleClick}
        />

        <DataModal
          isOpen={isDataModalOpen}
          onClose={() => setIsDataModalOpen(false)}
          snapshot={snapshot}
          isCustomCsv={isCustomCsv}
          onDownloadCsv={handleDownloadSampleCsv}
        />

        <SettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          currentKey={storedKey}
          onSaveKey={handleSaveGeminiKey}
          onClearKey={handleClearGeminiKey}
        />
      </main>
    </div>
  );
}
