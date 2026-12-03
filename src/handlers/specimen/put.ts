import { FastifyRequest, FastifyReply } from 'fastify';
import { Op } from 'sequelize';
import {
  formatSpecimenResponse,
  handleError,
  validateSpecimenSessionUnit,
  specimenImageInferenceResponseSchemaProperties,
} from './common';
import { Specimen, SpecimenImage, Session } from '../../db/models';
import { getChangedFields, logReviewAction } from '../../services/reviewActionLog.service';

interface UpdateSpecimenRequest {
  specimenId?: string;
  sessionUnitId?: number | null;
  thumbnailImageId?: number;
  shouldProcessFurther?: boolean;
  expectedImages?: number;
  molecularSpecies?: string | null;
  morphSpecies?: string | null;
  morphSex?: string | null;
  morphAbdomenStatus?: string | null;
}

export const schema = {
  tags: ['Specimens'],
  description: 'Update specimen details',
  params: {
    type: 'object',
    properties: {
      specimen_id: { type: 'number' }
    }
  },
  body: {
    type: 'object',
    properties: {
      specimenId: { type: 'string' },
      sessionUnitId: { type: ['number', 'null'] },
      thumbnailImageId: { type: 'number' },
      shouldProcessFurther: { type: 'boolean' },
      expectedImages: { type: 'number' },
      molecularSpecies: { type: ['string', 'null'], maxLength: 255 },
      morphSpecies: { type: ['string', 'null'], maxLength: 255 },
      morphSex: { type: ['string', 'null'], maxLength: 50 },
      morphAbdomenStatus: { type: ['string', 'null'], maxLength: 100 },
    }
  },
  response: {
    200: {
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

export async function updateSpecimen(
  request: FastifyRequest<{ Params: { specimen_id: number }; Body: UpdateSpecimenRequest }>,
  reply: FastifyReply
): Promise<void> {
  try {
    const { specimen_id } = request.params;
    const {
      specimenId,
      sessionUnitId,
      thumbnailImageId,
      shouldProcessFurther,
      expectedImages,
      molecularSpecies,
      morphSpecies,
      morphSex,
      morphAbdomenStatus,
    } = request.body;
    
    const specimen = await Specimen.findByPk(specimen_id);
    if (!specimen) {
      return reply.code(404).send({ error: 'Specimen not found' });
    }

    // If changing specimenId, check if new id already exists
    if (specimenId && specimenId !== specimen.specimenId) {
      const idExists = await Specimen.findOne({
        where: { 
          specimenId,
          id: { [Op.ne]: specimen.id }
        }
      });
      if (idExists) {
        return reply.code(409).send({ error: 'A specimen with this id already exists' });
      }
    }

    // Check if thumbnailImageId is valid
    if (thumbnailImageId !== undefined) {
      const imageExists = await SpecimenImage.findOne({
        where: {
          id: thumbnailImageId,
          specimenId: specimen.id
        }
      });
      if (!imageExists) {
        return reply.code(400).send({ error: 'The specified image does not exist or does not belong to this specimen' });
      }
    }

    const session = await Session.findByPk(specimen.sessionId);
    if (!session) {
      return reply.code(400).send({ error: 'Specimen session not found' });
    }
    const nextSessionUnitId = sessionUnitId !== undefined ? sessionUnitId : specimen.sessionUnitId;
    const unitError = await validateSpecimenSessionUnit(session, nextSessionUnitId);
    if (unitError) {
      return reply.code(400).send({ error: unitError });
    }

    const trackedFields = [
      'specimenId',
      'sessionUnitId',
      'thumbnailImageId',
      'shouldProcessFurther',
      'expectedImages',
      'molecularSpecies',
      'morphSpecies',
      'morphSex',
      'morphAbdomenStatus',
    ];
    const beforeState: Record<string, unknown> = {
      specimenId: specimen.specimenId,
      sessionUnitId: specimen.sessionUnitId,
      thumbnailImageId: specimen.thumbnailImageId,
      shouldProcessFurther: specimen.shouldProcessFurther,
      expectedImages: specimen.expectedImages,
      molecularSpecies: specimen.molecularSpecies ?? null,
      morphSpecies: specimen.morphSpecies ?? null,
      morphSex: specimen.morphSex ?? null,
      morphAbdomenStatus: specimen.morphAbdomenStatus ?? null,
    };

    // Update the specimen with the new data
    await specimen.update({
      specimenId: specimenId !== undefined ? specimenId : specimen.specimenId,
      sessionUnitId: nextSessionUnitId ?? null,
      thumbnailImageId: thumbnailImageId !== undefined ? thumbnailImageId : specimen.thumbnailImageId,
      shouldProcessFurther: shouldProcessFurther !== undefined ? shouldProcessFurther : specimen.shouldProcessFurther,
      expectedImages: expectedImages !== undefined ? expectedImages : specimen.expectedImages,
      molecularSpecies: molecularSpecies !== undefined ? molecularSpecies : specimen.molecularSpecies,
      morphSpecies: morphSpecies !== undefined ? morphSpecies : specimen.morphSpecies,
      morphSex: morphSex !== undefined ? morphSex : specimen.morphSex,
      morphAbdomenStatus: morphAbdomenStatus !== undefined ? morphAbdomenStatus : specimen.morphAbdomenStatus,
    });

    const afterState: Record<string, unknown> = {
      specimenId: specimen.specimenId,
      sessionUnitId: specimen.sessionUnitId,
      thumbnailImageId: specimen.thumbnailImageId,
      shouldProcessFurther: specimen.shouldProcessFurther,
      expectedImages: specimen.expectedImages,
      molecularSpecies: specimen.molecularSpecies ?? null,
      morphSpecies: specimen.morphSpecies ?? null,
      morphSex: specimen.morphSex ?? null,
      morphAbdomenStatus: specimen.morphAbdomenStatus ?? null,
    };
    const changedFields = getChangedFields(beforeState, afterState, trackedFields);
    if (session) {
      const reviewDate = session.collectionDate || session.createdAt || new Date();
      const userId = (request as any).user?.id || null;

      try {
        await logReviewAction({
          siteId: session.siteId,
          year: reviewDate.getFullYear(),
          month: reviewDate.getMonth() + 1,
          action: 'update_specimen_thumbnail_prediction',
          userId,
          collectionCycleId: session.collectionCycleId,
          specimenId: specimen.id,
          changes: changedFields,
          fields: {
            endpoint: '/specimens/:specimen_id',
            httpMethod: 'PUT',
            entityType: 'specimen',
            entityId: specimen.id,
            sessionId: session.id,
            specimenId: specimen.id,
          },
          metadata: {
            bodyKeys: Object.keys(request.body || {}),
          },
        });
      } catch (logError) {
        request.log.error({ err: logError, specimenId: specimen.id }, 'Failed to write review action log');
      }
    }

    // Get the updated specimen
    const updatedSpecimen = await specimen.reload();
    if (!updatedSpecimen) {
      return reply.code(500).send({ error: 'Failed to update specimen' });
    }

    const response = await formatSpecimenResponse(updatedSpecimen, false);
    return reply.send({
      message: 'Specimen updated successfully',
      specimen: response
    });
  } catch (error) {
    return handleError(error, request, reply, 'Failed to update specimen');
  }
} 