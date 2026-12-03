import { FastifyRequest, FastifyReply } from 'fastify';
import { Op } from 'sequelize';
import {
  handleError,
  buildVectorAiPredictionsFromRows,
  getVectorAiPredictionCsvValues,
  vectorAiPredictionCsvHeaderSuffix,
} from './common';
import {
  Specimen,
  Session,
  Site,
  Device,
  Program,
  InferenceResult,
  SpecimenImage,
  VectorAiInferenceResult,
  VectorAiModel,
} from '../../db/models';
import { config } from '../../config/environment';
import { formatSiteResponse, buildSiteSubtreeWhere } from '../site/common';

// Function to properly escape CSV fields
function escapeCSVField(field: any): string {
  if (field === null || field === undefined) {
    return 'N/A';
  }
  
  const stringField = String(field);
  
  // If the field contains comma, newline, or quote, wrap it in quotes and escape internal quotes
  if (stringField.includes(',') || stringField.includes('\n') || stringField.includes('\r') || stringField.includes('"')) {
    return '"' + stringField.replace(/"/g, '""') + '"';
  }
  
  return stringField;
}

export const schema = {
  tags: ['Specimens'],
  description: 'Export specimens data',
  querystring: {
    type: 'object',
    properties: {
      startDate: { type: 'string' },
      endDate: { type: 'string' },
      sessionId: { type: 'number' },
      sessionFrontendId: { type: 'string' },
      sessionType: { type: 'string', enum: ['SURVEILLANCE', 'DATA_COLLECTION', 'CALIBRATION', 'PRACTICE'], description: 'Filter by session type' },
      programId: { type: 'number' },
      siteId: { type: 'number' },
      district: { type: 'string' },
      includeInferenceResult: { type: 'boolean' }
    }
  },
  response: {
    200: {
      type: 'string'
    },
    400: {
      type: 'object',
      properties: {
        error: { type: 'string' }
      }
    },
    500: {
      type: 'object',
      properties: {
        error: { type: 'string' }
      }
    }
  }
};

export interface ExportSpecimensCSVRequest {
  Querystring: { 
    startDate?: string; 
    endDate?: string;
    sessionId?: string;
    sessionFrontendId?: string;
    sessionType?: string;
    programId?: string;
    siteId?: string;
    district?: string;
    includeInferenceResult?: boolean;
  }
}

export async function exportSpecimensCSV(
  request: FastifyRequest<ExportSpecimensCSVRequest>,
  reply: FastifyReply
): Promise<void> {
  try {
    const { 
      startDate, 
      endDate, 
      sessionId, 
      sessionFrontendId,
      sessionType,
      programId,
      siteId,
      district,
      includeInferenceResult 
    } = request.query;
    
    // Validate date range
    if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
      return reply.code(400).send({ error: 'Start date must be before end date' });
    }
    
    // Build query conditions for specimens
    const where: any = {};
    
    // Date filtering
    if (startDate && endDate) {
      where.createdAt = {
        [Op.between]: [new Date(startDate), new Date(endDate)]
      };
    } else if (startDate) {
      where.createdAt = {
        [Op.gte]: new Date(startDate)
      };
    } else if (endDate) {
      where.createdAt = {
        [Op.lte]: new Date(endDate)
      };
    }

    const siteSubtreeWhere = siteId ? buildSiteSubtreeWhere([parseInt(siteId, 10)]) : null;
    const siteWhere: any = {
      ...(district && { district }),
      hasData: true,
    };
    if (programId) {
      siteWhere.programId = parseInt(programId, 10);
    }
    if (siteSubtreeWhere) {
      siteWhere[Op.and] = [...((siteWhere[Op.and] as any[]) ?? []), siteSubtreeWhere];
    }

    const sessionWhere = sessionId || sessionFrontendId || sessionType ? {
      ...(sessionId && { id: parseInt(sessionId) }),
      ...(sessionFrontendId && { frontendId: sessionFrontendId }),
      ...(sessionType && { type: sessionType })
    } : undefined;

    // Build include conditions with nested filtering
    const includeConditions = [
      {
        model: Session,
        as: 'session',
        required: true,
        where: sessionWhere,
        include: [
          {
            model: Site,
            as: 'site',
            required: true,
            where: siteWhere,
            include: [
              {
                model: Program,
                as: 'program',
              }
            ]
          },
          { model: Device, as: 'device' }
        ]
      },
      {
        model: SpecimenImage,
        as: 'thumbnailImage'
      }
    ];

    // Fetch specimens based on filters
    const specimens = await Specimen.findAll({
      where,
      order: [['createdAt', 'DESC']],
      include: includeConditions
    });

    const specimenIds = specimens.map(s => s.id);
    const allImages = specimenIds.length > 0
      ? await SpecimenImage.findAll({ where: { specimenId: { [Op.in]: specimenIds } } })
      : [];

    const imagesBySpecimenId = new Map<number, typeof allImages>();
    for (const img of allImages) {
      const existing = imagesBySpecimenId.get(img.specimenId) ?? [];
      existing.push(img);
      imagesBySpecimenId.set(img.specimenId, existing);
    }

    const inferenceResults = new Map<number, InstanceType<typeof InferenceResult>>();
    const vectorAiPredictionsByImageId = new Map<number, ReturnType<typeof buildVectorAiPredictionsFromRows>>();
    if (includeInferenceResult && allImages.length > 0) {
      const imageIds = allImages.map(img => img.id);
      const [results, vectorAiResults] = await Promise.all([
        InferenceResult.findAll({
          where: { specimenImageId: { [Op.in]: imageIds } },
        }),
        VectorAiInferenceResult.findAll({
          where: { specimenImageId: { [Op.in]: imageIds } },
          include: [{ model: VectorAiModel, as: 'vectorAiModel', required: false }],
        }),
      ]);
      for (const result of results) {
        inferenceResults.set(result.specimenImageId, result);
      }

      const vectorAiResultsByImageId = new Map<number, InstanceType<typeof VectorAiInferenceResult>[]>();
      for (const result of vectorAiResults) {
        const existing = vectorAiResultsByImageId.get(result.specimenImageId) ?? [];
        existing.push(result);
        vectorAiResultsByImageId.set(result.specimenImageId, existing);
      }
      for (const [imageId, rows] of vectorAiResultsByImageId) {
        vectorAiPredictionsByImageId.set(imageId, buildVectorAiPredictionsFromRows(rows));
      }
    }

    // Generate CSV header
    let csvHeader = 'SpecimenID,ShouldProcessFurther,ExpectedImages,MolecularSpecies,MorphSpecies,MorphSex,MorphAbdomenStatus,ImageID,ImageUrl,ImageS3Key,FileMD5,ImageMetadata,Species,Sex,AbdomenStatus,AppSpecies,AppSex,AppAbdomenStatus,CapturedAt,ImageSubmittedAt,ImageUpdatedAt,SessionID,SessionUnitID,SessionFrontendID,SessionCollectorTitle,SessionCollectorName,SessionCollectionDate,SessionCollectionMethod,SessionSpecimenCondition,SessionNotes,SessionCreatedAt,SessionCompletedAt,SessionSubmittedAt,SessionUpdatedAt,SessionLatitude,SessionLongitude,SessionGpsAccuracy,SessionType,SessionCollectorLastTrainedOn,SessionHardwareID,SessionExpectedSpecimens,SessionState,SiteID,SiteDistrict,SiteSubCounty,SiteParish,SiteVillageName,SiteHouseNumber,SiteIsActive,SiteHealthCenter,SiteLatitude,SiteLongitude,SiteLocationHierarchy,ProgramID,ProgramName,ProgramCountry,DeviceID,DeviceModel,DeviceSSAID,DeviceRegisteredAt';
    
    // Add inference result columns if requested
    if (includeInferenceResult) {
        csvHeader += ',InferenceResultID,BboxTopLeftX,BboxTopLeftY,BboxWidth,BboxHeight,SpeciesLogits,SexLogits,AbdomenStatusLogits,BboxConfidence,BboxClassId,SpeciesInferenceDuration,SexInferenceDuration,AbdomenStatusInferenceDuration,BboxDetectionDuration,InferenceResultCreatedAt,InferenceResultUpdatedAt';
        csvHeader += `,${vectorAiPredictionCsvHeaderSuffix}`;
    }
    
    csvHeader += '\n';

    // Generate CSV rows (one per image)
    let csv = csvHeader;
    for (const specimen of specimens) {
      const session = specimen.get('session') as any;
      const site = session?.site as any;
      const device = session?.device as any;
      const program = site?.program as any;
      const formattedSite = site ? await formatSiteResponse(site) : undefined;
      const siteLocationHierarchy = formattedSite ? JSON.stringify(formattedSite) : '';
      const images = imagesBySpecimenId.get(specimen.id) ?? [];
      for (const img of images) {
        const inferenceResult = includeInferenceResult
          ? inferenceResults.get(img.id) ?? null
          : null;
        // Check if image file is uploaded by checking if imageKey exists and is not empty
        const imageUrl = img.imageKey && img.imageKey.trim() !== '' 
          ? `${config.server.domain}/specimens/${specimen.id}/images/${img.id}`
          : '';
        const row = [
          escapeCSVField(specimen.specimenId),
          escapeCSVField(specimen.shouldProcessFurther),
          escapeCSVField(specimen.expectedImages),
          escapeCSVField(specimen.molecularSpecies),
          escapeCSVField(specimen.morphSpecies),
          escapeCSVField(specimen.morphSex),
          escapeCSVField(specimen.morphAbdomenStatus),
          escapeCSVField(img.id),
          escapeCSVField(imageUrl),
          escapeCSVField(img.imageKey),
          escapeCSVField(img.filemd5),
          escapeCSVField(img.metadata ? JSON.stringify(img.metadata) : null),
          escapeCSVField(img.species),
          escapeCSVField(img.sex),
          escapeCSVField(img.abdomenStatus),
          escapeCSVField(img.appSpecies),
          escapeCSVField(img.appSex),
          escapeCSVField(img.appAbdomenStatus),
          escapeCSVField(img.capturedAt ? img.capturedAt.toISOString() : null),
          escapeCSVField(img.createdAt.toISOString()),
          escapeCSVField(img.updatedAt.toISOString()),
          escapeCSVField(specimen.sessionId),
          escapeCSVField(specimen.sessionUnitId),
          escapeCSVField(session?.frontendId),
          escapeCSVField(session?.collectorTitle),
          escapeCSVField(session?.collectorName),
          escapeCSVField(session?.collectionDate?.toISOString()),
          escapeCSVField(session?.collectionMethod),
          escapeCSVField(session?.specimenCondition),
          escapeCSVField(session?.notes),
          escapeCSVField(session?.createdAt?.toISOString()),
          escapeCSVField(session?.completedAt?.toISOString()),
          escapeCSVField(session?.submittedAt?.toISOString()),
          escapeCSVField(session?.updatedAt?.toISOString()),
          escapeCSVField(session?.latitude),
          escapeCSVField(session?.longitude),
          escapeCSVField(session?.gpsAccuracy),
          escapeCSVField(session?.type),
          escapeCSVField(session?.collectorLastTrainedOn?.toISOString()),
          escapeCSVField(session?.hardwareId),
          escapeCSVField(session?.expectedSpecimens),
          escapeCSVField(session?.state),
          escapeCSVField(session?.siteId),
          escapeCSVField(formattedSite?.district ?? ''),
          escapeCSVField(formattedSite?.subCounty ?? ''),
          escapeCSVField(formattedSite?.parish ?? ''),
          escapeCSVField(formattedSite?.villageName ?? ''),
          escapeCSVField(formattedSite?.houseNumber ?? ''),
          escapeCSVField(site?.isActive),
          escapeCSVField(formattedSite?.healthCenter ?? ''),
          escapeCSVField(formattedSite?.latitude ?? null),
          escapeCSVField(formattedSite?.longitude ?? null),
          escapeCSVField(siteLocationHierarchy || ''),
          escapeCSVField(program?.id),
          escapeCSVField(program?.name),
          escapeCSVField(program?.country),
          escapeCSVField(session?.deviceId),
          escapeCSVField(device?.model),
          escapeCSVField(device?.ssaid),
          escapeCSVField(device?.registeredAt?.toISOString())
        ];
        if (includeInferenceResult) {
          const vectorAiCsv = getVectorAiPredictionCsvValues(
            vectorAiPredictionsByImageId.get(img.id) ?? {}
          );
          if (inferenceResult) {
            row.push(
              escapeCSVField(inferenceResult.id),
              escapeCSVField(inferenceResult.bboxTopLeftX),
              escapeCSVField(inferenceResult.bboxTopLeftY),
              escapeCSVField(inferenceResult.bboxWidth),
              escapeCSVField(inferenceResult.bboxHeight),
              escapeCSVField(inferenceResult.speciesLogits),
              escapeCSVField(inferenceResult.sexLogits),
              escapeCSVField(inferenceResult.abdomenStatusLogits),
              escapeCSVField(inferenceResult.bboxConfidence),
              escapeCSVField(inferenceResult.bboxClassId),
              escapeCSVField(inferenceResult.speciesInferenceDuration),
              escapeCSVField(inferenceResult.sexInferenceDuration),
              escapeCSVField(inferenceResult.abdomenStatusInferenceDuration),
              escapeCSVField(inferenceResult.bboxDetectionDuration),
              escapeCSVField(inferenceResult.createdAt.toISOString()),
              escapeCSVField(inferenceResult.updatedAt.toISOString())
            );
          } else {
            row.push(
              escapeCSVField(null), escapeCSVField(null), escapeCSVField(null), escapeCSVField(null),
              escapeCSVField(null), escapeCSVField(null), escapeCSVField(null), escapeCSVField(null),
              escapeCSVField(null), escapeCSVField(null), escapeCSVField(null), escapeCSVField(null),
              escapeCSVField(null), escapeCSVField(null), escapeCSVField(null), escapeCSVField(null),
            );
          }
          row.push(
            escapeCSVField(vectorAiCsv.species),
            escapeCSVField(vectorAiCsv.sex),
            escapeCSVField(vectorAiCsv.abdomenStatus)
          );
        }
        csv += row.join(',') + '\n';
      }
    }

    // Set response headers for file download
    reply.header('Content-Type', 'text/csv');
    reply.header('Content-Disposition', 'attachment; filename=specimens-export.csv');
    
    return reply.send(csv);
  } catch (error) {
    return handleError(error, request, reply, 'Failed to export specimens as CSV');
  }
} 