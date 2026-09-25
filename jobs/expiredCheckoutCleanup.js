const Order = require("../models/Order");

const EXPIRED_CHECKOUT_INTERVAL_MS = 5 * 60 * 1000;

const cancelExpiredAwaitingPaymentOrders = async () => {
  const now = new Date();

  const expiredOrders = await Order.find({
    status: "awaiting_payment",
    paymentStatus: "pending",
    paymentExpiresAt: { $lte: now },
  }).select("_id orderNumber");

  if (expiredOrders.length === 0) {
    return;
  }

  await Order.updateMany(
    {
      _id: { $in: expiredOrders.map((o) => o._id) },
      status: "awaiting_payment",
      paymentStatus: "pending",
    },
    {
      $set: {
        status: "cancelled",
        paymentStatus: "failed",
      },
      $push: {
        statusTimeline: {
          status: "cancelled",
          timestamp: now,
          note: "Checkout expired without payment",
        },
      },
    }
  );

  console.log(
    `[Payments] Cancelled ${expiredOrders.length} expired awaiting_payment order(s)`
  );
};

const startExpiredCheckoutCleanup = () => {
  cancelExpiredAwaitingPaymentOrders().catch((err) =>
    console.error("[Payments] Expired checkout cleanup failed:", err.message)
  );

  setInterval(() => {
    cancelExpiredAwaitingPaymentOrders().catch((err) =>
      console.error("[Payments] Expired checkout cleanup failed:", err.message)
    );
  }, EXPIRED_CHECKOUT_INTERVAL_MS);
};

module.exports = { startExpiredCheckoutCleanup, cancelExpiredAwaitingPaymentOrders };
