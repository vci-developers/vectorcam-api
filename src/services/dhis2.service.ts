import { config } from '../config/environment';
import Dhis2Cache from '../db/models/Dhis2Cache';

export interface TrackedEntityInstance {
  trackedEntityInstance: string;
  orgUnit: string;
  attributes: Array<{
    attribute: string;
    value: string;
    displayName?: string;
  }>;
}

export interface DataElement {
  id: string;
  displayName: string;
  valueType: string;
}

export interface EventDataValue {
  dataElement: string;
  value: string | number | boolean;
}

export interface Event {
  program: string;
  programStage: string;
  orgUnit: string;
  trackedEntityInstance: string;
  eventDate: string;
  status: 'COMPLETED' | 'ACTIVE' | 'SCHEDULE';
  dataValues: EventDataValue[];
}

interface DHIS2RequestOptions {
  signal?: AbortSignal;
  bypassCache?: boolean;
}

function isDhis2ConflictDoesNotExistError(error: unknown, entityLabel: string): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const message = error.message;
  return (
    (message.includes('409') || message.includes('Conflict')) &&
    message.includes(entityLabel) &&
    message.includes('does not exist')
  );
}

export function isStaleTrackedEntityInstanceError(error: unknown): boolean {
  return (
    isDhis2ConflictDoesNotExistError(error, 'Tracked entity instance') ||
    isDhis2ConflictDoesNotExistError(error, 'Tracked entity')
  );
}

export function isStaleOrganisationUnitError(error: unknown): boolean {
  return (
    isDhis2ConflictDoesNotExistError(error, 'Organisation unit') ||
    isDhis2ConflictDoesNotExistError(error, 'Organization unit')
  );
}

export function isStaleDhis2EntityReferenceError(error: unknown): boolean {
  return isStaleTrackedEntityInstanceError(error) || isStaleOrganisationUnitError(error);
}

export function isDhis2EventNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  const message = error.message;
  if (message.includes('Event not found for ID')) {
    return true;
  }
  const isEventRequest =
    message.includes('Failed to update event') ||
    message.includes('Failed to fetch event') ||
    message.includes('Failed to fetch tracker event');
  return isEventRequest && (message.includes('HTTP 404') || message.includes('[404]'));
}

export interface TrackerImportResponse {
  status?: string;
  validationReport?: {
    errorReports?: Array<{ message?: string; errorCode?: string }>;
    warningReports?: unknown[];
  };
  bundleReport?: {
    typeReportMap?: {
      EVENT?: {
        objectReports?: Array<{ uid?: string; errorReports?: unknown[] }>;
      };
    };
  };
  response?: {
    importSummaries?: Array<{ reference?: string }>;
  };
}

export function toTrackerOccurredAt(eventDate: string): string {
  if (eventDate.includes('T')) {
    return eventDate;
  }
  return `${eventDate}T00:00:00.000`;
}

export function mapTrackerTrackedEntityToTei(raw: {
  trackedEntity: string;
  orgUnit: string;
  attributes?: Array<{ attribute: string; value: string; displayName?: string }>;
}): TrackedEntityInstance {
  return {
    trackedEntityInstance: raw.trackedEntity,
    orgUnit: raw.orgUnit,
    attributes: raw.attributes ?? [],
  };
}

function normalizeCachedTei(cached: unknown): TrackedEntityInstance | null {
  if (!cached || typeof cached !== 'object') {
    return null;
  }
  const record = cached as Record<string, unknown>;
  if (typeof record.trackedEntityInstance === 'string' && typeof record.orgUnit === 'string') {
    return cached as TrackedEntityInstance;
  }
  if (typeof record.trackedEntity === 'string' && typeof record.orgUnit === 'string') {
    return mapTrackerTrackedEntityToTei(
      cached as {
        trackedEntity: string;
        orgUnit: string;
        attributes?: Array<{ attribute: string; value: string; displayName?: string }>;
      }
    );
  }
  return null;
}

export function extractEventIdFromTrackerImport(importResult: unknown): string | null {
  if (!importResult || typeof importResult !== 'object') {
    return null;
  }
  const legacy = (importResult as TrackerImportResponse).response?.importSummaries?.[0]?.reference;
  if (legacy) {
    return legacy;
  }
  const eventReports = (importResult as TrackerImportResponse).bundleReport?.typeReportMap?.EVENT
    ?.objectReports;
  const uid = eventReports?.find((report) => report.uid)?.uid;
  return uid ?? null;
}

function buildTrackerEventBody(
  event: Partial<Event> & Pick<Event, 'trackedEntityInstance' | 'eventDate'>,
  eventId?: string,
  enrollment?: string
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    program: event.program,
    programStage: event.programStage,
    orgUnit: event.orgUnit,
    trackedEntity: event.trackedEntityInstance,
    occurredAt: toTrackerOccurredAt(event.eventDate),
    status: event.status,
    dataValues: event.dataValues,
  };
  if (eventId) {
    body.event = eventId;
  }
  if (enrollment) {
    body.enrollment = enrollment;
  }
  return body;
}

function assertTrackerImportOk(body: TrackerImportResponse, action: string): void {
  const errors = body.validationReport?.errorReports ?? [];
  const eventObjectErrors =
    body.bundleReport?.typeReportMap?.EVENT?.objectReports?.flatMap(
      (report) => (report.errorReports as Array<{ message?: string }> | undefined) ?? []
    ) ?? [];
  const messages = [...errors, ...eventObjectErrors]
    .map((entry) => entry.message)
    .filter((message): message is string => Boolean(message));

  if (body.status === 'ERROR' || messages.length > 0) {
    const detail = messages.length > 0 ? messages.join('; ') : 'tracker import returned ERROR';
    throw new Error(`Failed to ${action}: ${detail}`);
  }
}

export interface Dhis2ErrorLog {
  action: string;
  httpStatus: number;
  httpStatusText: string;
  responseBodyRaw: string;
  responseBody: unknown;
}

export class Dhis2HttpError extends Error {
  readonly action: string;
  readonly httpStatus: number;
  readonly httpStatusText: string;
  readonly responseBodyRaw: string;
  readonly responseBody: unknown;

  constructor(params: {
    action: string;
    httpStatus: number;
    httpStatusText: string;
    responseBodyRaw: string;
    responseBody: unknown;
    message: string;
  }) {
    super(params.message);
    this.name = 'Dhis2HttpError';
    this.action = params.action;
    this.httpStatus = params.httpStatus;
    this.httpStatusText = params.httpStatusText;
    this.responseBodyRaw = params.responseBodyRaw;
    this.responseBody = params.responseBody;
  }

  toErrorLog(): Dhis2ErrorLog {
    return {
      action: this.action,
      httpStatus: this.httpStatus,
      httpStatusText: this.httpStatusText,
      responseBodyRaw: this.responseBodyRaw,
      responseBody: this.responseBody,
    };
  }
}

export function getDhis2ErrorLog(error: unknown): Dhis2ErrorLog | null {
  if (error instanceof Dhis2HttpError) {
    return error.toErrorLog();
  }
  return null;
}

export function formatDhis2ErrorLogForStorage(errorLog: Dhis2ErrorLog): string {
  return JSON.stringify(errorLog);
}

async function throwDhis2HttpError(response: Response, action: string): Promise<never> {
  const bodyText = (await response.text()).trim();
  const statusPart = `HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;

  let responseBody: unknown = bodyText;
  let detail = bodyText;
  if (bodyText) {
    try {
      const parsed = JSON.parse(bodyText) as {
        message?: string;
        httpStatusCode?: number;
        status?: string;
      };
      responseBody = parsed;
      if (parsed.message) {
        const codePrefix =
          parsed.httpStatusCode != null ? `[${parsed.httpStatusCode}] ` : '';
        const statusSuffix = parsed.status ? ` (${parsed.status})` : '';
        detail = `${codePrefix}${parsed.message}${statusSuffix}`;
      }
    } catch {
      // use raw body
    }
  }

  const suffix = detail ? ` — ${detail}` : '';
  throw new Dhis2HttpError({
    action,
    httpStatus: response.status,
    httpStatusText: response.statusText,
    responseBodyRaw: bodyText,
    responseBody,
    message: `Failed to ${action}: ${statusPart}${suffix}`,
  });
}

class DHIS2Service {
  private baseUrl: string;
  private authHeader: string;
  private programStageId: string;

  constructor() {
    this.baseUrl = config.dhis2.baseUrl;
    this.programStageId = config.dhis2.programStageId;
    const auth = Buffer.from(
      `${config.dhis2.username}:${config.dhis2.password}`
    ).toString('base64');
    this.authHeader = `Basic ${auth}`;
  }

  /**
   * Search for Tracked Entity Instances by organization unit and attribute filter
   */
  private async getFromCache<T>(
    cacheType: 'orgUnit' | 'tei' | 'dataElementMap',
    cacheKey: string
  ): Promise<T | null> {
    try {
      const cached = await Dhis2Cache.findOne({
        where: {
          programStageId: this.programStageId,
          cacheType,
          cacheKey,
        },
      });

      if (cached) {
        return JSON.parse(cached.cacheValue) as T;
      }

      return null;
    } catch (error) {
      console.error('Error reading from cache:', error);
      return null;
    }
  }

  /**
   * Save value to cache in database
   */
  private async saveToCache(
    cacheType: 'orgUnit' | 'tei' | 'dataElementMap',
    cacheKey: string,
    value: any
  ): Promise<void> {
    try {
      await Dhis2Cache.upsert({
        programStageId: this.programStageId,
        cacheType,
        cacheKey,
        cacheValue: JSON.stringify(value),
      });
    } catch (error) {
      console.error('Error saving to cache:', error);
      // Don't throw - caching is not critical
    }
  }

  /**
   * Get organization unit ID by name (with database caching)
   */
  private async getOrgUnitId(
    healthCenterName: string,
    options: DHIS2RequestOptions = {}
  ): Promise<string | null> {
    options.signal?.throwIfAborted();

    if (!options.bypassCache) {
      const cached = await this.getFromCache<string>('orgUnit', healthCenterName);
      if (cached) {
        return cached;
      }
    }

    // Fetch from DHIS2
    const orgUnitResponse = await fetch(
      `${this.baseUrl}/api/organisationUnits.json?filter=name:eq:${encodeURIComponent(healthCenterName)}&fields=id,name&paging=false`,
      {
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        signal: options.signal,
      }
    );

    if (!orgUnitResponse.ok) {
      throw new Error(`Failed to fetch organization unit: ${orgUnitResponse.statusText}`);
    }

    const orgUnitData = await orgUnitResponse.json() as any;
    
    if (!orgUnitData.organisationUnits || orgUnitData.organisationUnits.length === 0) {
      return null;
    }

    const orgUnitId = orgUnitData.organisationUnits[0].id;

    // Save to cache
    await this.saveToCache('orgUnit', healthCenterName, orgUnitId);

    return orgUnitId;
  }

  /**
   * Drop cached org unit for a health center so the next lookup hits DHIS2.
   */
  async invalidateOrgUnitCache(healthCenterName: string): Promise<void> {
    try {
      await Dhis2Cache.destroy({
        where: {
          programStageId: this.programStageId,
          cacheType: 'orgUnit',
          cacheKey: healthCenterName,
        },
      });
    } catch (error) {
      console.error('Error invalidating org unit cache:', error);
    }
  }

  /**
   * Drop cached TEI for a household so the next lookup hits DHIS2.
   */
  async invalidateTeiCache(houseNumber: string): Promise<void> {
    try {
      await Dhis2Cache.destroy({
        where: {
          programStageId: this.programStageId,
          cacheType: 'tei',
          cacheKey: houseNumber,
        },
      });
    } catch (error) {
      console.error('Error invalidating TEI cache:', error);
    }
  }

  /**
   * Search for Tracked Entity Instances by organization unit and attribute filter (with database caching)
   */
  async searchTrackedEntityInstances(
    orgUnitName: string,
    houseNumber: string,
    options: DHIS2RequestOptions = {}
  ): Promise<TrackedEntityInstance | null> {
    try {
      options.signal?.throwIfAborted();

      if (!options.bypassCache) {
        const cached = await this.getFromCache<unknown>('tei', houseNumber);
        const normalized = normalizeCachedTei(cached);
        if (normalized) {
          return normalized;
        }
      }

      // Get organization unit ID (uses cache internally)
      const orgUnitId = await this.getOrgUnitId(orgUnitName, options);
      if (!orgUnitId) {
        return null;
      }

      // Search for TEI with the house number attribute
      // First, find the attribute ID for "MAL 001-ER05. House Number"
      const attributesResponse = await fetch(
        `${this.baseUrl}/api/trackedEntityAttributes.json?filter=displayName:like:House Number&fields=id,displayName&paging=false`,
        {
          headers: {
            Authorization: this.authHeader,
            'Content-Type': 'application/json',
          },
          signal: options.signal,
        }
      );

      if (!attributesResponse.ok) {
        throw new Error(`Failed to fetch attributes: ${attributesResponse.statusText}`);
      }

      const attributesData = await attributesResponse.json() as any;
      
      if (!attributesData.trackedEntityAttributes || attributesData.trackedEntityAttributes.length === 0) {
        throw new Error('House Number attribute not found in DHIS2');
      }

      const houseNumberAttributeId = attributesData.trackedEntityAttributes[0].id;

      const teiQuery = new URLSearchParams({
        orgUnit: orgUnitId,
        program: config.dhis2.programId,
        filter: `${houseNumberAttributeId}:eq:${houseNumber}`,
        pageSize: '2',
        fields: 'trackedEntity,orgUnit,attributes[attribute,value,displayName]',
      });

      const teiResponse = await fetch(
        `${this.baseUrl}/api/tracker/trackedEntities?${teiQuery}`,
        {
          headers: {
            Authorization: this.authHeader,
            'Content-Type': 'application/json',
          },
          signal: options.signal,
        }
      );

      if (!teiResponse.ok) {
        await throwDhis2HttpError(teiResponse, 'search tracked entities');
      }

      const teiData = (await teiResponse.json()) as {
        trackedEntities?: Array<{
          trackedEntity: string;
          orgUnit: string;
          attributes?: Array<{ attribute: string; value: string; displayName?: string }>;
        }>;
      };

      if (!teiData.trackedEntities || teiData.trackedEntities.length === 0) {
        return null;
      }

      if (teiData.trackedEntities.length > 1) {
        throw new Error(
          `Multiple tracked entities found for org unit "${orgUnitName}" and house number "${houseNumber}"`
        );
      }

      const tei = mapTrackerTrackedEntityToTei(teiData.trackedEntities[0]);

      await this.saveToCache('tei', houseNumber, tei);

      return tei;
    } catch (error) {
      console.error('Error searching for TEI:', error);
      throw error;
    }
  }

  /**
   * Get data elements for a program stage
   */
  async getProgramStageDataElements(options: DHIS2RequestOptions = {}): Promise<DataElement[]> {
    try {
      options.signal?.throwIfAborted();

      const response = await fetch(
        `${this.baseUrl}/api/programStages/${config.dhis2.programStageId}.json?fields=programStageDataElements[dataElement[id,displayName,valueType]]`,
        {
          headers: {
            Authorization: this.authHeader,
            'Content-Type': 'application/json',
          },
          signal: options.signal,
        }
      );

      if (!response.ok) {
        throw new Error(`Failed to fetch program stage data elements: ${response.statusText}`);
      }

      const data = await response.json() as any;

      if (!data.programStageDataElements) {
        return [];
      }

      return data.programStageDataElements.map((psde: any) => ({
        id: psde.dataElement.id,
        displayName: psde.dataElement.displayName,
        valueType: psde.dataElement.valueType,
      }));
    } catch (error) {
      console.error('Error fetching program stage data elements:', error);
      throw error;
    }
  }

  /**
   * Build a map of data element display names to IDs (with database caching)
   */
  async getDataElementMap(options: DHIS2RequestOptions = {}): Promise<Map<string, string>> {
    options.signal?.throwIfAborted();

    // Check cache first - use program stage ID as key
    const cached = await this.getFromCache<Array<[string, string]>>('dataElementMap', this.programStageId);
    if (cached) {
      return new Map(cached);
    }

    const dataElements = await this.getProgramStageDataElements(options);
    const map = new Map<string, string>();

    for (const de of dataElements) {
      map.set(de.displayName, de.id);
    }

    // Save to cache - convert Map to array for JSON serialization
    await this.saveToCache('dataElementMap', this.programStageId, Array.from(map.entries()));

    return map;
  }

  private async getTrackerEventEnrollment(
    eventId: string,
    options: DHIS2RequestOptions = {}
  ): Promise<string | null> {
    options.signal?.throwIfAborted();

    const response = await fetch(
      `${this.baseUrl}/api/tracker/events/${encodeURIComponent(eventId)}?fields=enrollment`,
      {
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        signal: options.signal,
      }
    );

    if (response.status === 404) {
      return null;
    }

    if (!response.ok) {
      await throwDhis2HttpError(response, 'fetch tracker event enrollment');
    }

    const data = (await response.json()) as { enrollment?: string };
    return data.enrollment ?? null;
  }

  private async resolveEnrollmentForTrackedEntity(
    trackedEntityId: string,
    programId: string,
    orgUnitId: string | undefined,
    options: DHIS2RequestOptions = {}
  ): Promise<string> {
    options.signal?.throwIfAborted();

    const query = new URLSearchParams({
      trackedEntity: trackedEntityId,
      program: programId,
      fields: 'enrollment,orgUnit,status',
      pageSize: '20',
    });

    const response = await fetch(`${this.baseUrl}/api/tracker/enrollments?${query}`, {
      headers: {
        Authorization: this.authHeader,
        'Content-Type': 'application/json',
      },
      signal: options.signal,
    });

    if (!response.ok) {
      await throwDhis2HttpError(response, 'resolve enrollment');
    }

    const data = (await response.json()) as {
      enrollments?: Array<{ enrollment: string; orgUnit?: string; status?: string }>;
    };

    const enrollments = data.enrollments ?? [];
    if (enrollments.length === 0) {
      throw new Error(
        `No DHIS2 enrollment found for tracked entity ${trackedEntityId} in program ${programId}`
      );
    }

  const sameOrgUnit =
    orgUnitId != null
      ? enrollments.filter((entry) => entry.orgUnit === orgUnitId)
      : enrollments;
    const candidates = sameOrgUnit.length > 0 ? sameOrgUnit : enrollments;
    const active = candidates.find((entry) => entry.status === 'ACTIVE');
    return (active ?? candidates[0]).enrollment;
  }

  private async importTrackerEvents(
    events: Array<Record<string, unknown>>,
    importStrategy: 'CREATE' | 'UPDATE' | 'CREATE_AND_UPDATE',
    action: string,
    options: DHIS2RequestOptions = {}
  ): Promise<TrackerImportResponse> {
    options.signal?.throwIfAborted();

    const query = new URLSearchParams({
      async: 'false',
      importMode: 'COMMIT',
      importStrategy,
    });

    const response = await fetch(`${this.baseUrl}/api/tracker?${query}`, {
      method: 'POST',
      headers: {
        Authorization: this.authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ events }),
      signal: options.signal,
    });

    const bodyText = await response.text();
    let body: TrackerImportResponse = {};
    if (bodyText) {
      try {
        body = JSON.parse(bodyText) as TrackerImportResponse;
      } catch {
        body = {};
      }
    }

    if (!response.ok) {
      const detail = bodyText.trim();
      throw new Dhis2HttpError({
        action,
        httpStatus: response.status,
        httpStatusText: response.statusText,
        responseBodyRaw: bodyText,
        responseBody: body,
        message: `Failed to ${action}: HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}${detail ? ` — ${detail}` : ''}`,
      });
    }

    assertTrackerImportOk(body, action);
    return body;
  }

  /**
   * Create or update an event for a tracked entity instance
   */
  async createEvent(event: Event, options: DHIS2RequestOptions = {}): Promise<TrackerImportResponse> {
    try {
      options.signal?.throwIfAborted();
      const enrollment = await this.resolveEnrollmentForTrackedEntity(
        event.trackedEntityInstance,
        event.program,
        event.orgUnit,
        options
      );
      return await this.importTrackerEvents(
        [buildTrackerEventBody(event, undefined, enrollment)],
        'CREATE',
        'create event',
        options
      );
    } catch (error) {
      console.error('Error creating event:', error);
      throw error;
    }
  }

  /**
   * Check if an event already exists for a TEI and date
   */
  async getExistingEvent(
    teiId: string,
    eventDate: string,
    options: DHIS2RequestOptions = {}
  ): Promise<any | null> {
    try {
      options.signal?.throwIfAborted();

      const query = new URLSearchParams({
        trackedEntity: teiId,
        programStage: config.dhis2.programStageId,
        occurredAfter: toTrackerOccurredAt(eventDate),
        occurredBefore: toTrackerOccurredAt(eventDate),
        pageSize: '5',
        fields: 'event,occurredAt,dataValues[dataElement,value]',
      });

      const response = await fetch(`${this.baseUrl}/api/tracker/events?${query}`, {
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        signal: options.signal,
      });

      if (!response.ok) {
        await throwDhis2HttpError(response, 'fetch existing events');
      }

      const data = (await response.json()) as {
        events?: Array<{
          event: string;
          occurredAt?: string;
          dataValues?: Array<{ dataElement: string; value: string }>;
        }>;
      };

      if (!data.events || data.events.length === 0) {
        return null;
      }

      const match = data.events[0];
      return {
        event: match.event,
        eventDate: match.occurredAt?.split('T')[0] ?? eventDate,
        dataValues: match.dataValues,
      };
    } catch (error) {
      console.error('Error fetching existing event:', error);
      throw error;
    }
  }

  /**
   * Returns false when DHIS2 responds with event-not-found (404), e.g.
   * { "httpStatusCode": 404, "message": "Event not found for ID …" }.
   */
  async eventExists(eventId: string, options: DHIS2RequestOptions = {}): Promise<boolean> {
    options.signal?.throwIfAborted();

    const response = await fetch(
      `${this.baseUrl}/api/tracker/events/${encodeURIComponent(eventId)}?fields=event`,
      {
        headers: {
          Authorization: this.authHeader,
          'Content-Type': 'application/json',
        },
        signal: options.signal,
      }
    );

    if (response.status === 404) {
      return false;
    }

    if (!response.ok) {
      await throwDhis2HttpError(response, 'fetch tracker event');
    }

    return true;
  }

  /**
   * Update an existing event
   */
  async updateEvent(
    eventId: string,
    event: Partial<Event>,
    options: DHIS2RequestOptions = {}
  ): Promise<TrackerImportResponse> {
    try {
      options.signal?.throwIfAborted();

      if (!event.program || !event.programStage || !event.orgUnit || !event.trackedEntityInstance || !event.eventDate) {
        throw new Error('updateEvent requires program, programStage, orgUnit, trackedEntityInstance, and eventDate');
      }

      let enrollment = await this.getTrackerEventEnrollment(eventId, options);
      if (!enrollment) {
        enrollment = await this.resolveEnrollmentForTrackedEntity(
          event.trackedEntityInstance,
          event.program,
          event.orgUnit,
          options
        );
      }

      return await this.importTrackerEvents(
        [
          buildTrackerEventBody(
            {
              program: event.program,
              programStage: event.programStage,
              orgUnit: event.orgUnit,
              trackedEntityInstance: event.trackedEntityInstance,
              eventDate: event.eventDate,
              status: event.status ?? 'COMPLETED',
              dataValues: event.dataValues ?? [],
            },
            eventId,
            enrollment
          ),
        ],
        'UPDATE',
        'update event',
        options
      );
    } catch (error) {
      console.error('Error updating event:', error);
      throw error;
    }
  }
}

export const dhis2Service = new DHIS2Service();

