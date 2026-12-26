const { DataTypes } = require('sequelize');
const { sequelize } = require('../db');

const App = sequelize.define(
  'App',
  {
    name: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    url: {
      type: DataTypes.STRING,
      allowNull: false,
    },
    icon: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: 'cancel',
    },
    isPinned: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    orderId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
    },
    isPublic: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: 1,
    },
    description: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: '',
    },
    statusCheckEnabled: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: 0,
    },
    statusCheckUrl: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    status: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    statusCheckedAt: {
      type: DataTypes.DATE,
      allowNull: true,
      defaultValue: null,
    },
    // Optional Home Assistant entity assignment; null means the app has no HA control.
    homeAssistantEntity: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
    homeAssistantStartOnOpen: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    homeAssistantStartupDelay: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
    },
    // null = created by hand; 'docker' / 'kubernetes' = owned by that sync.
    source: {
      type: DataTypes.STRING,
      allowNull: true,
      defaultValue: null,
    },
  },
  {
    tableName: 'apps',
  }
);

module.exports = App;
