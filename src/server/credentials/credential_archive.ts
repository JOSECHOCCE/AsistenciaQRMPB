import { ConflictError, ValidationError } from '../contracts/errors.js';
import { buildZip } from '../utils/xlsx_zip.js';
import { renderBatchPrintPdf } from './card_pdf_storage.js';
import { serializeBatchPrintSnapshot, type CredentialService } from './credential_service.js';

export const MAX_ARCHIVE_BATCHES = 80;
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;

function folderPart(value: string): string {
  const clean = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 60).replace(/^[._-]+|[._-]+$/g, '').toLowerCase();
  return !clean || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? `grupo-${clean || 'sin-nombre'}` : clean;
}

export async function createBatchArchive(
  service: CredentialService,
  actorId: string,
  schoolId: string,
  input: { batchIds: string[]; format: 'a4' | 'pvc'; scope: 'section' | 'shift' | 'school' },
  readPdf: (schoolId: string, path: string, checksum: string) => Promise<Buffer>
): Promise<Buffer> {
  const groups = await service.getBatchArchiveGroups(actorId, schoolId, input.batchIds);
  if (input.scope === 'section' && groups.length !== 1) throw new ValidationError('La descarga por sección admite un solo lote.');
  const files: Array<{ name: string; content: Buffer }> = [];
  const snapshots = new Map<string, string>();
  const paths = new Set<string>();
  let totalBytes = 0;
  let totalCards = 0;
  const accountBytes = (bytes: Buffer) => {
    totalBytes += bytes.length;
    if (totalBytes > MAX_ARCHIVE_BYTES) throw new ValidationError('La descarga supera 64 MiB. Descarga por turno o sección.');
    return bytes;
  };
  for (const group of groups) {
    let bytes: Buffer;
    if (input.format === 'pvc') {
      const info = await service.getBatchPrintData(actorId, schoolId, group.batchId);
      totalCards += info.cards.length;
      if (totalCards > 5000) throw new ValidationError('La descarga supera 5000 carnets. Descarga por turno o sección.');
      bytes = accountBytes(await renderBatchPrintPdf(info, async (path, checksum) => accountBytes(await readPdf(schoolId, path, checksum))));
      snapshots.set(info.batchId, serializeBatchPrintSnapshot(info));
    } else {
      const artifact = await service.getBatchArtifact(actorId, schoolId, group.batchId);
      bytes = accountBytes(await readPdf(schoolId, artifact.pdfArtifactPath, artifact.pdfChecksum));
    }
    const level = folderPart(group.levelName);
    const grade = folderPart(group.gradeName);
    const section = folderPart(group.sectionName);
    let name = `${level}/${grade}/${section}/carnets-${input.format}-${grade}-${section}.pdf`;
    // Distinct sections may normalize to the same label; never overwrite their files.
    if (paths.has(name)) name = `${level}/${grade}/${section}-${group.sectionId}/carnets-${input.format}-${grade}-${section}.pdf`;
    paths.add(name);
    files.push({ name, content: bytes });
  }
  const current = await service.getBatchArchiveGroups(actorId, schoolId, input.batchIds);
  if (JSON.stringify(groups) !== JSON.stringify(current)) throw new ConflictError('Los grupos cambiaron. Vuelve a descargar los lotes.');
  for (const [batchId, snapshot] of snapshots) {
    const currentBatch = await service.getBatchPrintData(actorId, schoolId, batchId, false);
    if (snapshot !== serializeBatchPrintSnapshot(currentBatch)) {
      throw new ConflictError('Las credenciales del lote cambiaron. Vuelve a descargar para imprenta.');
    }
  }
  const archive = buildZip(files);
  if (archive.length > MAX_ARCHIVE_BYTES) throw new ValidationError('La descarga supera 64 MiB. Descarga por turno o sección.');
  for (const group of groups) {
    await service.recordBatchDownloadAudit(actorId, schoolId, group.batchId, input.format === 'pvc' ? 'pvc' : undefined);
  }
  return archive;
}
