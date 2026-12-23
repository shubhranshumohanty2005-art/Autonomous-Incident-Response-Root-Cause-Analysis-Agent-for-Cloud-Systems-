import mongoose from 'mongoose';

export async function connectMongo(uri: string): Promise<void> {
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);
  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5_000,
    autoIndex: true,
  });
}

export async function disconnectMongo(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

export function checkMongoReady(): 'up' | 'down' {
  // 1 === connected
  return mongoose.connection.readyState === 1 ? 'up' : 'down';
}
