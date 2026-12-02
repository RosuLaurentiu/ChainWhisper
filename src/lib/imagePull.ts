import { bytesToHex, hexToBytes } from './byteEncoding';
import { CHAT_IMAGE_DEPLOYMENT_CHANGED } from '../../supabase/functions/_shared/chat-image';
import {
  CHAT_IMAGE_AUTHORIZATION_TTL_SECONDS,
  normalizeChatImageConversationTarget,
  sha256Hex
} from '../../supabase/functions/_shared/chat-image-authorization';

export type ParsedImageTag = {
  blobId: string;
  keyHex: string;
  ivHex: string;
  sizeBytes: number;
  mime: string;
};

export type ChatImageConversationKind = 'direct' | 'group';
type ChatImageProtocol = 'direct-v2' | 'group-v2';

export type ChatImageUploadAuthorization = Readonly<{
  mode: 'session';
  protocol: ChatImageProtocol;
  contractAddress: string;
  token: () => Promise<string>;
}>;

export type PreparedChatImageUpload = {
  blobId: string;
  confirmationToken: string;
  imageTag: string;
};

export const MAX_IMAGE_PLAINTEXT_BYTES = 8 * 1024 * 1024;
export const MAX_IMAGE_ENCRYPTED_BYTES = MAX_IMAGE_PLAINTEXT_BYTES + 64 * 1024;
export const CHAT_IMAGE_RETENTION_SECONDS = 24 * 60 * 60;
const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif'
]);
export const CHAT_IMAGE_FILE_ACCEPT = Array.from(ALLOWED_IMAGE_MIME_TYPES).join(',');

const CHAT_IMAGES_BUCKET = 'chat-images';
const WALLET_ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;

type ImageFileLike = Pick<File, 'size' | 'type'>;

export class ChatImageExpiredError extends Error {
  constructor() {
    super('This image has expired.');
    this.name = 'ChatImageExpiredError';
  }
}

export class ChatImageDecryptError extends Error {
  constructor() {
    super('This image could not be decrypted.');
    this.name = 'ChatImageDecryptError';
  }
}

export class ChatImageBlobTooLargeError extends Error {
  constructor() {
    super('Encrypted image blob exceeds the supported size limit.');
    this.name = 'ChatImageBlobTooLargeError';
  }
}

export const isChatImageExpiredError = (error: unknown): error is ChatImageExpiredError =>
  error instanceof ChatImageExpiredError;

const isChatImageDecryptError = (error: unknown): error is ChatImageDecryptError =>
  error instanceof ChatImageDecryptError;

const isChatImageBlobTooLargeError = (error: unknown): error is ChatImageBlobTooLargeError =>
  error instanceof ChatImageBlobTooLargeError;

export const isPastChatImageRetentionWindow = (
  timestamp?: number,
  nowSeconds = Math.floor(Date.now() / 1000)
): boolean =>
  typeof timestamp === 'number' &&
  Number.isFinite(timestamp) &&
  timestamp > 0 &&
  nowSeconds - timestamp >= CHAT_IMAGE_RETENTION_SECONDS;

export const isChatImageExpiredResponse = async (response: Response): Promise<boolean> => {
  if (response.status === 404 || response.status === 410) {
    return true;
  }
  if (response.status !== 400) {
    return false;
  }

  try {
    const payload = (await response.clone().json()) as {
      error?: unknown;
      message?: unknown;
      statusCode?: unknown;
    };
    const errorCode = typeof payload.error === 'string' ? payload.error.trim().toLowerCase() : '';
    const message = typeof payload.message === 'string' ? payload.message.trim().toLowerCase() : '';
    return Number(payload.statusCode) === 404 || errorCode === 'not_found' || message === 'object not found';
  } catch {
    return false;
  }
};

export const formatImageFileSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 bytes';
  }

  if (bytes < 1024) {
    return `${Math.round(bytes)} bytes`;
  }

  const kib = bytes / 1024;
  if (kib < 1024) {
    return `${kib >= 10 ? Math.round(kib) : kib.toFixed(1)} KB`;
  }

  const mib = kib / 1024;
  return `${mib >= 10 ? Math.round(mib) : mib.toFixed(1)} MB`;
};

const getSecureWebCrypto = (): { webCrypto: Crypto; subtle: SubtleCrypto } => {
  const webCrypto = globalThis.crypto;
  const subtle = webCrypto?.subtle;
  if (webCrypto && subtle) {
    return { webCrypto, subtle };
  }

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    throw new Error('Image encryption requires HTTPS. Open the app using an https:// URL.');
  }

  throw new Error('Web Crypto API is unavailable in this browser.');
};

export function parseImageTag(plaintext: string): ParsedImageTag | null {
  const m = /\[img:([0-9a-f-]+)\|([0-9a-f]+):([0-9a-f]+)\|(\d+)\|([a-z/+-]+)\]/i.exec(plaintext);
  if (!m) return null;
  const [, blobId, keyHex, ivHex, sizeBytes, mime] = m;
  const normalizedMime = mime.toLowerCase();
  const parsedSize = Number(sizeBytes);

  if (blobId.length < 8 || blobId.length > 128) return null;
  if (!/^[0-9a-f-]+$/i.test(blobId)) return null;
  if (keyHex.length !== 64 || !/^[0-9a-f]+$/i.test(keyHex)) return null;
  if (ivHex.length !== 24 || !/^[0-9a-f]+$/i.test(ivHex)) return null;
  if (!Number.isSafeInteger(parsedSize) || parsedSize <= 0 || parsedSize > MAX_IMAGE_PLAINTEXT_BYTES) return null;
  if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) return null;

  return { blobId, keyHex, ivHex, sizeBytes: parsedSize, mime: normalizedMime };
}

function buildImageBlobId(): string {
  const { webCrypto } = getSecureWebCrypto();
  if (typeof webCrypto.randomUUID === 'function') {
    return webCrypto.randomUUID();
  }

  const randomBytes = webCrypto.getRandomValues(new Uint8Array(16));
  randomBytes[6] = (randomBytes[6] & 0x0f) | 0x40;
  randomBytes[8] = (randomBytes[8] & 0x3f) | 0x80;
  const hex = bytesToHex(randomBytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normalizeImageMimeType(mime: string): string {
  return mime.trim().toLowerCase();
}

export function getImageFileValidationError(file: ImageFileLike): string | null {
  const mime = normalizeImageMimeType(file.type);
  if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
    return 'Unsupported image format. Use JPEG, PNG, WEBP, GIF, or AVIF.';
  }

  const sizeBytes = Math.floor(file.size);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    return 'The selected image is empty.';
  }
  if (sizeBytes > MAX_IMAGE_PLAINTEXT_BYTES) {
    return `Image is too large (${formatImageFileSize(sizeBytes)}). The limit is ${formatImageFileSize(MAX_IMAGE_PLAINTEXT_BYTES)} before encryption.`;
  }

  return null;
}

function validateImageFile(file: ImageFileLike): { mime: string; sizeBytes: number } {
  const validationError = getImageFileValidationError(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const mime = normalizeImageMimeType(file.type);
  const sizeBytes = Math.floor(file.size);
  return { mime, sizeBytes };
}

const getStorageErrorStatusCode = (error: unknown): number | null => {
  const rawStatus =
    error && typeof error === 'object'
      ? (error as { statusCode?: unknown; status?: unknown }).statusCode ?? (error as { status?: unknown }).status
      : null;
  const parsedStatus = Number(rawStatus);
  return Number.isFinite(parsedStatus) ? parsedStatus : null;
};

const getStorageUploadErrorMessage = async (error: unknown): Promise<string> => {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response && context.status === 409 &&
      (await readChatImageFunctionError(context))?.code === CHAT_IMAGE_DEPLOYMENT_CHANGED) {
    return 'Chat has changed. Refresh the App before attaching an image.';
  }
  const rawMessage =
    error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string'
      ? (error as { message: string }).message
      : '';
  const normalizedMessage = rawMessage.toLowerCase();
  const statusCode = getStorageErrorStatusCode(error);

  if (statusCode === 413 || normalizedMessage.includes('file size') || normalizedMessage.includes('too large')) {
    return `Encrypted upload was rejected by Supabase Storage because it is too large. Try an image under ${formatImageFileSize(MAX_IMAGE_PLAINTEXT_BYTES)}.`;
  }
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    normalizedMessage.includes('row-level security') ||
    normalizedMessage.includes('permission')
  ) {
    return 'Supabase Storage upload is blocked by policy. Apply the storage policy migration first.';
  }
  if (statusCode === 404 || normalizedMessage.includes('bucket not found')) {
    return 'Supabase Storage bucket "chat-images" does not exist yet.';
  }
  if (normalizedMessage.includes('network') || normalizedMessage.includes('fetch')) {
    return 'Encrypted image upload failed. Check your connection and try again.';
  }

  return rawMessage
    ? `Encrypted image upload failed: ${rawMessage}`
    : 'Encrypted image upload failed. Try again in a moment.';
};

async function uploadEncryptedBlob(
  blobId: string,
  encrypted: ArrayBuffer,
  mime: string,
  sizeBytes: number,
  kind: ChatImageConversationKind,
  ownerAddress: string,
  conversationTarget: string,
  ciphertextSha256: string,
  confirmationTokenHash: string,
  issuedAt: number,
  expiresAt: number,
  authorization: Readonly<{ protocol: ChatImageProtocol; contractAddress: string; token: string }>
): Promise<void> {
  const normalizedOwnerAddress = ownerAddress.trim().toLowerCase();
  if (!WALLET_ADDRESS_REGEX.test(normalizedOwnerAddress)) {
    throw new Error('Connect a wallet before sending an image.');
  }

  const { getSupabaseBrowserClient } = await import('./supabaseClient');
  const supabase = getSupabaseBrowserClient();
  const encryptedBlob = new Blob([encrypted], { type: 'application/octet-stream' });
  const headers: Record<string, string> = {
    'x-chat-image-blob-id': blobId,
    'x-chat-image-ciphertext-sha256': ciphertextSha256,
    'x-chat-image-confirmation-token-hash': confirmationTokenHash,
    'x-chat-image-kind': kind,
    'x-chat-image-mime': mime,
    'x-chat-image-owner': normalizedOwnerAddress,
    'x-chat-image-plaintext-size': String(sizeBytes),
    'x-chat-image-encrypted-size': String(encrypted.byteLength),
    'x-chat-image-target': conversationTarget,
    'x-chat-image-issued-at': String(issuedAt),
    'x-chat-image-expires-at': String(expiresAt),
    'x-chat-image-protocol': authorization.protocol,
    'x-chat-image-contract': authorization.contractAddress,
    'x-chat-image-session-token': authorization.token
  };
  const { error } = await supabase.functions.invoke('chat-image-upload', {
    body: encryptedBlob,
    headers
  });
  if (error) {
    throw new Error(await getStorageUploadErrorMessage(error));
  }
}

export async function confirmChatImageUpload(
  blobId: string,
  txHash: string,
  confirmationToken: string
): Promise<void> {
  const normalizedBlobId = blobId.trim().toLowerCase();
  const normalizedTxHash = txHash.trim().toLowerCase();
  const normalizedConfirmationToken = confirmationToken.trim().toLowerCase();
  if (!normalizedBlobId || !normalizedTxHash || !/^[a-f0-9]{64}$/.test(normalizedConfirmationToken)) {
    throw new Error('Image message transaction is unavailable.');
  }

  const { getSupabaseBrowserClient } = await import('./supabaseClient');
  const client = getSupabaseBrowserClient();
  let error: unknown;
  try {
    ({ error } = await client.functions.invoke('chat-image-confirm', {
      body: {
        blobId: normalizedBlobId,
        txHash: normalizedTxHash,
        confirmationToken: normalizedConfirmationToken
      }
    }));
  } catch (invokeError) {
    error = invokeError;
  }
  if (error) {
    throw new ChatImageConfirmError(
      'Image message was sent, but the server could not confirm image retention.',
      await classifyChatImageConfirmFailure(error)
    );
  }
}

/** The confirm server answers this text while its RPC has not seen the receipt yet. */
const CHAT_IMAGE_NOT_CONFIRMED_ANSWER = 'Image message transaction is not confirmed.';
const RETRYABLE_CHAT_IMAGE_CONFIRM_STATUSES = new Set([429, 502, 503, 504]);

export type ChatImageConfirmFailure = Readonly<{
  retryable: boolean;
  reason: 'not-confirmed' | 'busy' | 'network' | 'rejected';
  status?: number;
}>;

export class ChatImageConfirmError extends Error {
  readonly retryable: boolean;
  readonly reason: ChatImageConfirmFailure['reason'];
  readonly status?: number;

  constructor(message: string, failure: ChatImageConfirmFailure) {
    super(message);
    this.name = 'ChatImageConfirmError';
    this.retryable = failure.retryable;
    this.reason = failure.reason;
    if (failure.status !== undefined) this.status = failure.status;
  }
}

const readChatImageFunctionError = async (response: Response): Promise<{ error?: unknown; code?: unknown } | null> => {
  try {
    return await response.clone().json();
  } catch {
    return null;
  }
};

/**
 * Retry only when the answer can change without a new upload: the server RPC
 * has not seen the receipt yet, the server is busy, or the request did not
 * reach it. Every other answer (for example 403 token, 404, 409, 410) is final.
 */
const classifyChatImageConfirmFailure = async (error: unknown): Promise<ChatImageConfirmFailure> => {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === 'FunctionsFetchError' || name === 'FunctionsRelayError' || name === 'TypeError') {
    return { retryable: true, reason: 'network' };
  }
  const context = (error as { context?: unknown } | null)?.context;
  if (name === 'FunctionsHttpError' && typeof Response !== 'undefined' && context instanceof Response) {
    const status = context.status;
    if (RETRYABLE_CHAT_IMAGE_CONFIRM_STATUSES.has(status)) {
      return { retryable: true, reason: 'busy', status };
    }
    if (status === 400 && (await readChatImageFunctionError(context))?.error === CHAT_IMAGE_NOT_CONFIRMED_ANSWER) {
      return { retryable: true, reason: 'not-confirmed', status };
    }
    return { retryable: false, reason: 'rejected', status };
  }
  return { retryable: false, reason: 'rejected' };
};

async function encryptImageToBlob(file: File): Promise<{ blobId: string; encrypted: ArrayBuffer; keyHex: string; ivHex: string }> {
  const { webCrypto, subtle } = getSecureWebCrypto();
  const plainBuffer = await file.arrayBuffer();
  if (plainBuffer.byteLength > MAX_IMAGE_PLAINTEXT_BYTES) {
    throw new Error('Image is too large. The 8 MB limit applies before encryption.');
  }

  const keyBytes = webCrypto.getRandomValues(new Uint8Array(32));
  const ivBytes = webCrypto.getRandomValues(new Uint8Array(12));
  const cryptoKey = await subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const encrypted = await subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes as unknown as BufferSource },
    cryptoKey,
    plainBuffer
  );

  if ((encrypted as ArrayBuffer).byteLength > MAX_IMAGE_ENCRYPTED_BYTES) {
    throw new ChatImageBlobTooLargeError();
  }

  return {
    blobId: buildImageBlobId(),
    encrypted: encrypted as ArrayBuffer,
    keyHex: bytesToHex(keyBytes),
    ivHex: bytesToHex(ivBytes)
  };
}

export async function createEncryptedImageTagFromFile(
  file: File,
  kind: ChatImageConversationKind,
  ownerAddress: string,
  conversationTarget: string,
  authorization: ChatImageUploadAuthorization
): Promise<PreparedChatImageUpload> {
  const uploadAuthorization = Object.freeze({ ...authorization });
  const { mime, sizeBytes } = validateImageFile(file);
  if (kind !== 'direct' && kind !== 'group') throw new Error('Invalid chat image conversation kind.');
  const normalizedTarget = normalizeChatImageConversationTarget(kind, conversationTarget);
  const normalizedOwner = ownerAddress.trim().toLowerCase();
  if (!WALLET_ADDRESS_REGEX.test(normalizedOwner)) throw new Error('Connect a wallet before sending an image.');
  if (uploadAuthorization.mode !== 'session' ||
      uploadAuthorization.protocol !== (kind === 'direct' ? 'direct-v2' : 'group-v2')) {
    throw new Error('Chat image session protocol does not match its conversation kind.');
  }
  const contractAddress = uploadAuthorization.contractAddress.trim().toLowerCase();
  if (!WALLET_ADDRESS_REGEX.test(contractAddress) || /^0x0{40}$/u.test(contractAddress)) {
    throw new Error('Chat image deployment is unavailable.');
  }
  const { blobId, encrypted, keyHex, ivHex } = await encryptImageToBlob(file);
  const { webCrypto } = getSecureWebCrypto();
  const confirmationTokenBytes = webCrypto.getRandomValues(new Uint8Array(32));
  const confirmationToken = bytesToHex(confirmationTokenBytes);
  const [ciphertextSha256, confirmationTokenHash] = await Promise.all([
    sha256Hex(encrypted),
    sha256Hex(confirmationTokenBytes)
  ]);
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + CHAT_IMAGE_AUTHORIZATION_TTL_SECONDS;
  const token = (await uploadAuthorization.token()).trim();
  if (!token || token.length > 4_096) throw new Error('Chat image upload session is invalid.');
  const resolvedAuthorization = Object.freeze({
    protocol: uploadAuthorization.protocol,
    contractAddress,
    token
  });

  await uploadEncryptedBlob(
    blobId,
    encrypted,
    mime,
    sizeBytes,
    kind,
    normalizedOwner,
    normalizedTarget,
    ciphertextSha256,
    confirmationTokenHash,
    issuedAt,
    expiresAt,
    resolvedAuthorization
  );
  return {
    blobId,
    confirmationToken,
    imageTag: `[img:${blobId}|${keyHex}:${ivHex}|${sizeBytes}|${mime}]`
  };
}

async function fetchEncryptedBlob(blobId: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const { getSupabaseBrowserClient } = await import('./supabaseClient');
  const { data } = getSupabaseBrowserClient().storage.from(CHAT_IMAGES_BUCKET).getPublicUrl(blobId);
  const resp = await fetch(data.publicUrl, { signal });
  if (!resp.ok) {
    if (await isChatImageExpiredResponse(resp)) {
      throw new ChatImageExpiredError();
    }
    if (resp.status === 413) {
      throw new ChatImageBlobTooLargeError();
    }
    throw new Error(`Encrypted image download failed with HTTP ${resp.status}.`);
  }

  const contentLengthHeader = resp.headers.get('content-length');
  if (contentLengthHeader) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_IMAGE_ENCRYPTED_BYTES) {
      throw new ChatImageBlobTooLargeError();
    }
  }

  const encrypted = await resp.arrayBuffer();
  if (encrypted.byteLength > MAX_IMAGE_ENCRYPTED_BYTES) {
    throw new ChatImageBlobTooLargeError();
  }
  return encrypted;
}

async function decryptBlobToObjectUrl(
  encrypted: ArrayBuffer,
  keyHex: string,
  ivHex: string,
  mime?: string
): Promise<string> {
  if (encrypted.byteLength > MAX_IMAGE_ENCRYPTED_BYTES) {
    throw new ChatImageBlobTooLargeError();
  }

  const { subtle } = getSecureWebCrypto();
  const keyBytes = hexToBytes(keyHex);
  const ivBytes = hexToBytes(ivHex);
  const cryptoKey = await subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt']
  );
  let pt: ArrayBuffer;
  try {
    pt = (await subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes as unknown as BufferSource },
      cryptoKey,
      encrypted
    )) as ArrayBuffer;
  } catch {
    throw new ChatImageDecryptError();
  }
  if ((pt as ArrayBuffer).byteLength > MAX_IMAGE_PLAINTEXT_BYTES) {
    throw new ChatImageBlobTooLargeError();
  }
  const blob = new Blob([pt], { type: mime ?? 'application/octet-stream' });
  return URL.createObjectURL(blob);
}

export const getChatImageLoadErrorMessage = (error: unknown): string => {
  if (isChatImageDecryptError(error)) {
    return 'This image could not be decrypted. The message may be corrupted or missing its image key.';
  }
  if (isChatImageBlobTooLargeError(error)) {
    return 'This encrypted image is larger than the app can safely display.';
  }

  return 'Unable to download the encrypted image. Check your connection and try again.';
};

export async function fetchAndDecryptToUrl(
  blobId: string,
  keyHex: string,
  ivHex: string,
  mime?: string,
  signal?: AbortSignal
): Promise<string> {
  const encrypted = await fetchEncryptedBlob(blobId, signal);
  return decryptBlobToObjectUrl(encrypted, keyHex, ivHex, mime);
}
