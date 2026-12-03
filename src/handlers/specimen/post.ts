import { FastifyRequest, FastifyReply } from 'fastify';
import { 
  findSessionById, 
  handleError, 
  formatSpecimenResponse,
  validateSpecimenSessionUnit,
  specimenImageInferenceResponseSchemaProperties,
} from './common';
import { Specimen } from '../../db/models';
import { findSessionSpecimen } from '../session/common';

interface CreateSpecimenRequest {
  specimenId: string;
  sessionId: number;
  sessionUnitId?: number | null;
  shouldProcessFurther?: boolean;
  expectedImages?: number;
  molecularSpecies?: string | null;
  morphSpecies?: string | null;
  morphSex?: string | null;
  morphAbdomenStatus?: string | null;
}

export const schema = {
  tags: ['Specimens'],
  description: 'Create a new specimen',
  body: {
    type: 'object',
    required: ['sessionId', 'specimenId'],
    properties: {
      specimenId: { type: 'string' },
      sessionId: { type: 'number' },
      sessionUnitId: { type: ['number', 'null'] },
      shouldProcessFurther: { type: 'boolean' },
      expectedImages: { type: 'number' },
      molecularSpecies: { type: ['string', 'null'], maxLength: 255 },
      morphSpecies: { type: ['string', 'null'], maxLength: 255 },
      morphSex: { type: ['string', 'null'], maxLength: 50 },
      morphAbdomenStatus: { type: ['string', 'null'], maxLength: 100 },
    }
  },
  response: {
    201: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        specimen: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            specimenId: { type: 'string' },
            sessionId: { type: 'number' },
            sessionUnitId: { type: ['number', 'null'] },
            sessionUnit: {
              anyOf: [
                { type: 'null' },
                {
                  type: 'object',
                  properties: {
                    id: { type: 'number' },
                    frontendId: { type: ['string', 'null'] },
                    sessionId: { type: 'number' },
                    unitOrder: { type: 'number' },
                    createdAt: { type: ['number', 'null'] },
                    updatedAt: { type: ['number', 'null'] },
                  },
                },
              ],
            },
            thumbnailUrl: { type: ['string', 'null'] },
            thumbnailImageId: { type: ['number', 'null'] },
            shouldProcessFurther: { type: 'boolean' },
            expectedImages: { type: 'number' },
            molecularSpecies: { type: ['string', 'null'] },
            morphSpecies: { type: ['string', 'null'] },
            morphSex: { type: ['string', 'null'] },
            morphAbdomenStatus: { type: ['string', 'null'] },
            thumbnailImage: {
              anyOf: [
                { type: 'null' },
                {
                  type: 'object',
                  properties: {
                    id: { type: 'number' },
                    url: { type: 'string' },
                    metadata: { type: ['object', 'null'], additionalProperties: true },
                    species: { type: ['string', 'null'] },
                    sex: { type: ['string', 'null'] },
                    abdomenStatus: { type: ['string', 'null'] },
                    appSpecies: { type: ['string', 'null'] },
                    appSex: { type: ['string', 'null'] },
                    appAbdomenStatus: { type: ['string', 'null'] },
                    capturedAt: { type: ['number', 'null'] },
                    submittedAt: { type: 'number' },
                    ...specimenImageInferenceResponseSchemaProperties,
                  }
                }
              ]
            }
          }
        }
      }
    }
  }
};

export async function createSpecimen(
  request: FastifyRequest<{ Body: CreateSpecimenRequest }>,
  reply: FastifyReply
): Promise<void> {
  try {
    const {
      specimenId,
      sessionId,
      sessionUnitId,
      shouldProcessFurther,
      expectedImages,
      molecularSpecies,
      morphSpecies,
      morphSex,
      morphAbdomenStatus,
    } = request.body;

    // Check if session exists
    const session = await findSessionById(sessionId);
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    if (!(await request.access.canAccessSite('specimen:write', session.siteId))) {
      return reply.code(403).send({ error: 'Forbidden: No access to create specimens for sessions from this site' });
    }

    // Check if specimenId is unique
    const existingSpecimen = await findSessionSpecimen(session.id, specimenId);
    if (existingSpecimen) {
      return reply.code(409).send({ error: 'A specimen with this id already exists' });
    }

    const unitError = await validateSpecimenSessionUnit(session, sessionUnitId);
    if (unitError) {
      return reply.code(400).send({ error: unitError });
    }

    // Create the specimen first
    const specimen = await Specimen.create({
      specimenId,
      sessionId,
      sessionUnitId: sessionUnitId ?? null,
      shouldProcessFurther: shouldProcessFurther ?? false,
      expectedImages,
      molecularSpecies: molecularSpecies ?? null,
      morphSpecies: morphSpecies ?? null,
      morphSex: morphSex ?? null,
      morphAbdomenStatus: morphAbdomenStatus ?? null,
    });

    const formattedResponse = await formatSpecimenResponse(specimen, false);

    return reply.code(201).send({
      message: 'Specimen created successfully',
      specimen: formattedResponse
    });
  } catch (error: any) {
    // Handle unique constraint error from DB
    if (error.name === 'SequelizeUniqueConstraintError') {
      return reply.code(409).send({ error: 'A specimen with this id already exists' });
    }
    return handleError(error, request, reply, 'Failed to create specimen');
  }
} 