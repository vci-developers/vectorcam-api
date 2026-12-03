import { FastifyRequest, FastifyReply } from 'fastify';
import { Specimen } from '../../../db/models';
import {
  formatSpecimenResponse,
  handleError,
  validateSpecimenSessionUnit,
  specimenImageInferenceResponseSchemaProperties,
} from '../../specimen/common';
import { findSession } from '../common';

export const schema = {
  tags: ['Sessions'],
  description: 'Create a new specimen for a session',
  params: {
    type: 'object',
    required: ['session_id'],
    properties: {
      session_id: { type: 'string' }
    }
  },
  body: {
    type: 'object',
    required: ['specimenId'],
    properties: {
      specimenId: { type: 'string' },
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

export async function createSessionSpecimen(
  request: FastifyRequest<{
    Params: { session_id: string };
    Body: {
      specimenId: string;
      sessionUnitId?: number | null;
      shouldProcessFurther?: boolean;
      expectedImages?: number;
      molecularSpecies?: string | null;
      morphSpecies?: string | null;
      morphSex?: string | null;
      morphAbdomenStatus?: string | null;
    };
  }>,
  reply: FastifyReply
) {
  const { session_id } = request.params;
  const {
    specimenId,
    sessionUnitId,
    shouldProcessFurther,
    expectedImages,
    molecularSpecies,
    morphSpecies,
    morphSex,
    morphAbdomenStatus,
  } = request.body;
  try {
    // Check if session exists
    const session = await findSession(session_id);
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }
    // Check if specimen already exists for this session
    const existing = await Specimen.findOne({ where: { sessionId: session.id, specimenId } });
    if (existing) {
      return reply.code(409).send({ error: 'A specimen with this id already exists for this session' });
    }
    const unitError = await validateSpecimenSessionUnit(session, sessionUnitId);
    if (unitError) {
      return reply.code(400).send({ error: unitError });
    }
    const specimen = await Specimen.create({ 
      sessionId: session.id,
      sessionUnitId: sessionUnitId ?? null,
      specimenId,
      shouldProcessFurther: shouldProcessFurther ?? false,
      expectedImages,
      molecularSpecies: molecularSpecies ?? null,
      morphSpecies: morphSpecies ?? null,
      morphSex: morphSex ?? null,
      morphAbdomenStatus: morphAbdomenStatus ?? null,
    });
    const formatted = await formatSpecimenResponse(specimen, false);
    return reply.code(201).send({ message: 'Specimen created successfully', specimen: formatted });
  } catch (error) {
    return handleError(error, request, reply, 'Failed to create specimen');
  }
} 