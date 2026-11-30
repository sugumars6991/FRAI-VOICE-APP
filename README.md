# FRAI (Friend AI) — Tanglish Voice Manager for Multi-Branch Retail

FRAI is a mobile-first, voice-first web application built with **React + Vite + JavaScript** for multi-branch retail shop owners in India. Instead of digging through spreadsheets or manually messaging branch managers, owners speak in **Tanglish** and receive instant spoken replies, color-coded glanceable cards, and one-tap WhatsApp transfer drafts.

## Key Features

- **Zero-Key Local Operation**: Starts and works 100% end-to-end without any `.env` file or API keys. Shows a subtle status pill (`Local Voice Engine Active — Optional Gemini Key Not Set`).
- **Pre-Loaded Chennai Retail Dataset** (`src/data/sampleStoreData.js`):
  - 3 branches (**Tambaram**, **Velachery**, **T. Nagar**) across 12 mobile & accessory SKUs.
  - **Samsung A55** at Tambaram (`2` units, `0.7/day` = `2.9 days` cover) flagged as Stockout Risk (`<= 3 days`).
  - **Samsung A55** at Velachery (`9` units, `0.2/day` = `45.0 days` cover) flagged as Surplus for transfer (`5 units` recommended while keeping safe cover >= 5 days).
  - **5 Slow-Moving Accessories** (`days_since_last_sale >= 14`) totaling **₹18,500** in locked capital.
  - **Today's Sales**: T. Nagar (`₹1,80,000`), Velachery (`₹1,33,000`), Tambaram (`₹72,000`) — Total **₹3,85,000**.
- **Optional CSV Upload**: Upload a custom CSV with columns `branch, sku, stock_qty, avg_daily_sales, unit_cost, selling_price, days_since_last_sale, today_sales_inr` to recalculate all metrics live.
- **Deterministic Calculation Engine** (`src/engine/inventoryEngine.js`): Pure JavaScript arithmetic for days of cover, stockout detection, locked capital, transfer sizing, and branch sales aggregation.
- **Fuzzy Tanglish Parser & Web Speech API** (`src/engine/tanglishParser.js`, `src/engine/voiceService.js`): Supports `en-IN` / `ta-IN` SpeechRecognition + SpeechSynthesis, phonetic variations (*Thambaram*, *Velacheri*, *A fifty five*), noise recovery, and ambiguity clarification (*"Samsung A55-aa illa A35-aa?"*).
- **Mandatory Safety Confirmation Gate**: Reads back exact SKU, units, source, and destination branch aloud before presenting the pre-filled WhatsApp `https://wa.me/?text=...` draft with **Approve & Open WhatsApp** and **Cancel**.

## Quick Start with Docker

Run the production build immediately on port `3000`:

```bash
docker compose up --build
```

Then open **http://localhost:3000** in your browser.

## Local Development (Without Docker)

```bash
npm install
npm run dev
```

Or build and preview locally on port `3000`:

```bash
npm run build
npm run preview
```

## Optional Environment Variables

See `.env.example`:

```env
VITE_GEMINI_API_KEY=your_optional_gemini_api_key_here
```

No `.env` file is required to run FRAI.

## Sample Tanglish Commands to Test

1. *"Tambaram branch-la Samsung A55 stock evlo irukku? Slow-moving cash evlo lock aayirukku?"*
2. *"Innaiku total sales evlo? Endha branch low-aa irukku?"*
3. *"Okay, transfer message anuppu"*
4. *"Samsung A series stock sollu"* (triggers model ambiguity quick-reply chips)
