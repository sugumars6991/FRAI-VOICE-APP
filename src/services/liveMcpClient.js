/**
 * Live MCP Client + Standard MCP OAuth 2.0 PKCE Flow (`@modelcontextprotocol/sdk`).
 *
 * - Implements `OAuthClientProvider` with:
 *   1. Protected Resource Metadata discovery (`/.well-known/oauth-protected-resource`)
 *   2. Authorization Server Metadata discovery (`/.well-known/oauth-authorization-server`)
 *   3. Dynamic Client Registration (`/oauth/register`)
 *   4. PKCE S256 Authorization Code flow (`/oauth/authorize` -> `/oauth/callback`)
 *   5. Token exchange & `sessionStorage` persistence
 * - Routes browser HTTP calls through Vite proxy (`/mcp-proxy`, `/billtime-well-known`,
 *   `/billtime-oauth`) to eliminate CORS issues while preserving canonical RFC 8707 `resource` URLs.
 * - Preserves strict 5-second timeout & non-blocking fallback to `src/data/shop_intelligence.json`.
 */

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';

export const LIVE_MCP_TIMEOUT_MS = 2500;
const OAUTH_NETWORK_TIMEOUT_MS = 10000;
const FAILURE_COOLDOWN_MS = 30000;

const STORAGE_KEYS = {
  tokens: 'frai_billtime_oauth_tokens',
  clientInfo: 'frai_billtime_oauth_client_info',
  codeVerifier: 'frai_billtime_oauth_code_verifier',
  state: 'frai_billtime_oauth_state',
  discovery: 'frai_billtime_oauth_discovery',
};

let activeClient = null;
let activeTransport = null;
let cachedTools = null;
let cachedDeclarations = null;
let lastFailureAt = 0;

function getStorage() {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function readJsonStorage(key) {
  const storage = getStorage();
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

function writeJsonStorage(key, value) {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (value === undefined || value === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage quota/privacy errors
  }
}

function readTextStorage(key) {
  const storage = getStorage();
  if (!storage) return '';
  try {
    return storage.getItem(key) || '';
  } catch {
    return '';
  }
}

function writeTextStorage(key, value) {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (!value) storage.removeItem(key);
    else storage.setItem(key, String(value));
  } catch {
    // Ignore storage errors
  }
}

function generateRandomState() {
  const bytes = new Uint8Array(24);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function getLiveMcpConfig() {
  const rawUrl = String(import.meta.env?.VITE_LIVE_MCP_URL || '').trim();
  const envToken = String(import.meta.env?.VITE_LIVE_MCP_TOKEN || '').trim();

  if (!rawUrl) {
    return { configured: false, rawUrl: '', origin: '', endpointUrl: null, envToken: '' };
  }

  try {
    const parsedRaw = new URL(rawUrl);
    const endpointUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? new URL('/mcp-proxy', window.location.origin)
        : parsedRaw;

    return {
      configured: true,
      rawUrl: parsedRaw.toString(),
      origin: parsedRaw.origin,
      endpointUrl,
      envToken,
    };
  } catch {
    return { configured: false, rawUrl, origin: '', endpointUrl: null, envToken };
  }
}

export function getStoredOAuthTokens() {
  return readJsonStorage(STORAGE_KEYS.tokens);
}

export function getEffectiveLiveMcpToken() {
  const tokens = getStoredOAuthTokens();
  if (tokens?.access_token) return String(tokens.access_token).trim();
  return String(import.meta.env?.VITE_LIVE_MCP_TOKEN || '').trim();
}

export function isBillTimeConnected() {
  const cfg = getLiveMcpConfig();
  if (!cfg.configured) return false;
  return Boolean(getEffectiveLiveMcpToken());
}

/**
 * Rewrites BillTime origin URLs (`/.well-known/*`, `/oauth/register`, `/oauth/token`, `/mcp`)
 * to Vite's same-origin proxy paths in browser context to prevent CORS errors,
 * with a strict AbortController timeout.
 */
function createProxiedTimeoutFetch(timeoutMs = LIVE_MCP_TIMEOUT_MS) {
  const cfg = getLiveMcpConfig();

  const rewriteUrl = (rawUrl) => {
    if (typeof window === 'undefined' || !window.location?.origin || !cfg.origin) {
      return rawUrl;
    }
    try {
      const u = new URL(rawUrl, window.location.origin);
      if (u.origin !== cfg.origin) return rawUrl;

      if (u.pathname.startsWith('/.well-known')) {
        return `${window.location.origin}/billtime-well-known${u.pathname.slice('/.well-known'.length)}${u.search}`;
      }
      if (u.pathname === '/oauth/register' || u.pathname === '/oauth/token') {
        return `${window.location.origin}/billtime-oauth${u.pathname.slice('/oauth'.length)}${u.search}`;
      }
      if (u.pathname === '/mcp' || u.pathname.startsWith('/mcp/')) {
        return `${window.location.origin}/mcp-proxy${u.pathname.slice('/mcp'.length)}${u.search}`;
      }
    } catch {
      // Leave unparseable URL untouched
    }
    return rawUrl;
  };

  return (input, init = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new Error(`Live MCP request timed out after ${timeoutMs}ms`)),
      timeoutMs
    );

    const upstreamSignal = init.signal;
    const onUpstreamAbort = () => controller.abort(upstreamSignal?.reason);
    if (upstreamSignal) {
      if (upstreamSignal.aborted) {
        clearTimeout(timer);
        controller.abort(upstreamSignal.reason);
      } else {
        upstreamSignal.addEventListener('abort', onUpstreamAbort, { once: true });
      }
    }

    let finalInput = input;
    if (typeof input === 'string' || input instanceof URL) {
      finalInput = rewriteUrl(String(input));
    } else if (typeof Request !== 'undefined' && input instanceof Request) {
      const rewritten = rewriteUrl(input.url);
      if (rewritten !== input.url) {
        finalInput = new Request(rewritten, input);
      }
    }

    return globalThis
      .fetch(finalInput, { ...init, signal: controller.signal })
      .finally(() => {
        clearTimeout(timer);
        if (upstreamSignal) {
          upstreamSignal.removeEventListener('abort', onUpstreamAbort);
        }
      });
  };
}

function withHardTimeout(promise, timeoutMs, label) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

/**
 * Standard `@modelcontextprotocol/sdk` `OAuthClientProvider` backed by `sessionStorage`.
 */
export class BillTimeOAuthProvider {
  constructor({ onRedirect } = {}) {
    this._onRedirect = onRedirect;
  }

  get redirectUrl() {
    if (typeof window === 'undefined') return 'http://localhost:5173/oauth/callback';
    return `${window.location.origin}/oauth/callback`;
  }

  get clientMetadata() {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';
    return {
      client_name: 'FRAI Retail Voice Intelligence',
      client_uri: origin,
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:use',
    };
  }

  state() {
    let existing = readTextStorage(STORAGE_KEYS.state);
    if (!existing) {
      existing = generateRandomState();
      writeTextStorage(STORAGE_KEYS.state, existing);
    }
    return existing;
  }

  clientInformation() {
    return readJsonStorage(STORAGE_KEYS.clientInfo);
  }

  saveClientInformation(info) {
    writeJsonStorage(STORAGE_KEYS.clientInfo, info);
  }

  tokens() {
    return readJsonStorage(STORAGE_KEYS.tokens);
  }

  saveTokens(tokens) {
    writeJsonStorage(STORAGE_KEYS.tokens, tokens);
  }

  saveCodeVerifier(codeVerifier) {
    writeTextStorage(STORAGE_KEYS.codeVerifier, codeVerifier);
  }

  codeVerifier() {
    const v = readTextStorage(STORAGE_KEYS.codeVerifier);
    if (!v) throw new Error('Missing PKCE code verifier in sessionStorage');
    return v;
  }

  discoveryState() {
    return readJsonStorage(STORAGE_KEYS.discovery);
  }

  saveDiscoveryState(state) {
    writeJsonStorage(STORAGE_KEYS.discovery, state);
  }

  invalidateCredentials(scope) {
    if (scope === 'all') {
      writeJsonStorage(STORAGE_KEYS.tokens, null);
      writeJsonStorage(STORAGE_KEYS.clientInfo, null);
      writeTextStorage(STORAGE_KEYS.codeVerifier, '');
      writeTextStorage(STORAGE_KEYS.state, '');
      writeJsonStorage(STORAGE_KEYS.discovery, null);
    } else if (scope === 'tokens') {
      writeJsonStorage(STORAGE_KEYS.tokens, null);
    } else if (scope === 'client') {
      writeJsonStorage(STORAGE_KEYS.clientInfo, null);
    } else if (scope === 'verifier') {
      writeTextStorage(STORAGE_KEYS.codeVerifier, '');
    } else if (scope === 'discovery') {
      writeJsonStorage(STORAGE_KEYS.discovery, null);
    }
  }

  redirectToAuthorization(authorizationUrl) {
    if (this._onRedirect) {
      this._onRedirect(authorizationUrl);
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.assign(authorizationUrl.toString());
    }
  }
}

export function hasPendingOAuthSession() {
  return Boolean(readTextStorage(STORAGE_KEYS.codeVerifier));
}

export function exportOAuthSessionBundle() {
  return {
    tokens: readJsonStorage(STORAGE_KEYS.tokens),
    clientInfo: readJsonStorage(STORAGE_KEYS.clientInfo),
    discovery: readJsonStorage(STORAGE_KEYS.discovery),
  };
}

export function importOAuthSessionBundle(bundle) {
  if (bundle?.tokens) writeJsonStorage(STORAGE_KEYS.tokens, bundle.tokens);
  if (bundle?.clientInfo) writeJsonStorage(STORAGE_KEYS.clientInfo, bundle.clientInfo);
  if (bundle?.discovery) writeJsonStorage(STORAGE_KEYS.discovery, bundle.discovery);
  writeTextStorage(STORAGE_KEYS.codeVerifier, '');
  writeTextStorage(STORAGE_KEYS.state, '');
  lastFailureAt = 0;
}

/**
 * Starts the interactive BillTime MCP OAuth 2.0 PKCE flow.
 * Uses popup window with automatic full-page redirect fallback if blocked.
 * Resolves `{ status: 'connected' | 'redirecting' }`.
 */
export async function connectBillTimeOAuth() {
  const cfg = getLiveMcpConfig();
  if (!cfg.configured) {
    throw new Error('VITE_LIVE_MCP_URL is not configured');
  }

  // Generate fresh state for this authorization attempt
  writeTextStorage(STORAGE_KEYS.state, generateRandomState());

  let popupRef = null;
  let authUrlCaptured = null;

  const provider = new BillTimeOAuthProvider({
    onRedirect: (authorizationUrl) => {
      authUrlCaptured = authorizationUrl;
      if (typeof window === 'undefined') return;
      popupRef = window.open(
        authorizationUrl.toString(),
        'billtime_mcp_oauth',
        'width=540,height=720,menubar=no,toolbar=no,location=yes,status=no'
      );
      if (!popupRef || popupRef.closed) {
        window.location.assign(authorizationUrl.toString());
      }
    },
  });

  const result = await withHardTimeout(
    auth(provider, {
      serverUrl: cfg.rawUrl,
      fetchFn: createProxiedTimeoutFetch(OAUTH_NETWORK_TIMEOUT_MS),
    }),
    OAUTH_NETWORK_TIMEOUT_MS,
    'BillTime OAuth discovery'
  );

  if (result === 'AUTHORIZED') {
    lastFailureAt = 0;
    await closeLiveMcpClient();
    return { status: 'connected' };
  }

  // If popup was blocked, full-page redirect is already navigating
  if (!popupRef || popupRef.closed) {
    return { status: 'redirecting', authorizationUrl: authUrlCaptured?.toString() };
  }

  // Wait for popup `/oauth/callback` postMessage
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      clearInterval(closedCheck);
      clearTimeout(hardTimer);
    };

    const onMessage = async (event) => {
      if (event.origin !== window.location.origin) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'BILLTIME_OAUTH_RESULT') {
        settled = true;
        cleanup();
        try {
          popupRef?.close();
        } catch {
          // Ignore close errors
        }
        if (msg.ok) {
          importOAuthSessionBundle(msg.bundle);
          await closeLiveMcpClient();
          resolve({ status: 'connected' });
        } else {
          reject(new Error(msg.error || 'BillTime OAuth failed'));
        }
      } else if (msg.type === 'BILLTIME_OAUTH_CODE') {
        settled = true;
        cleanup();
        try {
          await completeBillTimeOAuthCallback(msg.code, msg.state);
          try {
            popupRef?.close();
          } catch {
            // Ignore
          }
          resolve({ status: 'connected' });
        } catch (err) {
          reject(err);
        }
      }
    };

    const closedCheck = setInterval(() => {
      if (!settled && popupRef?.closed) {
        settled = true;
        cleanup();
        if (isBillTimeConnected()) {
          resolve({ status: 'connected' });
        } else {
          reject(new Error('BillTime sign-in window closed before completing authorization'));
        }
      }
    }, 450);

    const hardTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('BillTime sign-in timed out'));
      }
    }, 180000);

    window.addEventListener('message', onMessage);
  });
}

/**
 * Exchanges the OAuth authorization code at `/oauth/callback` for an access token
 * and persists it in `sessionStorage`.
 */
export async function completeBillTimeOAuthCallback(code, returnedState = '') {
  const cfg = getLiveMcpConfig();
  if (!cfg.configured) {
    throw new Error('VITE_LIVE_MCP_URL is not configured');
  }
  if (!code) {
    throw new Error('Missing authorization code from BillTime');
  }

  const expectedState = readTextStorage(STORAGE_KEYS.state);
  if (expectedState && returnedState && expectedState !== returnedState) {
    throw new Error('OAuth state mismatch — please retry connecting BillTime');
  }

  const provider = new BillTimeOAuthProvider();
  const status = await withHardTimeout(
    auth(provider, {
      serverUrl: cfg.rawUrl,
      authorizationCode: code,
      fetchFn: createProxiedTimeoutFetch(OAUTH_NETWORK_TIMEOUT_MS),
    }),
    OAUTH_NETWORK_TIMEOUT_MS,
    'BillTime token exchange'
  );

  if (status !== 'AUTHORIZED') {
    throw new Error('BillTime did not return an authorized token');
  }

  writeTextStorage(STORAGE_KEYS.codeVerifier, '');
  writeTextStorage(STORAGE_KEYS.state, '');
  lastFailureAt = 0;
  await closeLiveMcpClient();
  return getStoredOAuthTokens();
}

export async function disconnectBillTimeOAuth() {
  const provider = new BillTimeOAuthProvider();
  provider.invalidateCredentials('all');
  lastFailureAt = 0;
  await closeLiveMcpClient();
}

function normalizeGeminiType(jsonType) {
  const t = String(jsonType || 'string').toLowerCase();
  if (t === 'object') return 'OBJECT';
  if (t === 'array') return 'ARRAY';
  if (t === 'integer') return 'INTEGER';
  if (t === 'number') return 'NUMBER';
  if (t === 'boolean') return 'BOOLEAN';
  return 'STRING';
}

function convertJsonSchemaToGemini(schema) {
  if (!schema || typeof schema !== 'object') {
    return { type: 'OBJECT', properties: {} };
  }

  const out = {
    type: normalizeGeminiType(schema.type || (schema.properties ? 'object' : 'string')),
  };

  if (schema.description) out.description = String(schema.description);
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    out.enum = schema.enum.map(String);
  }
  if (out.type === 'OBJECT') {
    const props = {};
    for (const [k, v] of Object.entries(schema.properties || {})) {
      props[k] = convertJsonSchemaToGemini(v);
    }
    out.properties = props;
    if (Array.isArray(schema.required) && schema.required.length > 0) {
      out.required = schema.required;
    }
  } else if (out.type === 'ARRAY' && schema.items) {
    out.items = convertJsonSchemaToGemini(schema.items);
  }

  return out;
}

export async function closeLiveMcpClient() {
  const client = activeClient;
  const transport = activeTransport;
  activeClient = null;
  activeTransport = null;
  cachedTools = null;
  cachedDeclarations = null;

  try {
    await client?.close();
  } catch {
    // Ignore close errors
  }
  try {
    await transport?.close();
  } catch {
    // Ignore transport close errors
  }
}

async function ensureConnected(timeoutMs = LIVE_MCP_TIMEOUT_MS) {
  const cfg = getLiveMcpConfig();
  if (!cfg.configured || !cfg.endpointUrl) {
    throw new Error('VITE_LIVE_MCP_URL is not configured');
  }

  if (activeClient && cachedTools) {
    return activeClient;
  }

  if (lastFailureAt && Date.now() - lastFailureAt < FAILURE_COOLDOWN_MS) {
    throw new Error('Live MCP server in brief fallback cooldown');
  }

  const token = getEffectiveLiveMcpToken();
  const requestInit = token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : undefined;

  const transport = new StreamableHTTPClientTransport(cfg.endpointUrl, {
    requestInit,
    fetch: createProxiedTimeoutFetch(timeoutMs),
  });
  const client = new Client({ name: 'frai-voice-client', version: '1.0.0' });

  try {
    await withHardTimeout(
      (async () => {
        await client.connect(transport);
        const listRes = await client.listTools();
        const tools = Array.isArray(listRes?.tools) ? listRes.tools : [];
        activeClient = client;
        activeTransport = transport;
        cachedTools = tools;
        cachedDeclarations = tools.map((t) => ({
          name: t.name,
          description: t.description || `Live BillTime MCP tool: ${t.name}`,
          parameters: convertJsonSchemaToGemini(t.inputSchema),
        }));
        lastFailureAt = 0;
      })(),
      timeoutMs,
      'Live MCP connect'
    );
    return activeClient;
  } catch (err) {
    lastFailureAt = Date.now();
    await closeLiveMcpClient();
    throw err;
  }
}

/**
 * Attempts to connect to the live MCP server and return Gemini functionDeclarations.
 * NEVER triggers an interactive OAuth redirect automatically; fails cleanly within 5s
 * so FRAI falls back to the local 6-month dataset when unconnected or offline.
 */
export async function tryGetLiveMcpDeclarations(timeoutMs = LIVE_MCP_TIMEOUT_MS) {
  const cfg = getLiveMcpConfig();
  if (!cfg.configured) return null;

  // If no token is present yet (user hasn't clicked "Connect BillTime" and no env token),
  // skip the network round-trip and use the local 6M dataset immediately.
  if (!getEffectiveLiveMcpToken()) {
    return null;
  }

  try {
    await ensureConnected(timeoutMs);
    return cachedDeclarations && cachedDeclarations.length > 0
      ? cachedDeclarations
      : null;
  } catch (err) {
    console.info('Live MCP unavailable, using local 6M dataset:', err?.message || err);
    return null;
  }
}

/**
 * Calls a tool on the live MCP server with a strict 5-second timeout.
 * Throws on error/timeout so `geminiAgent.js` can fall back cleanly.
 */
export async function callLiveMcpTool(
  toolName,
  args = {},
  timeoutMs = LIVE_MCP_TIMEOUT_MS
) {
  const client = await ensureConnected(timeoutMs);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await withHardTimeout(
      client.callTool(
        { name: toolName, arguments: args || {} },
        undefined,
        { signal: controller.signal }
      ),
      timeoutMs,
      `Live MCP tool ${toolName}`
    );

    if (res?.isError) {
      const errText = (res.content || [])
        .map((c) => c?.text || '')
        .filter(Boolean)
        .join(' ');
      throw new Error(errText || `Live MCP tool ${toolName} returned an error`);
    }

    if (res?.structuredContent && typeof res.structuredContent === 'object') {
      return res.structuredContent;
    }

    const textBlocks = (res?.content || [])
      .filter((c) => c?.type === 'text' && typeof c.text === 'string')
      .map((c) => c.text.trim())
      .filter(Boolean);

    if (textBlocks.length === 1) {
      try {
        return JSON.parse(textBlocks[0]);
      } catch {
        return { text: textBlocks[0] };
      }
    }

    if (textBlocks.length > 1) {
      return { text: textBlocks.join('\n') };
    }

    return res || {};
  } catch (err) {
    lastFailureAt = Date.now();
    await closeLiveMcpClient();
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
