/**
 * Backfill Category documents from existing Product.category strings and
 * normalize product category values to canonical names (case-insensitive dedupe).
 *
 * Run dry-run first on production:
 *   npm run migrate:categories:dry
 *   npm run migrate:categories
 */

require("dotenv").config();
const mongoose = require("mongoose");
const { connectDB } = require("../config/db");
const Category = require("../models/Category");
const Product = require("../models/Product");

const dryRun = process.argv.includes("--dry-run");

function normalizeKey(name) {
  return String(name).trim().toLowerCase();
}

async function buildCategoryLookupMap() {
  const categories = await Category.find().select("name");
  const map = new Map();

  for (const category of categories) {
    const key = normalizeKey(category.name);
    if (!map.has(key)) {
      map.set(key, category.name);
    }
  }

  return map;
}

async function ensureCategory(canonicalName, lookupMap, stats) {
  const key = normalizeKey(canonicalName);

  if (lookupMap.has(key)) {
    stats.categoriesAlreadyExisted += 1;
    return lookupMap.get(key);
  }

  if (dryRun) {
    stats.categoriesWouldCreate += 1;
    lookupMap.set(key, canonicalName);
    return canonicalName;
  }

  try {
    const created = await Category.create({
      name: canonicalName,
      isActive: true,
    });
    lookupMap.set(key, created.name);
    stats.categoriesCreated += 1;
    return created.name;
  } catch (error) {
    if (error.code === 11000) {
      const existing = await Category.findOne({
        name: { $regex: new RegExp(`^${canonicalName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") },
      });
      if (existing) {
        lookupMap.set(key, existing.name);
        stats.categoriesAlreadyExisted += 1;
        return existing.name;
      }
    }
    throw error;
  }
}

async function migrateCategoriesFromProducts() {
  const stats = {
    dryRun,
    distinctCategoryStrings: 0,
    skippedEmptyCategories: 0,
    productsInEmptyCategories: 0,
    categoriesCreated: 0,
    categoriesWouldCreate: 0,
    categoriesAlreadyExisted: 0,
    productUpdateOperations: 0,
    productsUpdated: 0,
    trimProductsUpdated: 0,
    mappings: [],
  };

  try {
    await connectDB();

    console.log(
      dryRun
        ? "=== Category migration (DRY RUN — no writes) ==="
        : "=== Category migration (LIVE) ===",
    );

    const lookupMap = await buildCategoryLookupMap();

    const grouped = await Product.aggregate([
      {
        $group: {
          _id: "$category",
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const renameMap = new Map();

    for (const row of grouped) {
      const raw = row._id;
      const count = row.count;

      if (raw === null || raw === undefined || String(raw).trim() === "") {
        stats.skippedEmptyCategories += 1;
        stats.productsInEmptyCategories += count;
        console.warn(
          `Warning: ${count} product(s) with empty/missing category — fix manually in admin.`,
        );
        continue;
      }

      stats.distinctCategoryStrings += 1;
      const trimmed = String(raw).trim();
      const key = normalizeKey(trimmed);

      let canonical;
      if (lookupMap.has(key)) {
        canonical = lookupMap.get(key);
      } else {
        canonical = trimmed;
        canonical = await ensureCategory(canonical, lookupMap, stats);
      }

      if (raw !== canonical) {
        const existing = renameMap.get(raw) ?? { from: raw, to: canonical, count: 0 };
        existing.to = canonical;
        existing.count += count;
        renameMap.set(raw, existing);
      }
    }

    stats.mappings = [...renameMap.values()];

    for (const { from, to, count } of stats.mappings) {
      console.log(`  Map: "${from}" → "${to}" (${count} product(s))`);

      if (from === to) {
        continue;
      }

      stats.productUpdateOperations += 1;

      if (dryRun) {
        stats.productsUpdated += count;
        continue;
      }

      const result = await Product.updateMany(
        { category: from },
        { $set: { category: to } },
      );
      stats.productsUpdated += result.modifiedCount;
    }

    const trimFilter = {
      $expr: {
        $ne: [{ $trim: { input: "$category" } }, "$category"],
      },
    };

    if (dryRun) {
      stats.trimProductsUpdated = await Product.countDocuments(trimFilter);
    } else {
      const trimResult = await Product.updateMany(trimFilter, [
        {
          $set: {
            category: { $trim: { input: "$category" } },
          },
        },
      ]);
      stats.trimProductsUpdated = trimResult.modifiedCount;
    }

    console.log("\n--- Summary ---");
    console.log(`Distinct product category strings: ${stats.distinctCategoryStrings}`);
    console.log(
      `Categories created: ${dryRun ? stats.categoriesWouldCreate : stats.categoriesCreated}`,
    );
    if (stats.categoriesAlreadyExisted > 0) {
      console.log(
        `Categories matched existing (duplicate key / race): ${stats.categoriesAlreadyExisted}`,
      );
    }
    console.log(
      `Product rename operations: ${stats.productUpdateOperations}, products affected: ${stats.productsUpdated}`,
    );
    console.log(`Products trimmed (whitespace fix): ${stats.trimProductsUpdated}`);
    if (stats.productsInEmptyCategories > 0) {
      console.log(
        `Products with empty category (skipped): ${stats.productsInEmptyCategories}`,
      );
    }

    if (dryRun && (stats.productsUpdated > 0 || stats.trimProductsUpdated > 0)) {
      console.log("\nRe-run without --dry-run to apply changes.");
    }
  } catch (error) {
    console.error("Category migration failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.connection.close();
    process.exit(process.exitCode ?? 0);
  }
}

migrateCategoriesFromProducts();
