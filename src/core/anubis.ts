import crypto from 'node:crypto';
import type {
  AxiosInstance,
  AxiosRequestConfig,
  AxiosResponse,
  InternalAxiosRequestConfig,
} from 'axios';

const SEC_CH_HEADERS = [
  'Sec-CH-UA',
  'Sec-CH-UA-Arch',
  'Sec-CH-UA-Bitness',
  'Sec-CH-UA-Form-Factors',
  'Sec-CH-UA-Full-Version',
  'Sec-CH-UA-Full-Version-List',
  'Sec-CH-UA-Mobile',
  'Sec-CH-UA-Model',
  'Sec-CH-UA-Platform',
  'Sec-CH-UA-Platform-Version',
  'Sec-CH-UA-WoW64',
];

const PASS_CHALLENGE_PATH = '/.within.website/x/cmd/anubis/api/pass-challenge';
const WASM_MODULE_PATH = '/.within.website/x/cmd/anubis/static/wasm/baseline/';
const MAX_LEGACY_DIFFICULTY = 6;
const MAX_WASM_BYTES = 8 * 1024 * 1024;

/**
 * Builds a randomized, non-browser-looking User-Agent in the same format used
 * by Anubypass (https://github.com/socram8888/anubypass). Anubis' default
 * policy challenges browser UAs (Mozilla/...), so this passes through when a
 * site does not require a solved proof-of-work.
 */
export function buildFakeUA(): string {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
  const buildVersionedName = (): string => {
    let str = LETTERS[(Math.random() * LETTERS.length) | 0].toUpperCase();
    let lowerCount = (8 + 6 * Math.random()) | 0;
    while (lowerCount--) {
      str += LETTERS[(Math.random() * LETTERS.length) | 0];
    }
    str = str.replace(/(bo)t/gi, (_, start) => `${start}x`);
    str += '/' + ((Math.random() * 100) | 0);
    if (Math.random() < 0.5) str += '.' + ((Math.random() * 100) | 0);
    return str;
  };

  let partsCount = (3 + 3 * Math.random()) | 0;
  const parts: string[] = [];
  while (partsCount--) parts.push(buildVersionedName());
  return `${buildVersionedName()} (${parts.join('; ')})`;
}

export function isAnubisChallenge(body: unknown): boolean {
  if (typeof body !== 'string') return false;
  return (
    body.includes('/.within.website/') ||
    body.includes('anubis_challenge') ||
    /<title>\s*Making sure you.{0,10}re not a bot/i.test(body) ||
    /<title>\s*Anubis\b/i.test(body)
  );
}

interface AnubisChallengeInfo {
  id: string;
  method: string;
  difficulty: number;
  randomData: string;
  version: string;
  basePrefix: string;
}

const CHALLENGE_RE =
  /<script id="anubis_challenge" type="application\/json">([\s\S]*?)<\/script>/i;
const METADATA_RE =
  /<script id="anubis_(version|base_prefix)" type="application\/json">([\s\S]*?)<\/script>/gi;

export function parseAnubisChallenge(
  html: string,
): AnubisChallengeInfo | null {
  const match = html.match(CHALLENGE_RE);
  if (!match) return null;
  const raw = match[1].trim();
  if (!raw || raw === 'null') return null;

  try {
    const data = JSON.parse(raw) as {
      challenge?: {
        id?: string;
        method?: string;
        randomData?: string;
        difficulty?: number;
      };
      rules?: { algorithm?: string; difficulty?: number };
    };
    const method = data.challenge?.method || data.rules?.algorithm || '';
    const difficulty =
      Number(data.challenge?.difficulty) || Number(data.rules?.difficulty) || 0;
    const id = data.challenge?.id || '';
    const randomData = data.challenge?.randomData || '';
    if (!method || !id || !randomData || difficulty <= 0) return null;

    let version = '';
    let basePrefix = '';
    for (const meta of html.matchAll(METADATA_RE)) {
      try {
        const value = JSON.parse(meta[2].trim()) as unknown;
        if (typeof value !== 'string') continue;
        if (meta[1] === 'version') version = value;
        else if (meta[1] === 'base_prefix') basePrefix = value;
      } catch {}
    }

    return { id, method, difficulty, randomData, version, basePrefix };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Cookie jar shared across all axios instances so Anubis auth cookies can be
// reused by later requests without re-solving the proof of work.
// ---------------------------------------------------------------------------

const cookieStore = new Map<string, Map<string, string>>();

function headerGet(headers: unknown, name: string): string | undefined {
  if (!headers) return undefined;
  const h = headers as { get?: (n: string) => unknown } & Record<string, unknown>;
  if (typeof h.get === 'function') {
    const value = h.get(name);
    return value == null ? undefined : String(value);
  }
  for (const key of Object.keys(h)) {
    if (key.toLowerCase() === name.toLowerCase()) {
      const value = h[key];
      return value == null ? undefined : String(value);
    }
  }
  return undefined;
}

function headerSet(headers: unknown, name: string, value: string): void {
  if (!headers) return;
  const h = headers as { set?: (n: string, v: string) => void } & Record<
    string,
    unknown
  >;
  if (typeof h.set === 'function') {
    h.set(name, value);
    return;
  }
  for (const key of Object.keys(h)) {
    if (key.toLowerCase() === name.toLowerCase()) delete h[key];
  }
  h[name] = value;
}

function hostnameOf(config: AxiosRequestConfig): string | null {
  try {
    return new URL(config.url || '', config.baseURL || undefined).hostname;
  } catch {
    return null;
  }
}

function captureSetCookies(response: AxiosResponse): void {
  if (!response) return;
  const hostname = hostnameOf(response.config as AxiosRequestConfig);
  if (!hostname) return;
  const raw = response.headers?.['set-cookie'];
  if (!raw) return;
  const lines = Array.isArray(raw) ? raw : [String(raw)];

  let jar = cookieStore.get(hostname);
  if (!jar) {
    jar = new Map();
    cookieStore.set(hostname, jar);
  }
  for (const line of lines) {
    const first = String(line).split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    if (!name) continue;
    if (/(?:^|;)\s*max-age=0(?:\s*;|$)/i.test(String(line))) {
      jar.delete(name);
    } else {
      jar.set(name, value);
    }
  }
}

function applyStoredCookies(config: AxiosRequestConfig): void {
  const hostname = hostnameOf(config);
  if (!hostname) return;
  const jar = cookieStore.get(hostname);
  if (!jar || jar.size === 0) return;

  const existing = headerGet(config.headers, 'Cookie') || '';
  const existingNames = new Set(
    existing
      .split(';')
      .map((part) => part.split('=')[0].trim())
      .filter(Boolean),
  );
  const missing = [...jar.entries()]
    .filter(([name]) => !existingNames.has(name))
    .map(([name, value]) => `${name}=${value}`);
  if (!missing.length) return;

  headerSet(
    config.headers,
    'Cookie',
    existing ? `${existing}; ${missing.join('; ')}` : missing.join('; '),
  );
}

// ---------------------------------------------------------------------------
// Proof-of-work solvers
// ---------------------------------------------------------------------------

function solveLegacyPoW(
  randomData: string,
  difficulty: number,
): { nonce: number; response: string } | null {
  if (difficulty > MAX_LEGACY_DIFFICULTY) return null;
  const prefix = '0'.repeat(difficulty);
  const data = Buffer.from(randomData, 'utf8');
  for (let nonce = 0; ; nonce++) {
    const digest = crypto
      .createHash('sha256')
      .update(data)
      .update(String(nonce))
      .digest('hex');
    if (digest.startsWith(prefix)) {
      return { nonce, response: digest };
    }
  }
}

function solveWasmPoW(
  code: Uint8Array,
  randomData: string,
  difficulty: number,
): { nonce: number; response: string } | null {
  if (!randomData || randomData.length % 2 !== 0) return null;
  const bytes = Buffer.from(randomData, 'hex');
  if (!bytes.length) return null;

  const module = new WebAssembly.Module(code as Buffer);
  const host = {
    anubis: {
      anubis_update_nonce: () => {},
    },
  };
  const instance = new WebAssembly.Instance(module, host);
  const exports = instance.exports as unknown as Record<string, unknown>;
  const memory = exports.memory as WebAssembly.Memory | undefined;
  if (!memory) return null;

  const dataPtrFn = exports.data_ptr as () => number;
  const setDataLengthFn = exports.set_data_length as (n: number) => void;
  const workFn = exports.anubis_work as (
    difficulty: number,
    startNonce: number,
    stride: number,
  ) => number;
  const resultPtrFn = exports.result_hash_ptr as () => number;
  const resultSizeFn = exports.result_hash_size as () => number;
  if (
    typeof dataPtrFn !== 'function' ||
    typeof setDataLengthFn !== 'function' ||
    typeof workFn !== 'function' ||
    typeof resultPtrFn !== 'function' ||
    typeof resultSizeFn !== 'function'
  ) {
    return null;
  }

  const dataPtr = dataPtrFn() >>> 0;
  new Uint8Array(memory.buffer, dataPtr, bytes.length).set(bytes);
  setDataLengthFn(bytes.length);

  const nonce = workFn(difficulty, 0, 1) >>> 0;
  const resultPtr = resultPtrFn() >>> 0;
  const resultSize = resultSizeFn() >>> 0;
  if (!resultSize || resultSize > 4096) return null;
  const response = Buffer.from(
    new Uint8Array(memory.buffer, resultPtr, resultSize),
  ).toString('hex');
  return { nonce, response };
}

// ---------------------------------------------------------------------------
// Axios interception
// ---------------------------------------------------------------------------

function buildRetryConfig(config: AxiosRequestConfig): AxiosRequestConfig {
  const headers: Record<string, unknown> = {
    ...((config.headers as Record<string, unknown>) || {}),
  };
  headers['User-Agent'] = buildFakeUA();
  for (const key of Object.keys(headers)) {
    if (/^sec-ch-/i.test(key)) delete headers[key];
  }
  return {
    ...config,
    headers,
    __anubisRetry: true,
  } as AxiosRequestConfig;
}

function getRequestUrl(config: AxiosRequestConfig): URL | null {
  try {
    const url = new URL(config.url || '', config.baseURL || undefined);
    const params = config.params as unknown;
    if (params instanceof URLSearchParams) {
      params.forEach((value, key) => url.searchParams.append(key, value));
    } else if (params && typeof params === 'object') {
      for (const [key, value] of Object.entries(
        params as Record<string, unknown>,
      )) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value)) {
          for (const item of value) url.searchParams.append(key, String(item));
        } else {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url;
  } catch {
    return null;
  }
}

function challengeEndpoint(
  origin: URL,
  basePrefix: string,
  endpointPath: string,
): URL {
  const result = new URL(origin.href);
  result.pathname = `${(basePrefix || '').replace(/\/+$/, '')}${endpointPath}`;
  result.search = '';
  result.hash = '';
  return result;
}

function buildPassHeaders(config: AxiosRequestConfig): Record<string, string> {
  const source = config.headers as unknown as Record<string, unknown> | undefined;
  const headers: Record<string, string> = {};
  if (source) {
    for (const [key, value] of Object.entries(source)) {
      if (value == null) continue;
      const lower = key.toLowerCase();
      if (
        lower === 'cookie' ||
        lower === 'host' ||
        lower === 'content-length' ||
        lower === 'if-none-match' ||
        lower === 'if-modified-since' ||
        lower === 'range'
      ) {
        continue;
      }
      headers[key] = String(value);
    }
  }
  return headers;
}

async function solveAndPass(
  instance: AxiosInstance,
  config: AxiosRequestConfig & { __anubisRetry?: boolean; __anubisPass?: boolean },
  response: AxiosResponse,
  challenge: AnubisChallengeInfo,
): Promise<AxiosResponse | null> {
  const finalUrlStr =
    (response.request as { res?: { responseUrl?: string } } | undefined)?.res
      ?.responseUrl || getRequestUrl(config)?.href;
  if (!finalUrlStr) return null;
  let finalUrl: URL;
  try {
    finalUrl = new URL(finalUrlStr);
  } catch {
    return null;
  }

  const originalUrl = getRequestUrl(config)?.href || finalUrlStr;
  const startedAt = Date.now();

  let solution: { nonce: number; response: string } | null = null;
  if (challenge.method === 'fast' || challenge.method === 'slow') {
    solution = solveLegacyPoW(challenge.randomData, challenge.difficulty);
  } else if (
    challenge.method === 'sha256' ||
    challenge.method === 'argon2id' ||
    challenge.method === 'hashx'
  ) {
    const asset = challengeEndpoint(
      finalUrl,
      challenge.basePrefix,
      `${WASM_MODULE_PATH}${challenge.method}.wasm`,
    );
    if (challenge.version) {
      asset.searchParams.set('cacheBuster', challenge.version);
    }
    const assetResponse = await instance.get<ArrayBuffer>(asset.href, {
      responseType: 'arraybuffer',
      maxRedirects: 5,
      headers: {
        Referer: `${finalUrl.origin}/`,
      },
      validateStatus: (status) => status >= 200 && status < 300,
      __anubisInternal: true,
    } as AxiosRequestConfig);
    const raw = assetResponse.data;
    const code =
      raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : ArrayBuffer.isView(raw)
          ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
          : new Uint8Array(Buffer.from(raw as unknown as string));
    if (!code.length || code.length > MAX_WASM_BYTES) return null;
    solution = solveWasmPoW(code, challenge.randomData, challenge.difficulty);
  } else {
    return null;
  }

  if (!solution) return null;
  const elapsed = Math.max(1, Date.now() - startedAt);

  const passUrl = challengeEndpoint(
    finalUrl,
    challenge.basePrefix,
    PASS_CHALLENGE_PATH,
  );
  passUrl.searchParams.set('id', challenge.id);
  passUrl.searchParams.set('response', solution.response);
  passUrl.searchParams.set('nonce', String(solution.nonce));
  passUrl.searchParams.set('redir', originalUrl);
  passUrl.searchParams.set('elapsedTime', String(elapsed));

  const headers = buildPassHeaders(config);
  const passResponse = await instance.request({
    ...config,
    url: passUrl.href,
    baseURL: undefined,
    params: undefined,
    method: 'get',
    data: undefined,
    maxRedirects: 0,
    headers,
    validateStatus: () => true,
    __anubisPass: true,
  } as AxiosRequestConfig);

  if (isAnubisChallenge(passResponse.data)) return null;

  if (passResponse.status >= 300 && passResponse.status < 400) {
    const location = passResponse.headers?.location;
    let nextUrl = originalUrl;
    if (location) {
      try {
        nextUrl = new URL(String(location), passUrl).href;
      } catch {}
    }
    return instance.request({
      ...config,
      url: nextUrl,
      baseURL: undefined,
      params: undefined,
      headers: buildPassHeaders(config),
      __anubisPass: true,
    } as AxiosRequestConfig);
  }

  return passResponse;
}

/**
 * Installs Anubis handling on an axios instance:
 * 1. A shared cookie jar across requests/hosts.
 * 2. In-process proof-of-work solving (legacy SHA-256 + WASM methods).
 * 3. Fallback to a randomized non-browser User-Agent when solving is not
 *    possible (unsupported method, high difficulty, etc.).
 */
export function installAnubisBypass(instance: AxiosInstance): AxiosInstance {
  instance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
    applyStoredCookies(config as AxiosRequestConfig);
    return config;
  });

  instance.interceptors.response.use(
    async (response) => {
      captureSetCookies(response);
      const config = response.config as AxiosRequestConfig & {
        __anubisRetry?: boolean;
        __anubisPass?: boolean;
        __anubisInternal?: boolean;
      };
      if (
        config?.__anubisPass ||
        config?.__anubisRetry ||
        config?.__anubisInternal
      ) {
        return response;
      }
      if (!isAnubisChallenge(response.data)) return response;

      const challenge = parseAnubisChallenge(response.data);
      if (challenge) {
        try {
          const solved = await solveAndPass(
            instance,
            config,
            response,
            challenge,
          );
          if (solved && !isAnubisChallenge(solved.data)) return solved;
        } catch (err) {
          console.warn(
            '[Anubis] Challenge solve failed:',
            (err as Error).message,
          );
        }
      }

      return instance.request(buildRetryConfig(config));
    },
    (error) => {
      if (error?.response) captureSetCookies(error.response);
      const config = error?.config as
        | (AxiosRequestConfig & { __anubisRetry?: boolean })
        | undefined;
      if (
        config &&
        !config.__anubisRetry &&
        error?.response &&
        isAnubisChallenge(error.response.data)
      ) {
        return instance.request(buildRetryConfig(config));
      }
      return Promise.reject(error);
    },
  );
  return instance;
}
