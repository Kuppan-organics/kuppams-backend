const Order = require("../models/Order");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const { validationResult } = require("express-validator");
const { emitOrderStatusUpdate } = require("../utils/socketService");
const { sendOrderStatusEmail } = require("../utils/emailService");
const { applyStockChanges } = require("../utils/stockChanges");
const { orderHadStockCommitted } = require("../services/completePaidOrder");

const RETAIL_CHECKOUT_DEPRECATED = {
  success: false,
  message:
    "Direct order placement is disabled. Use POST /api/payments/razorpay/checkout or /api/payments/razorpay/buy-now.",
};

// @desc    Get user's orders
// @route   GET /api/orders
// @access  Private
exports.getOrders = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        errors: errors.array(),
      });
    }

    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const [orders, total] = await Promise.all([
      Order.find({ user: req.user.id })
        .populate("items.product", "name price discount images quantity")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit))
        .lean(),
      Order.countDocuments({ user: req.user.id }),
    ]);

    res.json({
      success: true,
      count: orders.length,
      total,
      page: parseInt(page),
      pages: Math.ceil(total / parseInt(limit)),
      orders,
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Get single order
// @route   GET /api/orders/:id
// @access  Private
exports.getOrder = async (req, res, next) => {
  try {
    const order = await Order.findById(req.params.id)
      .populate("items.product")
      .populate("user", "name email");

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    // Make sure user owns the order or is admin
    if (order.user._id.toString() !== req.user.id && req.user.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Not authorized to access this order",
      });
    }

    res.json({
      success: true,
      order
    });
  } catch (error) {
    next(error);
  }
};

// @desc    Create order from cart
// @route   POST /api/orders
// @access  Private
exports.createOrder = async (req, res) => {
  return res.status(410).json(RETAIL_CHECKOUT_DEPRECATED);
};

// @desc    Buy now - Create order directly from product (without cart)
// @route   POST /api/orders/buy-now
// @access  Private
exports.buyNow = async (req, res) => {
  return res.status(410).json(RETAIL_CHECKOUT_DEPRECATED);
};

// @desc    Update order status (Admin)
// @route   PUT /api/orders/:id/status
// @access  Private/Admin
exports.updateOrderStatus = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        errors: errors.array(),
      });
    }

    const { status, paymentStatus, expectedDeliveryDate, note } = req.body;

    const order = await Order.findById(req.params.id);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const previousStatus = order.status;

    if (status && status !== previousStatus) {
      // If order is being cancelled, restore stock and coupon usage when stock was committed
      if (
        status === "cancelled" &&
        previousStatus !== "cancelled" &&
        previousStatus !== "delivered" &&
        orderHadStockCommitted(order)
      ) {
        await applyStockChanges(
          order.items.map((item) => ({
            productId: item.product,
            quantityDelta: item.quantity,
          }))
        );

        // Restore coupon usage if coupon was used
        if (order.couponCode) {
          const coupon = await Coupon.findOne({ code: order.couponCode });
          if (coupon && coupon.usedCount > 0) {
            coupon.usedCount -= 1;
            await coupon.save();
          }
        }
      }

      // If order was cancelled and is now being reactivated, reduce stock again and increment coupon usage
      if (previousStatus === "cancelled" && status !== "cancelled") {
        const products = await Product.find({
          _id: { $in: order.items.map((item) => item.product) },
        }).select("_id name stock");

        const productMap = new Map(
          products.map((product) => [product._id.toString(), product])
        );

        for (const item of order.items) {
          const product = productMap.get(item.product.toString());
          if (product && product.stock < item.quantity) {
            return res.status(400).json({
              success: false,
              message: `Insufficient stock for ${product.name}. Available: ${product.stock}, Required: ${item.quantity}`,
            });
          }
        }

        await applyStockChanges(
          order.items.map((item) => ({
            productId: item.product,
            quantityDelta: -item.quantity,
          }))
        );

        // Increment coupon usage again if coupon was used
        if (order.couponCode) {
          const coupon = await Coupon.findOne({ code: order.couponCode });
          if (coupon) {
            // Validate coupon is still valid before incrementing
            if (
              coupon.isActive &&
              (!coupon.expiryDate || new Date() <= coupon.expiryDate) &&
              (!coupon.usageLimit || coupon.usedCount < coupon.usageLimit)
            ) {
              coupon.usedCount += 1;
              await coupon.save();
            }
          }
        }
      }
      
      order.status = status;
      
      // Add timeline entry for status change
      if (!order.statusTimeline) {
        order.statusTimeline = [];
      }
      
      order.statusTimeline.push({
        status: status,
        timestamp: new Date(),
        note: note || `Status changed from ${previousStatus} to ${status}`,
      });
    }

    if (paymentStatus) {
      if (
        paymentStatus === "paid" &&
        order.paymentMethod === "razorpay" &&
        order.paymentStatus !== "paid"
      ) {
        return res.status(403).json({
          success: false,
          message:
            "Razorpay orders can only be marked paid via payment verification or webhook",
        });
      }
      order.paymentStatus = paymentStatus;
    }

    if (expectedDeliveryDate) {
      order.expectedDeliveryDate = new Date(expectedDeliveryDate);
      
      // Add note to timeline if status is sent_to_delivery
      if (order.status === "sent_to_delivery" && order.statusTimeline.length > 0) {
        const lastEntry = order.statusTimeline[order.statusTimeline.length - 1];
        if (lastEntry.status === "sent_to_delivery") {
          lastEntry.note = `Order sent to delivery. Expected delivery: ${new Date(expectedDeliveryDate).toLocaleDateString()}`;
        }
      }
    }

    await order.save();
    await order.populate([
      { path: "items.product" },
      { path: "user", select: "name email" },
    ]);

    // Emit socket event to notify admins of order status update
    emitOrderStatusUpdate(order);

    // Send status update email for: accepted, sent_to_delivery, delivered (non-blocking)
    if (status && status !== previousStatus) {
      sendOrderStatusEmail({
        user: order.user,
        order,
        newStatus: status,
        note,
      }).catch((err) =>
        console.error("[Order] Status email failed:", err.message)
      );
    }

    res.json({
      success: true,
      message: "Order status updated successfully",
      order,
    });
  } catch (error) {
    next(error);
  }
};
