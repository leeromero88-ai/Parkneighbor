import { randomUUID } from "crypto";
import { S3Client, DeleteObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { getConfig } from "./config";

// Listing photos go straight from the browser to S3 using a presigned PUT,
// so they never pass through the server (Vercel caps request bodies at
// 4.5 MB). The signature pins the content type and exact size, so S3 rejects
// anything else.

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
  if (!s3) {
    // Use the app's own AWS keys when set (trimmed: a stray space or newline
    // pasted into the host's settings breaks the signature). Without them
    // (for example an AWS role), the SDK's default credentials apply.
    const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
    const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();
    s3 = new S3Client({
      region: getConfig().S3_REGION.trim(),
      ...(accessKeyId && secretAccessKey ? { credentials: { accessKeyId, secretAccessKey } } : {}),
    });
  }
  return s3;
}

// Each user can only upload into, reference, and delete under their own prefix.
function userPrefix(userId: string): string {
  return `listings/${userId}/`;
}

export type PresignedUpload = {
  url: string;
  headers: Record<string, string>;
  imageUrl: string;
  check?: string;
};

export async function createListingImageUpload(
  userId: string,
  contentType: string,
  size: number,
): Promise<PresignedUpload> {
  const { S3_BUCKET, S3_PUBLIC_BASE_URL } = getConfig();
  const key = `${userPrefix(userId)}${randomUUID()}.${EXTENSIONS[contentType]}`;

  const url = await getSignedUrl(
    getS3(),
    new PutObjectCommand({
      Bucket: S3_BUCKET,
      Key: key,
      ContentType: contentType,
      ContentLength: size,
    }),
    { expiresIn: UPLOAD_URL_TTL_SECONDS },
  );

  // TEMPORARY diagnostic: shape of the credentials only, never their values.
  const rawId = process.env.AWS_ACCESS_KEY_ID ?? "";
  const rawSecret = process.env.AWS_SECRET_ACCESS_KEY ?? "";
  const check =
    `akidLen=${rawId.length} akidTrimLen=${rawId.trim().length} akidFormatOk=${/^[A-Z0-9]{16,128}$/.test(rawId.trim())} ` +
    `secretLen=${rawSecret.length} secretTrimLen=${rawSecret.trim().length} region=${JSON.stringify(getConfig().S3_REGION)} ` +
    `hasSessionToken=${Boolean(process.env.AWS_SESSION_TOKEN)}`;

  return { url, headers: { "Content-Type": contentType }, imageUrl: `${S3_PUBLIC_BASE_URL}/${key}`, check };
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
