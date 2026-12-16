const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} = require("@aws-sdk/client-s3");

const requiredEnv = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_REGION",
  "AWS_S3_BUCKET",
];

const missingEnv = requiredEnv.filter((key) => !process.env[key]);
if (missingEnv.length) {
  console.warn(
    `[s3] Missing env vars: ${missingEnv.join(", ")}. Image uploads will fail until they are set.`,
  );
}

const s3Client = new S3Client({
  region: process.env.AWS_REGION,
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});

const bucket = process.env.AWS_S3_BUCKET;

const buildPublicUrl = (key) => {
  const base = process.env.AWS_S3_PUBLIC_URL_BASE?.replace(/\/$/, "");
  if (base) {
    return `${base}/${key}`;
  }

  return `https://${bucket}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;
};

const getExtension = (file) => {
  const fromName = path.extname(file.originalname || "").toLowerCase();
  if (fromName) return fromName;

  const mimeMap = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
  };

  return mimeMap[file.mimetype] || "";
};

const createS3Storage = (folder) => ({
  _handleFile(req, file, cb) {
    const chunks = [];

    file.stream.on("data", (chunk) => chunks.push(chunk));
    file.stream.on("error", (err) => cb(err));
    file.stream.on("end", async () => {
      try {
        if (!bucket) {
          throw new Error("AWS_S3_BUCKET is not configured");
        }

        const buffer = Buffer.concat(chunks);
        const key = `${folder}/${Date.now()}-${crypto.randomBytes(8).toString("hex")}${getExtension(file)}`;

        await s3Client.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: buffer,
            ContentType: file.mimetype,
          }),
        );

        const location = buildPublicUrl(key);

        // Keep Cloudinary-compatible shape: controllers read file.path
        cb(null, {
          path: location,
          location,
          key,
          bucket,
          size: buffer.length,
        });
      } catch (error) {
        cb(error);
      }
    });
  },

  _removeFile(req, file, cb) {
    if (!file.key || !bucket) {
      return cb(null);
    }

    s3Client
      .send(
        new DeleteObjectCommand({
          Bucket: bucket,
          Key: file.key,
        }),
      )
      .then(() => cb(null))
      .catch((error) => cb(error));
  },
});

const fileFilter = (req, file, cb) => {
  if (file.mimetype.startsWith("image/")) {
    cb(null, true);
  } else {
    cb(new Error("Only image files are allowed!"), false);
  }
};

const upload = multer({
  storage: createS3Storage("kuppam-products"),
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB
  },
});

const franchiseUpload = multer({
  storage: createS3Storage("kuppam-franchises"),
  fileFilter,
  limits: {
    fileSize: 1.5 * 1024 * 1024, // 1.5MB
  },
});

const getKeyFromUrl = (imageUrl) => {
  if (!imageUrl || typeof imageUrl !== "string") return null;

  try {
    const { pathname } = new URL(imageUrl);
    let key = decodeURIComponent(pathname.replace(/^\//, ""));

    if (bucket && key.startsWith(`${bucket}/`)) {
      key = key.slice(bucket.length + 1);
    }

    return key || null;
  } catch (error) {
    console.error("Could not parse image URL:", imageUrl, error.message);
    return null;
  }
};

const deleteImage = async (imageUrl) => {
  try {
    const key = getKeyFromUrl(imageUrl);
    if (!key || !bucket) {
      console.error("Could not extract S3 key from URL:", imageUrl);
      return false;
    }

    // Only delete objects we manage
    if (
      !key.startsWith("kuppam-products/") &&
      !key.startsWith("kuppam-franchises/")
    ) {
      console.warn("Skipping delete for unmanaged image URL:", imageUrl);
      return false;
    }

    await s3Client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: key,
      }),
    );
    return true;
  } catch (error) {
    console.error("Error deleting image from S3:", error);
    return false;
  }
};

const deleteFranchiseImage = async (imageUrl) => deleteImage(imageUrl);

const deleteImages = async (imageUrls = []) => {
  if (!imageUrls.length) return;
  await Promise.all(imageUrls.map((imageUrl) => deleteImage(imageUrl)));
};

module.exports = {
  s3Client,
  upload,
  franchiseUpload,
  deleteImage,
  deleteImages,
  deleteFranchiseImage,
};
