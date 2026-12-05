import { S3Client } from '@aws-sdk/client-s3';

let cachedR2Client: S3Client | null = null;

export class MissingR2ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MissingR2ConfigurationError';
  }
}

export function getR2Config(): { bucketName: string; endpoint: string } {
  const accountId = process.env.R2_ACCOUNT_ID;
  const bucketName = process.env.R2_BUCKET_NAME;

  if (!accountId || !bucketName) {
    throw new MissingR2ConfigurationError(
      'Missing R2_ACCOUNT_ID or R2_BUCKET_NAME environment variables.'
    );
  }

  return {
    bucketName,
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
  };
}

export function getR2Client(): S3Client {
  if (cachedR2Client) return cachedR2Client;

  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accessKeyId || !secretAccessKey) {
    throw new MissingR2ConfigurationError(
      'Missing R2_ACCESS_KEY_ID or R2_SECRET_ACCESS_KEY environment variables.'
    );
  }

  const { endpoint } = getR2Config();

  cachedR2Client = new S3Client({
    region: 'auto',
    endpoint,
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });

  return cachedR2Client;
}
