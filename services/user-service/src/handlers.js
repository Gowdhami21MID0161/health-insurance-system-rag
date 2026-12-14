import bcrypt from 'bcryptjs';
import { randomBytes, createHash } from 'node:crypto';
import {
  config, signAccessToken, audit, paginate, escapeRegex,
  BadRequest, Unauthorized, NotFound, Conflict, AppError, RuleViolation, notify,
} from '@ims/common';
import { User } from './models/User.js';
import { kycHandlers } from './kyc/handlers.js';
import { passwordViolations, loginBlockReason, afterFailedLogin, ageOn } from './domain/rules.js';

const BCRYPT_ROUNDS = 12;
const hashToken = (t) => createHash('sha256').update(t).digest('hex');
// Pre-computed hash so login timing is identical for unknown emails (prevents user enumeration).
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-Password1', 10);

async function issueTokens(user) {
  const refreshToken = randomBytes(48).toString('base64url');
  const expiresAt = new Date(Date.now() + config.refreshTokenTtlDays * 86_400_000);
  await User.updateOne(
    { _id: user._id },
    { $push: { refreshTokens: { $each: [{ tokenHash: hashToken(refreshToken), expiresAt }], $slice: -5 } } },
  );
  return { accessToken: signAccessToken(user), refreshToken, expiresIn: config.accessTokenTtl, user: user.toJSON() };
}

export const handlers = {
  ...kycHandlers,
  async register(req, res) {
    const { name, email, password, phone, dateOfBirth } = req.body;
    const v = passwordViolations(password);
    if (v.length) throw RuleViolation('BR-01', `Password must contain ${v.join(', ')}`);
    const age = ageOn(dateOfBirth);
    if (age < 18 || age > 100) throw BadRequest('Customer must be between 18 and 100 years old');
    if (await User.exists({ email: email.toLowerCase() })) throw Conflict('An account with this email already exists');
    const user = await User.create({
      name, email, phone, dateOfBirth, role: 'CUSTOMER', passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
    });
    audit('USER_REGISTERED', { userId: user.id });
    notify({ userId: user.id, type: 'WELCOME', title: 'Welcome!', message: `Hi ${name}, your account is ready. Explore our plans and get covered in minutes.` });
    res.status(201).json(await issueTokens(user));
  },

  async login(req, res) {
    const email = req.body.email.toLowerCase();
    const user = await User.findOne({ email }).select('+passwordHash +failedLoginAttempts +lockUntil');
    if (!user) {
      await bcrypt.compare(req.body.password, DUMMY_HASH);
      throw Unauthorized('Invalid email or password');
    }
    const block = loginBlockReason(user);
    if (block) {
      audit('LOGIN_BLOCKED', { userId: user.id, rule: block.rule });
      throw new AppError(block.status, 'BUSINESS_RULE_VIOLATION', block.message, { rule: block.rule });
    }
    if (!(await bcrypt.compare(req.body.password, user.passwordHash))) {
      const next = afterFailedLogin(user);
      await User.updateOne({ _id: user._id }, next);
      audit('LOGIN_FAILED', { userId: user.id, locked: Boolean(next.lockUntil && next.failedLoginAttempts === 0) });
      throw Unauthorized('Invalid email or password');
    }
    await User.updateOne({ _id: user._id }, { failedLoginAttempts: 0, lockUntil: null, lastLoginAt: new Date() });
    audit('LOGIN_SUCCESS', { userId: user.id, role: user.role });
    res.json(await issueTokens(user));
  },

  async refreshToken(req, res) {
    const tokenHash = hashToken(req.body.refreshToken);
    const user = await User.findOne({ 'refreshTokens.tokenHash': tokenHash }).select('+refreshTokens');
    const entry = user?.refreshTokens.find((t) => t.tokenHash === tokenHash);
    if (!user || !entry || entry.expiresAt < new Date()) throw Unauthorized('Invalid refresh token');
    if (user.status === 'BLOCKED') throw RuleViolation('BR-03', 'Account is blocked');
    // Rotation: each refresh token is single-use.
    await User.updateOne({ _id: user._id }, { $pull: { refreshTokens: { tokenHash } } });
    res.json(await issueTokens(user));
  },

  async logout(req, res) {
    await User.updateOne({ _id: req.user.id }, { $set: { refreshTokens: [] } });
    audit('LOGOUT', { userId: req.user.id });
    res.status(204).end();
  },

  async getMe(req, res) {
    const user = await User.findById(req.user.id);
    if (!user) throw NotFound('User not found');
    res.json(user);
  },

  async updateMe(req, res) {
    const user = await User.findByIdAndUpdate(req.user.id, { $set: req.body }, { new: true, runValidators: true });
    if (!user) throw NotFound('User not found');
    res.json(user);
  },

  async listCustomers(req, res) {
    const filter = { role: 'CUSTOMER' };
    if (req.query.status) filter.status = req.query.status;
    if (req.query.search) {
      const rx = new RegExp(escapeRegex(req.query.search), 'i');
      filter.$or = [{ name: rx }, { email: rx }, { phone: rx }];
    }
    res.json(await paginate(User, filter, req.query));
  },

  async getCustomer(req, res) {
    const user = await User.findOne({ _id: req.params.id, role: 'CUSTOMER' });
    if (!user) throw NotFound('Customer not found');
    res.json(user);
  },

  async updateCustomerStatus(req, res) {
    const update = { status: req.body.status };
    if (req.body.status === 'BLOCKED') update.refreshTokens = []; // revoke sessions immediately
    const user = await User.findOneAndUpdate({ _id: req.params.id, role: 'CUSTOMER' }, { $set: update }, { new: true });
    if (!user) throw NotFound('Customer not found');
    audit('CUSTOMER_STATUS_CHANGED', { customerId: user.id, status: user.status, reason: req.body.reason });
    notify({
      userId: user.id, type: 'ACCOUNT_STATUS', title: `Account ${user.status === 'BLOCKED' ? 'suspended' : 're-activated'}`,
      message: user.status === 'BLOCKED' ? 'Your account has been suspended. Please contact support.' : 'Your account is active again.',
      channels: ['EMAIL'],
    });
    res.json(user);
  },

  async customerReport(req, res) {
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [total, active, blocked, newLast30Days] = await Promise.all([
      User.countDocuments({ role: 'CUSTOMER' }),
      User.countDocuments({ role: 'CUSTOMER', status: 'ACTIVE' }),
      User.countDocuments({ role: 'CUSTOMER', status: 'BLOCKED' }),
      User.countDocuments({ role: 'CUSTOMER', createdAt: { $gte: since } }),
    ]);
    res.json({ total, active, blocked, newLast30Days });
  },

  /** BR-35: find customers by name, email or phone for the admin chatbot (at most 10). */
  async internalSearchCustomers(req, res) {
    const q = String(req.query.q || '').trim();
    const rx = new RegExp(escapeRegex(q), 'i');
    const digits = q.replace(/\D/g, '');
    const or = [{ name: rx }, { email: rx }];
    if (digits.length >= 4) or.push({ phone: new RegExp(escapeRegex(digits)) });
    res.json(await User.find({ role: 'CUSTOMER', $or: or }).sort({ createdAt: -1 }).limit(10));
  },

  async internalGetUser(req, res) {
    const user = await User.findById(req.params.id);
    if (!user) throw NotFound('User not found');
    res.json(user);
  },
};

export async function seedAdmin(logger) {
  const email = (process.env.ADMIN_EMAIL || 'admin@ims.local').toLowerCase();
  if (await User.exists({ role: 'ADMIN' })) return;
  const password = process.env.ADMIN_PASSWORD || (config.isProd ? null : 'Admin@12345');
  if (!password || passwordViolations(password).length) throw new Error('ADMIN_PASSWORD missing or violates password policy (BR-01)');
  await User.create({ name: 'System Administrator', email, role: 'ADMIN', passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS) });
  logger.info({ email }, 'Bootstrap admin created');
}
