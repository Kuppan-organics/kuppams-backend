const express = require("express");
const cors = require("cors");
const compression = require("compression");
const swaggerJsdoc = require("swagger-jsdoc");
const swaggerUi = require("swagger-ui-express");
require("dotenv").config();

const errorHandler = require("./middleware/errorHandler");
const { checkDBConnection } = require("./config/db");
const { corsOptions } = require("./config/cors");
const { razorpayWebhook } = require("./controllers/paymentController");

// Import routes
const authRoutes = require("./routes/authRoutes");
const productRoutes = require("./routes/productRoutes");
const cartRoutes = require("./routes/cartRoutes");
const orderRoutes = require("./routes/orderRoutes");
const paymentRoutes = require("./routes/paymentRoutes");
const adminRoutes = require("./routes/adminRoutes");
const couponRoutes = require("./routes/couponRoutes");
const reviewRoutes = require("./routes/reviewRoutes");
const contactRoutes = require("./routes/contactRoutes");
const franchiseRoutes = require("./routes/franchiseRoutes");

const app = express();

// Swagger configuration
const swaggerServers = [
  {
    url: `http://localhost:${process.env.PORT || 3000}`,
    description: "Development server",
  },
];

if (process.env.API_URL) {
  swaggerServers.unshift({
    url: process.env.API_URL,
    description: "Production server",
  });
}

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
    servers: swaggerServers,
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
  apis: ["./routes/*.js"], // Path to the API routes
};

const swaggerSpec = swaggerJsdoc(swaggerOptions);

// Middleware
app.use(cors(corsOptions));
app.use(compression());

// Razorpay webhook must use raw body for signature verification
app.post(
  "/api/payments/razorpay/webhook",
  express.raw({ type: "application/json" }),
  razorpayWebhook
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Database connection check middleware (applies to all API routes)
app.use("/api", checkDBConnection);

// Swagger JSON endpoint (for Orval)
app.get("/api-docs.json", (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.send(swaggerSpec);
});

// Swagger documentation
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Health check route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Kuppam Organics E-commerce API is running",
    documentation: "/api-docs",
  });
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/products", productRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/coupons", couponRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/contact", contactRoutes);
app.use("/api/franchises", franchiseRoutes);
app.use("/api/admin", adminRoutes);

// Error handler middleware (must be last)
app.use(errorHandler);

module.exports = app;
