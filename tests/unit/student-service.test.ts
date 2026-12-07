import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { sanitizeAndStripExif } from '../../src/server/students/image_sanitizer.js';
import { StudentService } from '../../src/server/students/student_service.js';
import { ControlledTestClock } from '../../src/server/utils/clock.js';

describe('ST-05 student service', () => {
  it('decodes and recodes pixels, strips metadata and creates a real thumbnail', async () => {
    const source = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#4a6470' } })
      .jpeg().withExif({ IFD0: { Artist: 'Synthetic fixture' } }).toBuffer();
    const result = await sanitizeAndStripExif(source, 'image/jpeg');
    expect((await sharp(result.sanitizedBuffer).metadata()).exif).toBeUndefined();
    expect((await sharp(result.thumbnailBuffer).metadata()).width).toBe(160);
    expect(result.thumbnailBuffer.equals(result.sanitizedBuffer)).toBe(false);
  });

  it('rejects a forged image header and oversized uploads instead of storing partial bytes', async () => {
    const forged = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(100)]);
    await expect(Promise.resolve().then(() => sanitizeAndStripExif(forged, 'image/jpeg'))).rejects.toThrow();
    await expect(Promise.resolve().then(() => sanitizeAndStripExif(Buffer.alloc(2 * 1024 * 1024 + 1)))).rejects.toThrow();
  });

  it('preserves search and paging, adds exact DNI and effective-day configured shift filters', async () => {
    const queries: { sql: string; values?: unknown[] }[] = [];
    const pool = { query: async (sql: string, values?: unknown[]) => {
      queries.push({ sql, values });
      return { rows: sql.includes('account_roles') ? [{}] : [] };
    } };
    const service = new StudentService(pool as never, new ControlledTestClock('2026-11-08T03:00:00Z'), {} as never);
    await service.listStudents('actor', 'school', { search: 'Est', dni: '12345678', shift: 'morning', cursor: 'PREV', limit: 10 } as never);
    const query = queries.at(-1)!;
    expect(query.sql).toContain('ILIKE');
    expect(query.sql).toContain('document_type');
    expect(query.sql).toContain('valid_from <=');
    expect(query.sql).toContain('valid_to >=');
    expect(query.sql).toContain('e.status IN');
    expect(query.values).toContain('12345678');
    expect(query.values).toContain('MANANA');
    expect(query.values).toContain('PRIMARIA');
    expect(query.values).toContain('2026-11-07');
    expect(query.values).toContain('PREV');
    expect(query.values).toContain(11);
  });

  it('searches the annual roster by exact DNI, retaining leading zeros and the name/code search', async () => {
    const queries: { sql: string; args: unknown[] }[] = [];
    const pool = { query: async (sql: string, args: unknown[]) => {
      queries.push({ sql, args });
      if (sql.includes('account_roles')) return { rows: [{}] };
      if (sql.includes('FROM app.academic_years')) {
        return { rows: [{ id: 'year', name: '2026', status: 'OPEN', start_date: '2026-03-16', end_date: '2026-12-18' }] };
      }
      return { rows: [] };
    } };
    const service = new StudentService(pool as never, new ControlledTestClock('2026-11-08T03:00:00Z'), {} as never);
    await service.listRoster('actor', 'school', { search: '00000023' });
    const rosterQueries = queries.filter(({ sql }) => sql.includes('FROM app.enrollments e'));
    expect(rosterQueries).toHaveLength(2);
    for (const { sql, args } of rosterQueries) {
      expect(sql).toMatch(/stu\.document_type = 'DNI' AND stu\.document_number = \$\d+/);
      expect(sql).toContain('stu.given_names ILIKE');
      expect(sql).toContain('stu.code ILIKE');
      expect(args).toContain('00000023');
      expect(args).toContain('%00000023%');
    }
  });

  it('retrieves an exact school student with current private-photo availability', async () => {
    const date = new Date('2026-11-08T03:00:00Z');
    const row = {
      id: 'student', school_id: 'school', code: 'SIM-0001', given_names: 'Registro',
      family_names: 'Sintético', status: 'ACTIVE', version: 1, created_at: date, updated_at: date,
    };
    const pool = { query: async (sql: string, args: unknown[]) => {
      if (sql.includes('account_roles')) return { rows: [{}] };
      expect(args).toEqual(['school', 'student']);
      const photoAvailable = sql.includes("p.status='ACTIVE'") && sql.includes('p.school_id=s.school_id');
      return { rows: [{ ...row, photo_available: photoAvailable }] };
    } };
    const service = new StudentService(pool as never, new ControlledTestClock(date.toISOString()), {} as never);
    await expect(service.getStudent('actor', 'school', 'student')).resolves.toMatchObject({
      id: 'student', schoolId: 'school', photoAvailable: true,
    });
  });
});
