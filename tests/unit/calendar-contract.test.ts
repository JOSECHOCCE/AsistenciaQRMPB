import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateDomainEvent } from '../../src/server/contracts/events.js';

const operations = JSON.parse(readFileSync('contracts/operaciones.json', 'utf8')) as Array<Record<string, unknown>>;
const openapi = readFileSync('contracts/openapi.yaml', 'utf8');
const catalog = readFileSync('contracts/01_catalogo_api.md', 'utf8');

describe('ST-04 public calendar contract', () => {
  it('describes the implemented authenticated read, preview and confirmed commit', () => {
    const byId = (id: string) => operations.find(operation => operation.id === id);
    expect(byId('getCalendar')).toMatchObject({ permission: 'ADMIN_MFA', query: ['schoolId', 'month'], result: 'CalendarConfigurationView' });
    expect(byId('listSchedules')).toMatchObject({ permission: 'ADMIN_MFA', query: ['schoolId', 'month'], result: 'CalendarConfigurationView' });
    expect(byId('previewCalendarReconciliation')).toMatchObject({ permission: 'ADMIN_MFA', query: ['schoolId'], body: 'CalendarProposalInput', result: 'CalendarProposal', status: 201 });
    expect(byId('commitCalendarReconciliation')).toMatchObject({ permission: 'ADMIN_MFA', query: ['schoolId'], body: 'CalendarCommitInput', result: 'CalendarCommitResult', status: 200 });
    expect(openapi).toContain("$ref: '#/components/schemas/CalendarProposalInput'");
    expect(openapi).toContain("$ref: '#/components/schemas/CalendarCommitResult'");
    expect(catalog).toContain('CalendarCommitInput → CalendarCommitResult');
  });

  it('does not advertise removed schedule and calendar mutations and preserves unrelated operations', () => {
    const ids = operations.map(operation => operation.id);
    for (const id of ['createSchedule', 'getSchedule', 'supersedeSchedule', 'createCalendarOverride', 'revokeCalendarOverride']) {
      expect(ids).not.toContain(id);
      expect(openapi).not.toContain(`operationId: ${id}`);
      expect(catalog).not.toContain(`\`${id}\``);
    }
    expect(ids).toContain('confirmGate');
    expect(openapi).toContain('operationId: confirmGate');
  });

  it('defines a versioned calendar configuration event in both event contracts', () => {
    const id = '00000000-0000-4000-8000-000000000001';
    const event = { eventId: id, eventType: 'CalendarConfigurationCommitted.v1', schemaVersion: 1,
      occurredAt: '2026-05-13T15:00:00Z', schoolId: id, aggregateType: 'CALENDAR_CONFIGURATION',
      aggregateId: id, aggregateVersion: 1, correlationId: id, payload: { proposalId: id, revision: 1, kind: 'DATE' } };
    const schema = JSON.parse(readFileSync('contracts/eventos.schema.json', 'utf8'));
    expect(schema.properties.eventType.enum).toContain(event.eventType);
    expect(validateDomainEvent(event).valid).toBe(true);
    expect(validateDomainEvent({ ...event, payload: { ...event.payload, kind: 'OTHER' } }).valid).toBe(false);
  });
});
