const Product = require("../models/Product");

const applyStockChanges = async (stockChanges, session = null) => {
  if (stockChanges.length === 0) {
    return;
  }

  const options = session ? { session } : {};

  const result = await Product.bulkWrite(
    stockChanges.map(({ productId, quantityDelta }) => ({
      updateOne: {
        filter:
          quantityDelta < 0
            ? { _id: productId, stock: { $gte: Math.abs(quantityDelta) } }
            : { _id: productId },
        update: { $inc: { stock: quantityDelta } },
      },
    })),
    options
  );

  if (result.modifiedCount !== stockChanges.length) {
    const error = new Error("Insufficient stock for one or more products");
    error.statusCode = 400;
    throw error;
  }
};

module.exports = { applyStockChanges };
