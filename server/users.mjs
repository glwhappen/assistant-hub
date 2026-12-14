import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
const store = new URL('./data/users.json', import.meta.url);
const admin = Object.freeze({ id: 'admin', username: 'admin', role: 'admin' });
const validName = name => typeof name === 'string' && /^[a-zA-Z0-9_-]{3,32}$/.test(name);
export class InvalidUser extends Error {}

function records() {
  try { return JSON.parse(fs.readFileSync(store, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

function identity({ id, username, role, createdAt, quota }) { return { id, username, role, createdAt, quota }; }
export const listUsers = () => [admin, ...records().map(identity)];
export const getUser = id => id === admin.id ? admin : listUsers().find(user => user.id === id);
export const getUserByName = name => validName(name) ? listUsers().find(user => user.username.toLowerCase() === name.toLowerCase()) : undefined;

export async function createUser(name, password) {
  if (!validName(name)) throw new InvalidUser('用户名需为 3–32 位英文字母、数字、下划线或短横线');
  if (typeof password !== 'string' || Array.from(password).length < 8) throw new InvalidUser('密码至少需要 8 位');
  if (Array.from(password).length > 1024) throw new InvalidUser('密码最多允许 1024 位');
  const salt = randomBytes(16).toString('hex');
  const passwordHash = (await derive(password, salt, 64)).toString('hex');
  const users = records();
  if ([admin, ...users].some(user => user.username.toLowerCase() === name.toLowerCase())) throw new InvalidUser('用户名已存在');
  const user = { id: randomUUID(), username: name, passwordHash, salt, role: 'user', createdAt: Date.now() };
  const temp = new URL(`./data/.users-${user.id}.tmp`, import.meta.url);
  try {
    fs.writeFileSync(temp, JSON.stringify([...users, user]), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, store);
  } finally { fs.rmSync(temp, { force: true }); }
  return identity(user);
}

export async function verifyUser(name, password) {
  if (!validName(name) || typeof password !== 'string') return null;
  const user = records().find(record => record.username.toLowerCase() === name.toLowerCase() && record.role === 'user');
  const hash = await derive(password, user?.salt ?? 'unknown-user', 64);
  return user && timingSafeEqual(hash, Buffer.from(user.passwordHash, 'hex')) ? identity(user) : null;
}
