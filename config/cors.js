const parseOrigins = (value) =>
  (value || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

const DEFAULT_PRODUCTION_ORIGINS = [
  "https://kuppamorganics.com",
  "https://www.kuppamorganics.com",
  "https://admin.kuppamorganics.com",
];

const getAllowedOrigins = () => {
  const origins = [
    ...parseOrigins(process.env.CLIENT_URL),
    ...parseOrigins(process.env.ADMIN_URL),
    ...parseOrigins(process.env.CORS_ORIGINS),
    ...DEFAULT_PRODUCTION_ORIGINS,
  ];

  return [...new Set(origins)];
};

const corsOptions = {
  origin(origin, callback) {
    // Allow non-browser clients (curl, server-to-server) with no Origin
    if (!origin) {
      return callback(null, true);
    }

    const allowedOrigins = getAllowedOrigins();
    if (
      allowedOrigins.includes(origin) ||
      process.env.NODE_ENV !== "production"
    ) {
      return callback(null, true);
    }

    return callback(new Error(`Not allowed by CORS: ${origin}`));
  },
  credentials: true,
};

module.exports = {
  getAllowedOrigins,
  corsOptions,
};
