import { randomUUID } from "crypto";
import { S3Client, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { getConfig } from "./config";

// Listing photos go straight from the browser to S3 using a presigned POST,
// so they never pass through the server (Vercel caps request bodies at
// 4.5 MB). S3 itself enforces the type and size limits in the policy below.

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const UPLOAD_URL_TTL_SECONDS = 5 * 60;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};
export const ALLOWED_IMAGE_TYPES = Object.keys(EXTENSIONS);

let s3: S3Client | undefined;
function getS3(): S3Client {
  if (!s3) s3 = new S3Client({ region: getConfig().S3_REGION });
  return s3;
}

// Each user can only upload into, reference, and delete under their own prefix.
function userPrefix(userId: string): string {
  return `listings/${userId}/`;
}

export type PresignedUpload = {
  url: string;
  fields: Record<string, string>;
  imageUrl: string;
};

export async function createListingImageUpload(userId: string, contentType: string): Promise<PresignedUpload> {
  const { S3_BUCKET, S3_PUBLIC_BASE_URL } = getConfig();
  const key = `${userPrefix(userId)}${randomUUID()}.${EXTENSIONS[contentType]}`;

  const { url, fields } = await createPresignedPost(getS3(), {
    Bucket: S3_BUCKET,
    Key: key,
    Conditions: [
      ["content-length-range", 1, MAX_IMAGE_BYTES],
      ["eq", "$Content-Type", contentType],
    ],
    Fields: { "Content-Type": contentType },
    Expires: UPLOAD_URL_TTL_SECONDS,
  });

  return { url, fields, imageUrl: `${S3_PUBLIC_BASE_URL}/${key}` };
}

// Returns the S3 key if `imageUrl` is a photo this user uploaded, else null.
function ownedImageKey(imageUrl: string, userId: string): string | null {
  const base = `${getConfig().S3_PUBLIC_BASE_URL}/`;
  if (!imageUrl.startsWith(base)) return null;
  const key = imageUrl.slice(base.length);
  if (!key.startsWith(userPrefix(userId)) || key.includes("..")) return null;
  return key;
}

// Listings may only point at photos the same user uploaded.
export function isOwnedImageUrl(imageUrl: string, userId: string): boolean {
  return ownedImageKey(imageUrl, userId) !== null;
}

export async function deleteListingImage(imageUrl: string, userId: string): Promise<void> {
  const key = ownedImageKey(imageUrl, userId);
  if (!key) return;
  try {
    await getS3().send(new DeleteObjectCommand({ Bucket: getConfig().S3_BUCKET, Key: key }));
  } catch (err) {
    // A leftover photo isn't worth failing the listing delete over.
    console.error(`Failed to delete listing image ${key}:`, err);
  }
}
