export default (sequelize, DataTypes) => {
  const SearchCache = sequelize.define('SearchCache', {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    cacheKey: {
      type: DataTypes.STRING(255),
      allowNull: false,
      unique: true,
      field: 'cache_key',
    },
    data: {
      type: DataTypes.JSON,
      allowNull: false,
    },
  }, {
    tableName: 'search_caches',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  });

  return SearchCache;
};
