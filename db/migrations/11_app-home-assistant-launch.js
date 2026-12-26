const { DataTypes } = require('sequelize');

const fields = {
  homeAssistantStartOnOpen: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  homeAssistantStartupDelay: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
};

const up = async (query) => {
  for (const [name, definition] of Object.entries(fields)) {
    if (!(await query.describeTable('apps'))[name]) await query.addColumn('apps', name, definition);
  }
};
const down = async (query) => {
  for (const name of Object.keys(fields)) {
    if ((await query.describeTable('apps'))[name]) await query.removeColumn('apps', name);
  }
};
module.exports = { up, down };
