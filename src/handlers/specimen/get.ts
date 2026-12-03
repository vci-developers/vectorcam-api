import { certifiedByResponseSchema, formatCertifiedBy } from '../session/common';
import { FastifyRequest, FastifyReply } from 'fastify';
import { formatSpecimenResponse, handleError, specimenImageInferenceResponseSchemaProperties } from './common';
import { Session, Site, Device, Specimen } from '../../db/models';
import { formatSiteResponse, siteCoordinatesResponseSchema } from '../site/common';

export const schema = {
  tags: ['Specimens'],
  description: 'Get specimen details',
  params: {
    type: 'object',
    properties: {
      specimen_id: { type: 'number' }
    }
  },
  response: {
    200: {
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
        images: {
          type: 'array',
          items: {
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
        },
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
        },
        session: {
          type: 'object',
          properties: {
            id: { type: 'number' },
            frontendId: { type: 'string' },
            collectorTitle: { type: ['string', 'null'] },
            collectorName: { type: ['string', 'null'] },
            collectionDate: { type: ['number', 'null'] },
            collectionMethod: { type: ['string', 'null'] },
            specimenCondition: { type: ['string', 'null'] },
            createdAt: { type: 'number' },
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
            collectorLastTrainedOn: { type: ['number', 'null'] },
            hardwareId: { type: ['string', 'null'] },
            expectedSpecimens: { type: 'number' },
            expectedImages: { type: 'number' },
            certifiedBy: certifiedByResponseSchema,
            site: {
              type: 'object',
              properties: {
                id: { type: 'number' },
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
            },
            device: {
              type: 'object',
              properties: {
                id: { type: 'number' },
                model: { type: 'string' },
                ssaid: { type: ['string', 'null'] },
                registeredAt: { type: 'number' }
              }
            }
          }
        }
      }
    }
  }
};

export async function getSpecimenDetails(
  request: FastifyRequest<{ Params: { specimen_id: number } }>,
  reply: FastifyReply
): Promise<void> {
  try {
    const { specimen_id } = request.params;
    
    const include = [
      {
        model: Session,
        as: 'session',
        include: [
          {
            model: Site,
            as: 'site',
            attributes: [
              'id',
              'programId',
              'locationTypeId',
              'parentId',
              'name',
              'district',
              'subCounty',
              'parish',
              'villageName',
              'houseNumber',
              'isActive',
              'healthCenter',
              'hasData',
              'locationHierarchy',
            ]
          },
          {
            model: Device,
            as: 'device',
            attributes: ['id', 'model', 'ssaid', 'registeredAt']
          }
        ]
      }
    ];
    const specimen = await Specimen.findByPk(specimen_id, { include });

    if (!specimen) {
      return reply.code(404).send({ error: 'Specimen not found' });
    }

    // Format response with associations
    const specimenData = specimen.get({ plain: true }) as any;
    const sessionInstance = specimen.get('session') as Session | undefined;
    const siteInstance = sessionInstance?.get('site') as Site | undefined;
    const formattedSite = siteInstance ? await formatSiteResponse(siteInstance) : null;
    const baseResponse = await formatSpecimenResponse(specimen, true);
    
    const response = {
      ...baseResponse,
      session: specimenData.session ? {
        id: specimenData.session.id,
        frontendId: specimenData.session.frontendId,
        collectorTitle: specimenData.session.collectorTitle,
        collectorName: specimenData.session.collectorName,
        collectionDate: specimenData.session.collectionDate ? new Date(specimenData.session.collectionDate).getTime() : null,
        collectionMethod: specimenData.session.collectionMethod,
        specimenCondition: specimenData.session.specimenCondition,
        createdAt: new Date(specimenData.session.createdAt).getTime(),
        completedAt: specimenData.session.completedAt ? new Date(specimenData.session.completedAt).getTime() : null,
        submittedAt: new Date(specimenData.session.submittedAt).getTime(),
        notes: specimenData.session.notes,
        siteId: specimenData.session.siteId,
        deviceId: specimenData.session.deviceId,
        collectionCycleId: specimenData.session.collectionCycleId,
        latitude: specimenData.session.latitude,
        longitude: specimenData.session.longitude,
        gpsAccuracy: specimenData.session.gpsAccuracy,
        type: specimenData.session.type,
        collectorLastTrainedOn: specimenData.session.collectorLastTrainedOn ? new Date(specimenData.session.collectorLastTrainedOn).getTime() : null,
        hardwareId: specimenData.session.hardwareId,
        certifiedBy: formatCertifiedBy(specimenData.session),
        site: formattedSite ? { ...formattedSite, id: formattedSite.siteId } : null,
        device: specimenData.session.device ? {
          id: specimenData.session.device.id,
          model: specimenData.session.device.model,
          ssaid: specimenData.session.device.ssaid,
          registeredAt: new Date(specimenData.session.device.registeredAt).getTime()
        } : null
      } : null
    };

    return reply.send(response);
  } catch (error) {
    return handleError(error, request, reply, 'Failed to get specimen details');
  }
} 