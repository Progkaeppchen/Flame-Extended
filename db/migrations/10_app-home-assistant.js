const { DataTypes } = require('sequelize');

const up = async (query) => {
  // Idempotent if startup was interrupted after ADD COLUMN but before the
  // migrator recorded the migration.
  const columns = await query.describeTable('apps');
  if (!columns.homeAssistantEntity) {
    await query.addColumn('apps', 'homeAssistantEntity', {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    });
  }
};

const down = async (query) => {
  await query.removeColumn('apps', 'homeAssistantEntity');
};

module.exports = { up, down };
