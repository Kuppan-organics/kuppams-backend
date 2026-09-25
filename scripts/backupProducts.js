require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { connectDB } = require("../config/db");
const Product = require("../models/Product");

const BACKUPS_DIR = path.join(__dirname, "..", "backups");

async function backupProducts() {
  try {
    await connectDB();

    const products = await Product.find({}).lean();
    const exportedAt = new Date().toISOString();

    const payload = {
      meta: {
        collection: "products",
        exportedAt,
        count: products.length,
        schemaVersion: 1,
      },
      products,
    };

    if (!fs.existsSync(BACKUPS_DIR)) {
      fs.mkdirSync(BACKUPS_DIR, { recursive: true });
    }

    const datedName = `products-${exportedAt.slice(0, 10)}.json`;
    const latestPath = path.join(BACKUPS_DIR, "products-latest.json");
    const datedPath = path.join(BACKUPS_DIR, datedName);

    const json = JSON.stringify(payload, null, 2);
    fs.writeFileSync(latestPath, json, "utf8");
    fs.writeFileSync(datedPath, json, "utf8");

    console.log(`Backed up ${products.length} product(s).`);
    console.log(`  ${latestPath}`);
    console.log(`  ${datedPath}`);
  } catch (error) {
    console.error("Product backup failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
    process.exit(process.exitCode ?? 0);
  }
}

backupProducts();
