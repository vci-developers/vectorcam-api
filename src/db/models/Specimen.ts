import { Model, DataTypes } from 'sequelize';
import sequelize from '../index';

// Import models needed for associations
import SpecimenImage from './SpecimenImage';

class Specimen extends Model {
  declare id: number;
  declare specimenId: string;
  declare sessionId: number;
  declare sessionUnitId: number | null;
  declare thumbnailImageId: number | null;
  declare shouldProcessFurther: boolean;
  declare expectedImages: number;
  declare molecularSpecies: string | null;
  declare morphSpecies: string | null;
  declare morphSex: string | null;
  declare morphAbdomenStatus: string | null;
  declare createdAt: Date;
  declare updatedAt: Date;
}

Specimen.init(
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    specimenId: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    sessionId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: 'sessions',
        key: 'id',
      },
      field: 'session_id',
    },
    sessionUnitId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: {
        model: 'session_units',
        key: 'id',
      },
      field: 'session_unit_id',
      onDelete: 'SET NULL',
    },
    thumbnailImageId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
      field: 'thumbnail_image_id',
      references: {
        model: 'specimen_images',
        key: 'id',
      },
    },
    shouldProcessFurther: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
      field: 'should_process_further',
    },
    expectedImages: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      field: 'expected_images',
    },
    molecularSpecies: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'molecular_species',
    },
    morphSpecies: {
      type: DataTypes.STRING(255),
      allowNull: true,
      field: 'morph_species',
    },
    morphSex: {
      type: DataTypes.STRING(50),
      allowNull: true,
      field: 'morph_sex',
    },
    morphAbdomenStatus: {
      type: DataTypes.STRING(100),
      allowNull: true,
      field: 'morph_abdomen_status',
    },
  },
  {
    sequelize,
    tableName: 'specimens',
    underscored: true,
    timestamps: true,
    indexes: [
      {
        unique: true,
        fields: ['session_id', 'specimen_id']
      }
    ]
  }
);

// Setup associations with SpecimenImage
Specimen.belongsTo(SpecimenImage, { foreignKey: 'thumbnail_image_id', as: 'thumbnailImage' });
Specimen.hasMany(SpecimenImage, { foreignKey: 'specimen_id', as: 'images' });
SpecimenImage.belongsTo(Specimen, { foreignKey: 'specimen_id', as: 'specimen' });

export default Specimen; 