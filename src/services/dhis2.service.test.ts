import {
  extractEventIdFromTrackerImport,
  mapTrackerTrackedEntityToTei,
  toTrackerOccurredAt,
} from './dhis2.service';

describe('dhis2.service tracker helpers', () => {
  it('formats occurredAt from a date-only string', () => {
    expect(toTrackerOccurredAt('2024-05-01')).toBe('2024-05-01T00:00:00.000');
    expect(toTrackerOccurredAt('2024-05-01T12:00:00.000')).toBe('2024-05-01T12:00:00.000');
  });

  it('maps tracker tracked entity payloads to the internal TEI shape', () => {
    expect(
      mapTrackerTrackedEntityToTei({
        trackedEntity: 'abc123',
        orgUnit: 'ou456',
        attributes: [{ attribute: 'attr1', value: '12' }],
      })
    ).toEqual({
      trackedEntityInstance: 'abc123',
      orgUnit: 'ou456',
      attributes: [{ attribute: 'attr1', value: '12' }],
    });
  });

  it('extracts created event ids from tracker import responses', () => {
    expect(
      extractEventIdFromTrackerImport({
        bundleReport: {
          typeReportMap: {
            EVENT: {
              objectReports: [{ uid: 'evt123' }],
            },
          },
        },
      })
    ).toBe('evt123');

    expect(
      extractEventIdFromTrackerImport({
        response: { importSummaries: [{ reference: 'legacyEvt' }] },
      })
    ).toBe('legacyEvt');
  });
});