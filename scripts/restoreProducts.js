require("dotenv").config();
const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const { connectDB } = require("../config/db");
const Product = require("../models/Product");

const DEFAULT_FILE = path.join(__dirname, "..", "backups", "products-latest.json");

/**
 * Restore products from a backup JSON file.
 *
 * Usage:
 *   node scripts/restoreProducts.js
 *   node scripts/restoreProducts.js path/to/backup.json
 *   node scripts/restoreProducts.js --replace   # delete all products first, then insert
 */
async function restoreProducts() {
  const args = process.argv.slice(2);
  const replaceAll = args.includes("--replace");
  const fileArg = args.find((a) => !a.startsWith("--"));
  const filePath = path.resolve(fileArg || DEFAULT_FILE);

  if (!fs.existsSync(filePath)) {
    console.error(`Backup file not found: ${filePath}`);
    process.exit(1);
  }

  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    console.error("Invalid backup JSON:", error.message);
    process.exit(1);
  }

  const products = Array.isArray(payload) ? payload : payload.products;
  if (!Array.isArray(products) || products.length === 0) {
    console.error("No products found in backup file.");
    process.exit(1);
  }

  try {
    await connectDB();

    if (replaceAll) {
      const deleted = await Product.deleteMany({});
      console.log(`Removed ${deleted.deletedCount} existing product(s).`);
    }

    const ops = products.map((doc) => ({
      replaceOne: {
        filter: { _id: doc._id },
        replacement: doc,
        upsert: true,
      },
    }));

    const result = await Product.bulkWrite(ops, { ordered: false });
    console.log(
      `Restore complete from ${filePath}: upserted ${result.upsertedCount}, modified ${result.modifiedCount}, matched ${result.matchedCount}.`,
    );
    if (payload.meta?.exportedAt) {
      console.log(`Backup was exported at: ${payload.meta.exportedAt}`);
    }
  } catch (error) {
    console.error("Product restore failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
    process.exit(process.exitCode ?? 0);
  }
}

restoreProducts();
