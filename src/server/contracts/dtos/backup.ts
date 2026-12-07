import { z } from 'zod';

export const BackupTypeSchema = z.enum(['FULL', 'DATABASE_ONLY', 'STORAGE_ONLY']);
export type BackupType = z.infer<typeof BackupTypeSchema>;

export const BackupStatusSchema = z.enum(['PENDING', 'COMPLETED', 'FAILED', 'VERIFIED']);
export type BackupStatus = z.infer<typeof BackupStatusSchema>;

export const CreateBackupInputSchema = z.object({
  backupType: BackupTypeSchema.default('FULL'),
  includeStorageObjects: z.boolean().default(true),
  encryptionKeyId: z.string().min(3).default('kms-key-school-prod-01'),
  destinationTarget: z.string().default('ISOLATED_SECONDARY_STORAGE'),
});
export type CreateBackupInput = z.infer<typeof CreateBackupInputSchema>;

export const DatabaseDumpManifestSchema = z.object({
  checksumSha256: z.string().length(64),
  sizeBytes: z.number().int().min(0),
  tableCounts: z.record(z.number().int()),
  rowCount: z.number().int().min(0),
});
export type DatabaseDumpManifest = z.infer<typeof DatabaseDumpManifestSchema>;

export const StorageItemManifestSchema = z.object({
  objectType: z.enum(['PHOTO', 'CREDENTIAL_CARD']),
  objectId: z.string(),
  referenceId: z.string(),
  checksumSha256: z.string().length(64),
  sizeBytes: z.number().int().min(0),
});
export type StorageItemManifest = z.infer<typeof StorageItemManifestSchema>;

export const StorageObjectsManifestSchema = z.object({
  photosCount: z.number().int().min(0),
  photosBytes: z.number().int().min(0),
  photosChecksumSha256: z.string().length(64),
  credentialsCount: z.number().int().min(0),
  credentialsBytes: z.number().int().min(0),
  credentialsChecksumSha256: z.string().length(64),
  items: z.array(StorageItemManifestSchema),
});
export type StorageObjectsManifest = z.infer<typeof StorageObjectsManifestSchema>;

export const BackupManifestSchema = z.object({
  backupId: z.string().uuid(),
  schoolId: z.string().uuid(),
  createdAt: z.string(),
  version: z.string().default('3.0'),
  backupType: BackupTypeSchema,
  isComplete: z.boolean(),
  database: DatabaseDumpManifestSchema,
  storage: StorageObjectsManifestSchema.nullable(),
  configuration: z.object({
    schoolName: z.string(),
    timezone: z.string(),
    checksumSha256: z.string().length(64),
  }),
  encryption: z.object({
    algorithm: z.string().default('AES-GCM-256'),
    keyId: z.string(),
    iv: z.string(),
    authTag: z.string(),
  }),
  destination: z.object({
    target: z.string(),
    path: z.string(),
  }),
  manifestChecksumSha256: z.string().length(64),
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export const FullBackupPackageSchema = z.object({
  manifest: BackupManifestSchema,
  encryptedPayloadBase64: z.string(),
  rawSizeTotalBytes: z.number().int().min(0),
  encryptedSizeBytes: z.number().int().min(0),
});
export type FullBackupPackage = z.infer<typeof FullBackupPackageSchema>;

export const VerifyBackupResultSchema = z.object({
  backupId: z.string().uuid(),
  isValid: z.boolean(),
  isComplete: z.boolean(),
  manifestChecksumValid: z.boolean(),
  databaseIntegrity: z.boolean(),
  storageIntegrity: z.boolean(),
  details: z.string(),
  missingComponents: z.array(z.string()).optional(),
});
export type VerifyBackupResult = z.infer<typeof VerifyBackupResultSchema>;

export const BackupRecordSchema = z.object({
  id: z.string().uuid(),
  schoolId: z.string().uuid(),
  actorId: z.string().uuid(),
  backupType: BackupTypeSchema,
  isComplete: z.boolean(),
  status: BackupStatusSchema,
  destinationTarget: z.string(),
  destinationPath: z.string(),
  encryptionAlgorithm: z.string(),
  manifest: BackupManifestSchema,
  manifestChecksum: z.string(),
  sizeBytes: z.number().int(),
  verifiedAt: z.string().nullable().optional(),
  verifiedBy: z.string().uuid().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BackupRecord = z.infer<typeof BackupRecordSchema>;
