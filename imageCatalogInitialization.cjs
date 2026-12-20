const INITIALIZATION_TABLE = 'image_catalog_initialization';

const ensureCatalogInitializationSchema = async (pool) => {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS ${INITIALIZATION_TABLE} (
      catalog_name VARCHAR(64) PRIMARY KEY,
      initialized_at DATETIME(3) NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
};

const finishInitialization = async (
  connection,
  { catalogName, countSql, seed, seedAlways = false },
) => {
  if (seedAlways) {
    await seed();
  } else {
    const [countRows] = await connection.execute(countSql);
    if (Number(countRows?.[0]?.total || 0) === 0) await seed();
  }

  await connection.execute(
    `UPDATE ${INITIALIZATION_TABLE} SET initialized_at = UTC_TIMESTAMP(3) WHERE catalog_name = ?`,
    [catalogName],
  );
  return true;
};

const initializeCatalogOnce = async (connection, options) => {
  const [claim] = await connection.execute(
    `INSERT IGNORE INTO ${INITIALIZATION_TABLE} (catalog_name) VALUES (?)`,
    [options.catalogName],
  );
  if (Number(claim?.affectedRows || 0) !== 1) return false;
  return finishInitialization(connection, options);
};

const registerRouteCatalog = async (pool, { catalogName, tableName }) => {
  await ensureCatalogInitializationSchema(pool);

  // Record whether the route table already exists before creating it. An older
  // installation may legitimately have an empty table and no initialization marker.
  await pool.execute(
    `INSERT IGNORE INTO ${INITIALIZATION_TABLE} (catalog_name, initialized_at)
     VALUES (?, IF(EXISTS(
       SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?
     ), UTC_TIMESTAMP(3), NULL))`,
    [catalogName, tableName],
  );
};

const initializeRouteCatalogOnce = async (connection, options) => {
  const [rows] = await connection.execute(
    `SELECT initialized_at FROM ${INITIALIZATION_TABLE} WHERE catalog_name = ? FOR UPDATE`,
    [options.catalogName],
  );
  if (rows[0]?.initialized_at !== null) return false;
  return finishInitialization(connection, options);
};

module.exports = {
  ensureCatalogInitializationSchema,
  initializeCatalogOnce,
  initializeRouteCatalogOnce,
  registerRouteCatalog,
};
