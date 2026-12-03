import sequelize from '../src/db/index';

async function moveMorphFieldsToSpecimens() {
  try {
    const queryInterface = sequelize.getQueryInterface();
    const specimenColumns = await queryInterface.describeTable('specimens');
    const annotationColumns = await queryInterface.describeTable('annotations');

    if (!('morph_species' in specimenColumns)) {
      console.log('Adding morph columns to specimens table...');
      await queryInterface.addColumn('specimens', 'morph_species', {
        type: 'VARCHAR(255)',
        allowNull: true,
      });
      await queryInterface.addColumn('specimens', 'morph_sex', {
        type: 'VARCHAR(50)',
        allowNull: true,
      });
      await queryInterface.addColumn('specimens', 'morph_abdomen_status', {
        type: 'VARCHAR(100)',
        allowNull: true,
      });
      console.log('Successfully added morph columns to specimens table');
    } else {
      console.log('specimens morph columns already exist, skipping add');
    }

    if ('morph_species' in annotationColumns) {
      console.log('Dropping morph columns from annotations table...');
      await queryInterface.removeColumn('annotations', 'morph_species');
      await queryInterface.removeColumn('annotations', 'morph_sex');
      await queryInterface.removeColumn('annotations', 'morph_abdomen_status');
      console.log('Successfully dropped morph columns from annotations table');
    } else {
      console.log('annotations morph columns already removed, skipping drop');
    }
  } catch (error) {
    console.error('Error moving morph fields:', error);
    throw error;
  } finally {
    await sequelize.close();
  }
}

moveMorphFieldsToSpecimens()
  .then(() => {
    console.log('Script completed successfully');
    process.exit(0);
  })
  .catch((error) => {
    console.error('Script failed:', error);
    process.exit(1);
  });