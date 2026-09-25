const Cart = require("../models/Cart");
const Product = require("../models/Product");
const Coupon = require("../models/Coupon");
const { validateCouponForUser } = require("./couponValidation");

const buildCouponPricing = async (couponCode, userId, totalAmount) => {
  if (!couponCode) {
    return {
      coupon: null,
      couponCodeNormalized: null,
      couponDiscount: 0,
      discountAmount: 0,
      finalAmount: totalAmount,
    };
  }

  const coupon = await Coupon.findOne({ code: couponCode.toUpperCase() });
  const validation = await validateCouponForUser(coupon, userId, totalAmount);

  if (!validation.valid) {
    const response = {
      success: false,
      message: validation.message,
    };
    if (validation.minPurchaseAmount) {
      response.minPurchaseAmount = validation.minPurchaseAmount;
    }
    const error = new Error(validation.message);
    error.statusCode = validation.statusCode;
    error.responseBody = response;
    throw error;
  }

  return {
    coupon,
    couponCodeNormalized: couponCode.toUpperCase(),
    couponDiscount: coupon.discountPercentage,
    discountAmount: validation.discountAmount,
    finalAmount: validation.finalAmount,
  };
};

exports.buildCartCheckout = async (userId, shippingAddress, couponCode) => {
  const cart = await Cart.findOne({ user: userId }).populate("items.product");

  if (!cart || cart.items.length === 0) {
    const error = new Error("Cart is empty");
    error.statusCode = 400;
    error.responseBody = { success: false, message: error.message };
    throw error;
  }

  const orderItems = [];
  let totalAmount = 0;

  for (const item of cart.items) {
    const product = item.product;

    if (!product || !product.isActive) {
      const error = new Error(
        `Product ${product?.name || "Unknown"} is no longer available`
      );
      error.statusCode = 400;
      error.responseBody = { success: false, message: error.message };
      throw error;
    }

    if (product.stock < item.quantity) {
      const error = new Error(
        `Insufficient stock for ${product.name}. Available: ${product.stock}, Requested: ${item.quantity}`
      );
      error.statusCode = 400;
      error.responseBody = { success: false, message: error.message };
      throw error;
    }

    const price = product.discountedPrice || product.price;
    totalAmount += price * item.quantity;

    orderItems.push({
      product: product._id,
      name: product.name,
      quantity: item.quantity,
      price: product.price,
      discount: product.discount,
    });
  }

  const pricing = await buildCouponPricing(couponCode, userId, totalAmount);

  return {
    orderItems,
    totalAmount,
    ...pricing,
    checkoutSource: "cart",
    shippingAddress,
  };
};

exports.buildBuyNowCheckout = async (
  userId,
  productId,
  quantity,
  shippingAddress,
  couponCode
) => {
  const product = await Product.findById(productId);
  if (!product || !product.isActive) {
    const error = new Error("Product not found or not available");
    error.statusCode = 404;
    error.responseBody = { success: false, message: error.message };
    throw error;
  }

  if (product.stock < quantity) {
    const error = new Error(
      `Insufficient stock available. Available: ${product.stock}, Requested: ${quantity}`
    );
    error.statusCode = 400;
    error.responseBody = { success: false, message: error.message };
    throw error;
  }

  const price = product.discountedPrice || product.price;
  const totalAmount = price * quantity;

  const orderItems = [
    {
      product: product._id,
      name: product.name,
      quantity,
      price: product.price,
      discount: product.discount,
    },
  ];

  const pricing = await buildCouponPricing(couponCode, userId, totalAmount);

  return {
    orderItems,
    totalAmount,
    ...pricing,
    checkoutSource: "buy_now",
    shippingAddress,
  };
};

exports.amountInPaise = (amountInRupees) => Math.round(amountInRupees * 100);
