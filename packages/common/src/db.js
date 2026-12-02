import mongoose from 'mongoose';
import { logger } from './logger.js';

mongoose.set('strictQuery', true);

// The HTTP port opens only after MongoDB is reachable, so until then the gateway reports
// "<service> service is unavailable". Keeps retrying (default: forever) with an explicit message.
export async function connectMongo(uri, { retries = Number(process.env.MONGO_CONNECT_RETRIES || Infinity), delayMs = 3000 } = {}) {
  const where = uri.replace(/\/\/[^@/]*@/, '//***@'); // never log credentials
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      logger.info({ db: mongoose.connection.name }, 'MongoDB connected');
      return mongoose.connection;
    } catch (err) {
      logger.warn({ attempt, mongo: where, err: err.message }, `Waiting for MongoDB at ${where} — HTTP port opens once it is reachable`);
      if (attempt >= retries) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return null;
}

/** Standard JSON transform: expose `id`, hide internals. */
export function toJSONPlugin(schema) {
  schema.set('toJSON', {
    virtuals: true,
    versionKey: false,
    transform(doc, ret) {
      ret.id = String(ret._id);
      delete ret._id;
      return ret;
    },
  });
}

export function paging(query) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
  return { page, limit, skip: (page - 1) * limit };
}

export async function paginate(model, filter, query, { sort = { createdAt: -1 }, projection } = {}) {
  const { page, limit, skip } = paging(query);
  const [items, total] = await Promise.all([
    model.find(filter, projection).sort(sort).skip(skip).limit(limit),
    model.countDocuments(filter),
  ]);
  return { items, page, limit, total };
}

export function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
