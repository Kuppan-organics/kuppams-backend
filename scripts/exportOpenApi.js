require("dotenv").config();
const fs = require("fs");
const path = require("path");
const swaggerJsdoc = require("swagger-jsdoc");

const swaggerOptions = {
  definition: {
    openapi: "3.0.0",
    info: {
      title: "Kuppam Organics E-commerce API",
      version: "1.0.0",
      description:
        "A comprehensive REST API for an organic products e-commerce platform",
      contact: {
        name: "API Support",
      },
    },
    servers: [
      {
        url: `http://localhost:${process.env.PORT || 3000}`,
        description: "Development server",
      },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
        },
      },
    },
    security: [
      {
        bearerAuth: [],
      },
    ],
  },
  apis: ["./routes/*.js"],
};

const spec = swaggerJsdoc(swaggerOptions);
const outPath = path.join(
  __dirname,
  "../../kuppam-organics-ui/openapi-fixed.json"
);

function fixArraySchemas(obj) {
  if (Array.isArray(obj)) {
    return obj.map(fixArraySchemas);
  }
  if (obj && typeof obj === "object") {
    if (obj.type === "array" && !obj.items) {
      obj.items = { type: "string" };
    }
    const fixed = {};
    for (const [key, value] of Object.entries(obj)) {
      fixed[key] = fixArraySchemas(value);
    }
    return fixed;
  }
  return obj;
}

fs.writeFileSync(outPath, JSON.stringify(fixArraySchemas(spec), null, 2));
console.log(`OpenAPI spec written to ${outPath}`);
