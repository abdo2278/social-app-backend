import mongoose from 'mongoose';
import { env } from './env';
import { logger } from '../common/utils/logger';

/**
 * Connect to MongoDB. Kept in one place so the auth module never talks to the
 * driver directly and so tests can connect to an in-memory server instead.
 */
export async function connectToDatabase(uri: string = env.mongodbUri): Promise<void> {
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 10_000,
  });
  logger.info('Connected to MongoDB');
}

export async function disconnectFromDatabase(): Promise<void> {
  await mongoose.disconnect();
  logger.info('Disconnected from MongoDB');
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
