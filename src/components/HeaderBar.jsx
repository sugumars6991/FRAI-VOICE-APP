import React, { useRef } from 'react';
import {
  Upload,
  RotateCcw,
  CheckCircle2,
  Cpu,
  Settings,
  Database,
  Sun,
  Moon,
} from 'lucide-react';

export default function HeaderBar({
  isCustomCsv,
  branchCount,
  skuCount,
  geminiEnabled,
  speechLang,
  theme,
  onToggleTheme,
  onToggleLang,
  onUploadCsv,
  onResetSample,
  onOpenDataModal,
  onOpenSettings,
  csvError,
}) {
  const fileInputRef = useRef(null);

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result;
      if (typeof content === 'string') {
        onUploadCsv(content, file.name);
      }
    };
    reader.readAsText(file);
    event.target.value = '';
  };

  return (
    <header className="frai-header">
      <div className="frai-header-top">
        <div className="frai-brand">
          <div className="frai-logo-mark" aria-hidden="true">
            <span>F</span>
          </div>
          <div>
            <div className="frai-brand-row">
              <h1 className="frai-title">FRAI</h1>
              <span className="frai-subtitle-tag">Friend AI</span>
            </div>
            <p className="frai-meta">
              {branchCount} Branches • {skuCount} SKUs
            </p>
          </div>
        </div>

        <div className="frai-header-actions">
          <span
            className="frai-sync-badge"
            title={
              isCustomCsv
                ? 'Custom CSV Synced — live deterministic metrics active'
                : 'CRM / Sheet Synced — live deterministic metrics active'
            }
          >
            <CheckCircle2 size={11} />
            <span className="sync-text">
              {isCustomCsv ? 'CSV Synced' : 'Sheet Synced'}
            </span>
          </span>

          <button
            type="button"
            className="frai-upload-btn"
            onClick={onOpenDataModal}
            title="View live 3-branch dataset and download sample CSV"
          >
            <Database size={11} />
            <span>Data</span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileChange}
            className="sr-only"
            aria-label="Upload store CSV"
          />
          <button
            type="button"
            className="frai-upload-btn"
            onClick={() => fileInputRef.current?.click()}
            title="Upload custom branch inventory CSV"
          >
            <Upload size={11} />
            <span>CSV</span>
          </button>

          {isCustomCsv && (
            <button
              type="button"
              className="frai-reset-btn"
              onClick={onResetSample}
              title="Reset to Chennai sample dataset"
            >
              <RotateCcw size={11} />
            </button>
          )}

          <button
            type="button"
            className="frai-theme-btn"
            onClick={onToggleTheme}
            aria-label={
              theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'
            }
            title={
              theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'
            }
          >
            {theme === 'light' ? <Moon size={13} /> : <Sun size={13} />}
          </button>

          <button
            type="button"
            className={`frai-gear-btn ${geminiEnabled ? 'active' : ''}`}
            onClick={onOpenSettings}
            aria-label="Open settings"
            title="Configure optional Gemini API key"
          >
            <Settings size={13} />
          </button>
        </div>
      </div>

      <div className="frai-status-bar">
        <div className={`frai-engine-pill ${geminiEnabled ? 'hybrid-on' : ''}`}>
          <Cpu size={12} />
          <span>
            {geminiEnabled
              ? 'Hybrid Gemini Voice Engine Active'
              : 'Local Voice Engine Active — Optional Gemini Key Not Set'}
          </span>
        </div>

        <button
          type="button"
          className="frai-lang-pill"
          onClick={onToggleLang}
          title="Switch voice recognition language (en-IN / ta-IN)"
        >
          {speechLang}
        </button>
      </div>

      {csvError && (
        <div className="frai-csv-error" role="alert">
          {csvError}
        </div>
      )}
    </header>
  );
}
