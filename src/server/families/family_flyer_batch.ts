import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { DependencyUnavailableError } from '../contracts/errors.js';

export interface FamilyFlyerBatch {
  id: string;
  scopeLabel: string;
  fileName: string;
  generatedCount: number;
  issuedAt: string;
  expiresAt: string;
}

export interface FamilyFlyerBatchRow {
  id: string;
  scope_label: string;
  file_name: string;
  generated_count: number;
  issued_at: Date;
  expires_at: Date;
}

export function familyFlyerBatchView(row: FamilyFlyerBatchRow): FamilyFlyerBatch {
  return {
    id: row.id,
    scopeLabel: row.scope_label,
    fileName: row.file_name,
    generatedCount: row.generated_count,
    issuedAt: row.issued_at.toISOString(),
    expiresAt: row.expires_at.toISOString(),
  };
}

const purpose = 'family-flyer-pdf:v1';

function artifactKey(secret: string | undefined): Buffer {
  if (!secret || secret.length < 32) throw new DependencyUnavailableError();
  return createHmac('sha256', secret).update(purpose).digest();
}

export function sealFamilyFlyerPdf(pdf: Buffer, secret: string | undefined, schoolId: string, batchId: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', artifactKey(secret), iv);
  cipher.setAAD(Buffer.from(`${purpose}:${schoolId}:${batchId}`));
  const ciphertext = Buffer.concat([cipher.update(pdf), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ciphertext]);
}

export function openFamilyFlyerPdf(envelope: Buffer, secret: string | undefined, schoolId: string, batchId: string): Buffer {
  if (envelope[0] !== 1 || envelope.length <= 29) throw new DependencyUnavailableError();
  try {
    const cipher = createDecipheriv('aes-256-gcm', artifactKey(secret), envelope.subarray(1, 13));
    cipher.setAAD(Buffer.from(`${purpose}:${schoolId}:${batchId}`));
    cipher.setAuthTag(envelope.subarray(13, 29));
    return Buffer.concat([cipher.update(envelope.subarray(29)), cipher.final()]);
  } catch {
    throw new DependencyUnavailableError();
  }
}
