/**
 * Encrypted local storage. The only secret at rest is the vault:
 * PBKDF2-SHA256 (600k iterations) -> AES-256-GCM, via WebCrypto.
 * The header (format, version, KDF parameters) is bound as AES-GCM additional
 * data, so it cannot be changed without failing decryption.
 */
import { base64 } from '@scure/base';
import { utf8ToBytes } from './bytes';

export const VAULT_FORMAT = 'voicecoin-wallet-vault';
export const VAULT_VERSION = 1;
export const DEFAULT_ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 8;

export interface VaultFile {
  format: typeof VAULT_FORMAT;
  version: number;
  kdf: { name: 'PBKDF2'; hash: 'SHA-256'; iterations: number; salt: string };
  cipher: { name: 'AES-GCM'; iv: string };
  ciphertext: string;
}

export class VaultError extends Error {}

const subtle = (): SubtleCrypto => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new VaultError('This browser has no WebCrypto (use https or localhost).');
  return s;
};

const rand = (n: number): Uint8Array<ArrayBuffer> => globalThis.crypto.getRandomValues(new Uint8Array(n));

function header(v: Pick<VaultFile, 'format' | 'version' | 'kdf'>): Uint8Array<ArrayBuffer> {
  const k = v.kdf;
  return utf8ToBytes(`${v.format}|${v.version}|${k.name}|${k.hash}|${k.iterations}|${k.salt}`);
}

/** Derives a non-extractable AES-GCM key. Kept in memory while the wallet is unlocked. */
export async function deriveKey(passphrase: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', utf8ToBytes(passphrase.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: Uint8Array.from(salt), iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface OpenVault<T> {
  data: T;
  key: CryptoKey;
  file: VaultFile;
}

export async function createVault<T>(data: T, passphrase: string, iterations = DEFAULT_ITERATIONS): Promise<OpenVault<T>> {
  if (passphrase.length < MIN_PASSPHRASE) throw new VaultError(`Use at least ${MIN_PASSPHRASE} characters.`);
  const salt = rand(16);
  const key = await deriveKey(passphrase, salt, iterations);
  const file = await seal(data, key, {
    format: VAULT_FORMAT,
    version: VAULT_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: base64.encode(salt) },
  });
  return { data, key, file };
}

/** Re-encrypts with the same key and a fresh IV (used after every change while unlocked). */
export async function seal<T>(data: T, key: CryptoKey, head: Pick<VaultFile, 'format' | 'version' | 'kdf'>): Promise<VaultFile> {
  const iv = rand(12);
  const pt = utf8ToBytes(JSON.stringify(data));
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: header(head) }, key, pt);
  return { ...head, cipher: { name: 'AES-GCM', iv: base64.encode(iv) }, ciphertext: base64.encode(new Uint8Array(ct)) };
}

export function parseVaultFile(json: string): VaultFile {
  let v: VaultFile;
  try {
    v = JSON.parse(json);
  } catch {
    throw new VaultError('This is not a wallet backup file.');
  }
  if (v?.format !== VAULT_FORMAT) throw new VaultError('This is not a wallet backup file.');
  if (v.version !== VAULT_VERSION) throw new VaultError(`Unsupported backup version ${v.version}.`);
  if (v.kdf?.name !== 'PBKDF2' || v.kdf.hash !== 'SHA-256' || !Number.isInteger(v.kdf.iterations) || v.kdf.iterations < 1 || v.kdf.iterations > 10_000_000)
    throw new VaultError('Unsupported key derivation.');
  if (v.cipher?.name !== 'AES-GCM') throw new VaultError('Unsupported cipher.');
  return v;
}

export async function openVault<T>(file: VaultFile, passphrase: string): Promise<OpenVault<T>> {
  const key = await deriveKey(passphrase, base64.decode(file.kdf.salt), file.kdf.iterations);
  let pt: ArrayBuffer;
  try {
    pt = await subtle().decrypt(
      { name: 'AES-GCM', iv: Uint8Array.from(base64.decode(file.cipher.iv)), additionalData: header(file) },
      key,
      Uint8Array.from(base64.decode(file.ciphertext)),
    );
  } catch {
    throw new VaultError('Wrong passphrase, or the file is damaged.');
  }
  return { data: JSON.parse(new TextDecoder().decode(pt)) as T, key, file };
}
