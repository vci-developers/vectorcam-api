import { FastifyRequest, FastifyReply } from 'fastify';
import { Op } from 'sequelize';
import { certifiedByResponseSchema } from '../session/common';
import { viewableTaskOwnerIds } from './access';
import { 
  Annotation, 
  AnnotationTask, 
  User, 
  Specimen, 
  SpecimenImage, 
  Session, 
  Site,
  SessionUnit,
} from '../../db/models';
import { formatAnnotationResponse } from './common';
import { siteCoordinatesResponseSchema } from '../site/common';
import { getSpecimenImageInferenceInclude, specimenImageInferenceResponseSchemaProperties } from '../specimen/common';

interface GetAnnotationParams {
  annotationId: number;
}

interface GetAnnotationRequest extends FastifyRequest {
  params: GetAnnotationParams;
}

export const schema = {
  tags: ['Annotations'],
  summary: 'Get annotation details',
  description: 'Get detailed annotation information with related data (requires annotation:annotate, annotation:read, or annotation:manage; annotators without read or manage only see their own tasks)',
  params: {
    type: 'object',
    required: ['annotationId'],
    properties: {
      annotationId: { type: 'number' }
    }
  },
  response: {
    200: {
      type: 'object',
      properties: {
        id: { type: 'number' },
        annotationTaskId: { type: 'number' },
        annotatorId: { type: 'number' },
        specimenId: { type: 'number' },
        visualSpecies: { type: ['string', 'null'] },
        visualSex: { type: ['string', 'null'] },
        visualAbdomenStatus: { type: ['string', 'null'] },
        notes: { type: ['string', 'null'] },
        artifacts: { type: ['string', 'null'] },
        status: { type: 'string' },
        createdAt: { type: 'number' },
        updatedAt: { type: 'number' },
        annotationTask: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            userId: { type: 'number' },
            title: { type: ['string', 'null'] },
            description: { type: ['string', 'null'] },
            status: { type: 'string' },
            createdAt: { type: 'number' },
            updatedAt: { type: 'number' }
          }
        },
        annotator: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            email: { type: 'string' },
            name: { type: ['string', 'null'] },
            privilege: { type: 'number' },
            programId: { type: ['number', 'null'] },
            isActive: { type: 'boolean' }
          }
        },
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
            morphSpecies: { type: ['string', 'null'] },
            morphSex: { type: ['string', 'null'] },
            morphAbdomenStatus: { type: ['string', 'null'] },
            images: { type: 'array' },
            thumbnailImage: {
              type: ['object', 'null'],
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
            },
            session: {
              type: 'object',
              properties: {
                sessionId: { type: 'number' },
                frontendId: { type: 'string' },
                collectorTitle: { type: ['string', 'null'] },
                collectorName: { type: ['string', 'null'] },
                collectionDate: { type: ['number', 'null'] },
                collectionMethod: { type: ['string', 'null'] },
                specimenCondition: { type: ['string', 'null'] },
                createdAt: { type: ['number', 'null'] },
                completedAt: { type: ['number', 'null'] },
                submittedAt: { type: 'number' },
                notes: { type: ['string', 'null'] },
                siteId: { type: 'number' },
                deviceId: { type: 'number' },
                collectionCycleId: { type: ['number', 'null'] },
                latitude: { type: ['number', 'null'] },
                longitude: { type: ['number', 'null'] },
                gpsAccuracy: { type: ['number', 'null'] },
                type: { type: 'string' },
                certifiedBy: certifiedByResponseSchema,
                site: {
                  type: 'object',
                  properties: {
                    siteId: { type: 'number' },
                    programId: { type: 'number' },
                    name: { type: ['string', 'null'] },
                    district: { type: ['string', 'null'] },
                    subCounty: { type: ['string', 'null'] },
                    parish: { type: ['string', 'null'] },
                    villageName: { type: ['string', 'null'] },
                    houseNumber: { type: 'string' },
                    isActive: { type: 'boolean' },
                    healthCenter: { type: ['string', 'null'] },
                    ...siteCoordinatesResponseSchema,
                    locationHierarchy: {
                      type: 'object',
                      additionalProperties: { type: 'string' }
                    }
                  }
                }
              }
            }
          }
        }
      }
    },
    404: {
      type: 'object',
      properties: {
        error: { type: 'string' }
      }
    }
  }
};

export default async function getAnnotation(
  request: GetAnnotationRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    const { annotationId } = request.params;

    const ownerIds = await viewableTaskOwnerIds(request);
    if (ownerIds !== null) {
      const annotation = await Annotation.findByPk(annotationId, {
        include: [{
          model: AnnotationTask,
          as: 'annotationTask',
          where: { userId: { [Op.in]: ownerIds } },
          attributes: ['id']
        }]
      });
      
      if (!annotation) {
        return reply.code(404).send({ error: 'Annotation not found or access denied' });
      }
    }

    // Fetch annotation with all related data
    const annotation = await Annotation.findByPk(annotationId, {
      include: [
        {
          model: AnnotationTask,
          as: 'annotationTask'
        },
        {
          model: User,
          as: 'annotator'
        },
        {
          model: Specimen,
          as: 'specimen',
          include: [
            {
              model: SpecimenImage,
              as: 'thumbnailImage',
              include: getSpecimenImageInferenceInclude(),
            },
            {
              model: SessionUnit,
              as: 'sessionUnit',
              required: false,
            },
            {
              model: Session,
              as: 'session',
              include: [
                {
                  model: Site,
                  as: 'site'
                }
              ]
            }
          ]
        }
      ]
    });

    if (!annotation) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    return reply.send(await formatAnnotationResponse(annotation, true));

  } catch (error: any) {
    request.log.error(error);
    return reply.code(500).send({ error: 'Internal Server Error' });
  }
}
