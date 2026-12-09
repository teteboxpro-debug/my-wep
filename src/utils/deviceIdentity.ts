import { apiRequest } from '../api';

const CLIENT_STORAGE_KEY = 'etebox_dev_cid_v1';
const IDB_DB_NAME = 'etebox_device_store';
const IDB_STORE_NAME = 'meta';
const IDB_KEY = 'clientDeviceId';

function generateRandomHex(bytesLength = 16): string {
  const bytes = new Uint8Array(bytesLength);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function isValidClientId(val: unknown): val is string {
  return typeof val === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(val.trim());
}

function readLocalId(): string | null {
  try {
    const val = window.localStorage.getItem(CLIENT_STORAGE_KEY);
    return isValidClientId(val) ? val.trim() : null;
  } catch {
    return null;
  }
}

function writeLocalId(id: string): void {
  try {
    window.localStorage.setItem(CLIENT_STORAGE_KEY, id);
  } catch {
    // ignore storage restrictions
  }
}

function openDeviceIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof window === 'undefined' || !window.indexedDB) {
        resolve(null);
        return;
      }
      const req = window.indexedDB.open(IDB_DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
            db.createObjectStore(IDB_STORE_NAME);
          }
        } catch {
          // ignore
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function readIdbId(): Promise<string | null> {
  const db = await openDeviceIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readonly');
      const store = tx.objectStore(IDB_STORE_NAME);
      const getReq = store.get(IDB_KEY);
      getReq.onsuccess = () => {
        const res = getReq.result;
        resolve(isValidClientId(res) ? res.trim() : null);
      };
      getReq.onerror = () => resolve(null);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
      };
    } catch {
      resolve(null);
    }
  });
}

async function writeIdbId(id: string): Promise<void> {
  const db = await openDeviceIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE_NAME, 'readwrite');
      const store = tx.objectStore(IDB_STORE_NAME);
      store.put(id, IDB_KEY);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        resolve();
      };
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getOrCreateClientDeviceId(): Promise<string> {
  const lsId = readLocalId();
  const idbId = await readIdbId();

  const chosen = lsId || idbId || `c_${generateRandomHex(18)}`;
  if (lsId !== chosen) {
    writeLocalId(chosen);
  }
  if (idbId !== chosen) {
    await writeIdbId(chosen);
  }
  return chosen;
}

// Pure JS SHA-256 fallback in case subtleCrypto is unavailable on non-TLS origins
function fallbackSha256Hex(ascii: string): string {
  const rightRotate = (value: number, amount: number) =>
    (value >>> amount) | (value << (32 - amount));

  const maxWord = 0x100000000;
  let result = '';
  const words: number[] = [];
  const encoded = unescape(encodeURIComponent(ascii));
  const asciiBitLength = encoded.length * 8;

  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];

  let i = 0;
  let j = 0;
  for (i = 0; i < encoded.length; i++) {
    j = encoded.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[asciiBitLength >> 5] |= 0x80 << (24 - (asciiBitLength % 32));
  words[(((asciiBitLength + 64) >> 9) << 4) + 15] = asciiBitLength;

  for (j = 0; j < words.length; j += 16) {
    const w = words.slice(j, j + 16);
    const oldHash = hash.slice(0);
    for (i = 0; i < 64; i++) {
      if (i >= 16) {
        const s0 = rightRotate(w[i - 15], 7) ^ rightRotate(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rightRotate(w[i - 2], 17) ^ rightRotate(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      const ch = (hash[4] & hash[5]) ^ (~hash[4] & hash[6]);
      const maj = (hash[0] & hash[1]) ^ (hash[0] & hash[2]) ^ (hash[1] & hash[2]);
      const S1 = rightRotate(hash[4], 6) ^ rightRotate(hash[4], 11) ^ rightRotate(hash[4], 25);
      const S0 = rightRotate(hash[0], 2) ^ rightRotate(hash[0], 13) ^ rightRotate(hash[0], 22);
      const temp1 = (hash[7] + S1 + ch + k[i] + (w[i] | 0)) | 0;
      const temp2 = (S0 + maj) | 0;

      hash[7] = hash[6];
      hash[6] = hash[5];
      hash[5] = hash[4];
      hash[4] = (hash[3] + temp1) | 0;
      hash[3] = hash[2];
      hash[2] = hash[1];
      hash[1] = hash[0];
      hash[0] = (temp1 + temp2) | 0;
    }
    for (i = 0; i < 8; i++) {
      hash[i] = (hash[i] + oldHash[i]) | 0;
    }
  }

  for (i = 0; i < 8; i++) {
    for (j = 3; j + 1; j--) {
      const b = ((hash[i] >>> (j * 8)) & 255) % maxWord;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
}

async function sha256Hex(raw: string): Promise<string> {
  try {
    if (typeof window !== 'undefined' && window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(raw);
      const buf = await window.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fallback below
  }
  return fallbackSha256Hex(raw);
}

function getLightweightCanvasSignal(): string {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 40;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-ctx';
    ctx.textBaseline = 'top';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#8C6D1F';
    ctx.fillText('ETEBOX-FP-v1', 4, 8);
    return canvas.toDataURL().slice(-48);
  } catch {
    return 'no-canvas';
  }
}

export async function collectBrowserFingerprint(): Promise<string> {
  const nav = typeof navigator !== 'undefined' ? navigator : ({} as Navigator);
  const scr = typeof window !== 'undefined' ? window.screen : ({} as Screen);
  let tz = 'unknown';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'unknown';
  } catch {
    // ignore
  }
  const navExtra = nav as Navigator & { deviceMemory?: number };
  const parts = [
    nav.userAgent || '',
    nav.language || '',
    Array.isArray(nav.languages) ? nav.languages.join(',') : '',
    nav.platform || '',
    String(nav.hardwareConcurrency ?? ''),
    String(navExtra.deviceMemory ?? ''),
    String(nav.maxTouchPoints ?? ''),
    `${scr?.width ?? 0}x${scr?.height ?? 0}x${scr?.colorDepth ?? 0}`,
    String(typeof window !== 'undefined' ? window.devicePixelRatio ?? 1 : 1),
    tz,
    getLightweightCanvasSignal(),
  ];
  return sha256Hex(parts.join('|'));
}

export async function getDeviceRegistrationPayload(): Promise<{
  clientDeviceId: string;
  browserFingerprint: string;
}> {
  const [clientDeviceId, browserFingerprint] = await Promise.all([
    getOrCreateClientDeviceId(),
    collectBrowserFingerprint(),
  ]);
  return { clientDeviceId, browserFingerprint };
}

export async function syncDeviceIdentity(): Promise<void> {
  try {
    const payload = await getDeviceRegistrationPayload();
    await apiRequest('/api/get-free/device/sync', {
      method: 'POST',
      body: payload,
    });
  } catch {
    // Silent failure: device sync will re-attempt on registration or login
  }
}
